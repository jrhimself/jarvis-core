/**
 * Cloudflare: Pages projects, and Workers with their live deployment and, where
 * the token may read them, their builds.
 *
 * A Worker's deployment only exists once it is out, so on its own it can never
 * say that the last attempt failed. The builds can, for a Worker Cloudflare
 * builds itself; a token that may not read those gets a note saying so, because
 * "the latest deployment is live" would otherwise sound like more than it is.
 */

import {
  between,
  CiError,
  denied,
  getJson,
  headline,
  moment,
  newestFirst,
  object,
  objects,
  reason,
  text,
  type CiProject,
  type CiReading,
  type CiRun,
  type CiSource,
  type CiState,
  type Json,
} from "./types.js";

const API = "https://api.cloudflare.com/client/v4";
const PAGES_MAX = 10;

/** One Pages deployment as a run. Null for one that was skipped. Pure. */
export function readPagesDeployment(deployment: Json): CiRun | null {
  const at = moment(deployment["created_on"]);
  if (at === null || deployment["is_skipped"] === true) return null;
  const stage = object(deployment["latest_stage"]);
  const stageName = text(stage["name"]);
  const status = text(stage["status"]);
  const metadata = object(object(deployment["deployment_trigger"])["metadata"]);
  let state: CiState = "unknown";
  if (status === "failure") state = "failed";
  else if (status === "canceled") state = "cancelled";
  // A stage that succeeded is the end only when it is the last one.
  else if (status === "success") state = stageName === "deploy" ? "passed" : "running";
  else if (status === "active") state = "running";
  else if (status === "idle") state = "waiting";
  return {
    kind: "deploy",
    name: `Pages ${text(deployment["environment"]) || "deployment"}`,
    state,
    branch: text(metadata["branch"]) || null,
    title: headline(metadata["commit_message"]),
    at,
    tookMs: state === "passed" || state === "failed" ? between(at, moment(stage["ended_on"])) : null,
    failedAt: state === "failed" ? headline(stageName) : null,
  };
}

/** The live deployment of a Worker, out of `GET .../scripts/{name}/deployments`. Pure. */
export function readWorkerDeployment(result: unknown): CiRun | null {
  const runs = objects(object(result)["deployments"]).map((row): CiRun | null => {
    const at = moment(row["created_on"]);
    if (at === null) return null;
    return {
      kind: "deploy",
      name: "Worker, live version",
      state: "passed",
      branch: null,
      title: headline(object(row["annotations"])["workers/message"]),
      at,
      tookMs: null,
      failedAt: null,
    };
  });
  return newestFirst(runs.filter((run): run is CiRun => run !== null))[0] ?? null;
}

/** The latest build of a Worker, out of `GET .../builds/workers/{tag}/builds`. Pure. */
export function readWorkerBuild(result: unknown, branch: string | null): CiRun | null {
  const runs = objects(result).map((row): CiRun | null => {
    const at = moment(row["created_on"]);
    const outcome = text(row["build_outcome"]);
    const status = text(row["status"]);
    if (at === null || outcome === "skipped") return null;
    const metadata = object(row["build_trigger_metadata"]);
    let state: CiState = "unknown";
    if (outcome === "success") state = "passed";
    else if (outcome === "fail" || outcome === "failure" || outcome === "terminated") state = "failed";
    else if (outcome === "cancelled" || outcome === "canceled") state = "cancelled";
    else if (outcome === "" && status === "queued") state = "waiting";
    else if (outcome === "" && (status === "running" || status === "initializing")) state = "running";
    return {
      kind: "build",
      name: "Workers Builds",
      state,
      branch: text(metadata["branch"]) || null,
      title: headline(metadata["commit_message"]),
      at,
      tookMs: between(at, moment(row["stopped_on"])),
      failedAt: null,
    };
  });
  return newestFirst(runs.filter((run): run is CiRun => run !== null && (branch === null || run.branch === branch)))[0] ?? null;
}

export function cloudflareSource(token: string, account: string): CiSource {
  const ask = async (path: string): Promise<Json> => object(await getJson(`${API}${path}`, { Authorization: `Bearer ${token}` }));
  const get = async (path: string): Promise<unknown> => (await ask(path))["result"];

  async function readPages(path: string, row: Json, branch: string | null): Promise<CiReading> {
    const deployments =
      branch === null
        ? // The latest of any branch, and the one that is live when that is another.
          [object(row["latest_deployment"]), object(row["canonical_deployment"])]
        : objects(await get(`${path}/deployments`)).filter(
            (entry) => object(object(entry["deployment_trigger"])["metadata"])["branch"] === branch,
          );
    const runs = new Map<string, CiRun>();
    for (const deployment of deployments) {
      const run = readPagesDeployment(deployment);
      if (run !== null) runs.set(text(deployment["id"]) || run.at, run);
    }
    const found = newestFirst([...runs.values()]);
    return { runs: branch === null ? found : found.slice(0, 1), notes: [] };
  }

  async function readWorker(root: string, row: Json, branch: string | null): Promise<CiReading> {
    const name = text(row["id"]);
    const notes: string[] = [];
    const builds = async (): Promise<CiRun | null> => {
      const tag = text(row["tag"]);
      if (tag === "") return null;
      try {
        return readWorkerBuild(await get(`${root}/builds/workers/${encodeURIComponent(tag)}/builds`), branch);
      } catch (error) {
        // A Worker Cloudflare does not build has nothing there, which is no gap.
        if (!(error instanceof CiError && error.status === 404)) {
          notes.push("The token cannot read Workers Builds, so a build Cloudflare ran itself and that failed would not show.");
        }
        return null;
      }
    };
    const [build, live] = await Promise.all([
      builds(),
      // A live version does not say which branch it came from.
      branch === null ? get(`${root}/workers/scripts/${encodeURIComponent(name)}/deployments`).then(readWorkerDeployment) : null,
    ]);
    return { runs: [build, live].filter((run): run is CiRun => run !== null), notes };
  }

  async function pagesProjects(root: string): Promise<Array<{ at: number; project: CiProject }>> {
    const rows: Json[] = [];
    for (let page = 1; page <= PAGES_MAX; page++) {
      const body = await ask(`${root}/pages/projects?page=${page}`);
      rows.push(...objects(body["result"]));
      if (page >= (Number(object(body["result_info"])["total_pages"]) || 1)) break;
    }
    return rows.map((row) => {
      const name = text(row["name"]);
      return {
        at: Date.parse(text(object(row["latest_deployment"])["created_on"])) || 0,
        project: {
          name,
          names: [name, ...(Array.isArray(row["domains"]) ? row["domains"].map(text) : [])],
          read: (branch) => readPages(`${root}/pages/projects/${encodeURIComponent(name)}`, row, branch),
        },
      };
    });
  }

  async function workers(root: string): Promise<Array<{ at: number; project: CiProject }>> {
    return objects(await get(`${root}/workers/scripts`)).map((row) => ({
      at: Date.parse(text(row["modified_on"])) || 0,
      project: { name: text(row["id"]), names: [text(row["id"])], read: (branch) => readWorker(root, row, branch) },
    }));
  }

  return {
    id: "cloudflare",
    label: "Cloudflare",
    fanOut: 12,
    projects: async () => {
      const accounts = account !== "" ? [account] : objects(await get("/accounts")).map((row) => text(row["id"]));
      if (accounts.length === 0) throw new CiError("the token names no account; JARVIS_CI_CLOUDFLARE_ACCOUNT can", 403);
      const notes: string[] = [];
      const found: Array<{ at: number; project: CiProject }> = [];
      let answered = 0;
      let failure: unknown = null;
      for (const id of accounts) {
        const root = `/accounts/${encodeURIComponent(id)}`;
        const parts = [
          { what: "Pages projects", list: pagesProjects(root) },
          { what: "Workers", list: workers(root) },
        ];
        const settled = await Promise.allSettled(parts.map((part) => part.list));
        settled.forEach((result, index) => {
          if (result.status === "fulfilled") {
            answered++;
            found.push(...result.value);
            return;
          }
          failure = result.reason;
          const why = denied(result.reason) ? "the token may not read them" : reason(result.reason);
          notes.push(`Cloudflare's ${parts[index]?.what ?? "projects"} could not be read: ${why}.`);
        });
      }
      if (answered === 0) throw failure;
      return { projects: found.sort((a, b) => b.at - a.at).map((entry) => entry.project), notes };
    },
  };
}
