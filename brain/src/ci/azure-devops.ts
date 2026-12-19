/**
 * Azure DevOps: every pipeline of an organisation, with its latest run.
 *
 * A pipeline is the project here, found by its own name or by that of the
 * DevOps project it is in: both are what people call their application. The
 * definitions call carries each pipeline's latest run, so listing them is
 * already the answer and only a question about one branch asks again.
 */

import {
  between,
  getJson,
  headline,
  kindOf,
  mapLimit,
  moment,
  object,
  objects,
  reason,
  text,
  type CiProject,
  type CiRun,
  type CiSource,
  type CiState,
  type Json,
} from "./types.js";

const PROJECTS_MAX = 60;

function buildState(status: string, result: string): CiState {
  if (status === "inProgress" || status === "cancelling") return "running";
  if (status !== "completed") return status === "" ? "unknown" : "waiting";
  switch (result) {
    case "succeeded":
      return "passed";
    case "partiallySucceeded":
      return "partial";
    case "failed":
      return "failed";
    case "canceled":
      return "cancelled";
    default:
      return "unknown";
  }
}

/** One build of the Build API as a run. Null for a pipeline that never ran. Pure. */
export function readBuild(build: Json, pipeline: string): CiRun | null {
  const started = moment(build["startTime"]);
  const at = started ?? moment(build["queueTime"]);
  if (at === null) return null;
  return {
    kind: kindOf(pipeline),
    name: pipeline,
    state: buildState(text(build["status"]), text(build["result"])),
    branch: text(build["sourceBranch"]).replace(/^refs\/heads\//, "").replace(/^refs\/pull\/(\d+)\/merge$/, "pull request $1") || null,
    title: headline(object(build["triggerInfo"])["ci.message"]),
    at,
    tookMs: between(started, moment(build["finishTime"])),
    failedAt: null,
  };
}

/** The job and task a build broke on, out of its timeline. Pure. */
export function failedTask(timeline: unknown): string | null {
  const failed = objects(object(timeline)["records"]).filter((record) => text(record["result"]) === "failed");
  const name = (type: string): string => text(failed.find((record) => text(record["type"]) === type)?.["name"]);
  return headline([name("Job"), name("Task")].filter((part) => part !== "").join(" / "));
}

export function azureDevOpsSource(organisation: string, token: string): CiSource {
  const base = `https://dev.azure.com/${encodeURIComponent(organisation)}`;
  const headers = { Accept: "application/json", Authorization: `Basic ${Buffer.from(`:${token}`).toString("base64")}` };
  const get = (path: string, query: Record<string, string>): Promise<unknown> =>
    getJson(`${base}${path}?${new URLSearchParams({ ...query, "api-version": "7.1" })}`, headers);

  async function pipelines(project: string): Promise<Array<{ at: number; project: CiProject }>> {
    const path = `/${encodeURIComponent(project)}/_apis/build`;
    const definitions = objects(object(await get(`${path}/definitions`, { includeLatestBuilds: "true", $top: "500" }))["value"]);
    return definitions.map((definition) => {
      const name = text(definition["name"]);
      const latest = object(definition["latestBuild"]);
      const read = async (branch: string | null) => {
        let build = latest;
        if (branch !== null) {
          const found = await get(`${path}/builds`, {
            definitions: String(definition["id"]),
            branchName: branch.startsWith("refs/") ? branch : `refs/heads/${branch}`,
            queryOrder: "queueTimeDescending",
            $top: "1",
          });
          build = objects(object(found)["value"])[0] ?? {};
        }
        const run = readBuild(build, name);
        if (run === null) return { runs: [], notes: [] };
        if (run.state === "failed") {
          run.failedAt = await get(`${path}/builds/${Number(build["id"])}/timeline`, {}).then(failedTask, () => null);
        }
        return { runs: [run], notes: [] };
      };
      const run = readBuild(latest, name);
      return { at: run === null ? 0 : Date.parse(run.at), project: { name: project, names: [name, project, `${project}/${name}`], read } };
    });
  }

  return {
    id: "azure-devops",
    label: "Azure DevOps",
    fanOut: 25,
    projects: async () => {
      const notes: string[] = [];
      const names = objects(object(await get("/_apis/projects", { $top: "500" }))["value"])
        .map((row) => text(row["name"]))
        .filter((name) => name !== "");
      if (names.length > PROJECTS_MAX) notes.push(`Only ${PROJECTS_MAX} of the ${names.length} Azure DevOps projects were looked through.`);
      let failure: unknown = null;
      let answered = 0;
      const found = await mapLimit(names.slice(0, PROJECTS_MAX), 8, async (name) => {
        try {
          const read = await pipelines(name);
          answered++;
          return read;
        } catch (error) {
          failure = error;
          notes.push(`The pipelines of the Azure DevOps project ${name} could not be read: ${reason(error)}.`);
          return [];
        }
      });
      // One project refused is a gap; every one refused is a source that did not answer.
      if (failure !== null && answered === 0) throw failure;
      return { projects: found.flat().sort((a, b) => b.at - a.at).map((entry) => entry.project), notes };
    },
  };
}
