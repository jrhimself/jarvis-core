/**
 * GitHub: the workflow runs of a repository, and the deployments other hosts
 * report to it.
 *
 * "The last run" of a repository is the wrong answer more often than the right
 * one: it is usually a dependency bot or an automerge that skipped itself, sitting
 * on top of the build somebody is asking about. So it is the latest run of each
 * workflow, without the skipped ones, and the bots apart.
 */

import {
  between,
  CiError,
  denied,
  getJson,
  headline,
  kindOf,
  mapLimit,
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

const API = "https://api.github.com";
const REPO_PAGES = 5;
const ENVIRONMENTS = 3;
const FAILED_LOOKUPS = 3;

function runState(status: string, conclusion: string): CiState {
  if (status !== "completed") return status === "in_progress" ? "running" : "waiting";
  switch (conclusion) {
    case "success":
    case "neutral":
      return "passed";
    case "failure":
    case "timed_out":
    case "startup_failure":
      return "failed";
    case "cancelled":
    case "stale":
      return "cancelled";
    case "action_required":
      return "waiting";
    default:
      return "unknown";
  }
}

interface WorkflowRun extends CiRun {
  id: number;
}

/**
 * The latest run per workflow out of `GET /repos/{repo}/actions/runs`. Pure.
 *
 * The latest can be somebody's branch. When it is, the latest on the default
 * branch is kept as well, so a red pull request does not hide a green main, nor
 * the other way round.
 */
export function latestWorkflowRuns(body: unknown, defaultBranch: string): WorkflowRun[] {
  const all: Array<WorkflowRun & { workflow: string }> = [];
  for (const row of objects(object(body)["workflow_runs"])) {
    const at = moment(row["run_started_at"]) ?? moment(row["created_at"]);
    if (at === null || row["conclusion"] === "skipped") continue;
    const path = text(row["path"]);
    const bot = path.startsWith("dynamic/dependabot/");
    // A bot names every run after the update it tries; together they are one thing.
    const name = bot ? "Dependabot updates" : text(row["name"]) || path;
    const status = text(row["status"]);
    all.push({
      id: Number(row["id"]),
      workflow: bot ? "dependabot" : String(row["workflow_id"]),
      kind: bot ? "upkeep" : kindOf(name),
      name,
      state: runState(status, text(row["conclusion"])),
      branch: text(row["head_branch"]) || null,
      title: headline(row["display_title"]),
      at,
      tookMs: status === "completed" ? between(at, moment(row["updated_at"])) : null,
      failedAt: null,
    });
  }
  all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const kept: WorkflowRun[] = [];
  for (const workflow of new Set(all.map((run) => run.workflow))) {
    const runs = all.filter((run) => run.workflow === workflow);
    const latest = runs[0];
    const onDefault = runs.find((run) => run.branch === defaultBranch);
    for (const run of new Set([latest, onDefault])) {
      if (run === undefined) continue;
      const { workflow: _workflow, ...rest } = run;
      kept.push(rest);
    }
  }
  return kept;
}

/** The job and step a run broke on, out of `GET .../runs/{id}/jobs`. Pure. */
export function failedStep(body: unknown): string | null {
  const broke = (row: Json): boolean => ["failure", "timed_out"].includes(text(row["conclusion"]));
  const job = objects(object(body)["jobs"]).find(broke);
  if (job === undefined) return null;
  const step = objects(job["steps"]).find(broke);
  return headline([text(job["name"]), step === undefined ? "" : text(step["name"])].filter((part) => part !== "").join(" / "));
}

function deploymentState(state: string): CiState {
  switch (state) {
    case "success":
    // A newer deployment took its place: it did go out.
    case "inactive":
      return "passed";
    case "failure":
    case "error":
      return "failed";
    case "in_progress":
      return "running";
    case "queued":
    case "pending":
    case "waiting":
      return "waiting";
    default:
      return "unknown";
  }
}

export function githubSource(token: string): CiSource {
  const get = (path: string): Promise<unknown> =>
    getJson(`${API}${path}`, {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${token}`,
    });

  async function deployments(repo: string, branch: string | null): Promise<CiRun[]> {
    const query = new URLSearchParams({ per_page: "30", ...(branch === null ? {} : { ref: branch }) });
    const latest = new Map<string, Json>();
    for (const row of objects(await get(`/repos/${repo}/deployments?${query}`))) {
      const environment = text(row["environment"]);
      if (environment !== "" && !latest.has(environment)) latest.set(environment, row);
    }
    const read = await mapLimit([...latest].slice(0, ENVIRONMENTS), 3, async ([environment, row]): Promise<CiRun | null> => {
      const at = moment(row["created_at"]);
      if (at === null) return null;
      const status = objects(await get(`/repos/${repo}/deployments/${Number(row["id"])}/statuses?per_page=1`))[0];
      return {
        kind: "deploy",
        name: `deployment to ${headline(environment) ?? "an environment"}`,
        state: status === undefined ? "waiting" : deploymentState(text(status["state"])),
        branch: text(row["ref"]) || null,
        title: headline(row["description"]),
        at,
        tookMs: null,
        failedAt: null,
      };
    });
    return read.filter((run): run is CiRun => run !== null);
  }

  async function read(repo: string, knownDefault: string | null, branch: string | null): Promise<CiReading> {
    const notes: string[] = [];
    const defaultBranch = knownDefault ?? text(object(await get(`/repos/${repo}`))["default_branch"]);
    const query = new URLSearchParams({ per_page: "100", ...(branch === null ? {} : { branch }) });
    const [workflows, deployed] = await Promise.all([
      get(`/repos/${repo}/actions/runs?${query}`).then((body) => latestWorkflowRuns(body, defaultBranch)),
      deployments(repo, branch).catch((error: unknown) => {
        notes.push(`The deployments of ${repo} could not be read: ${reason(error)}.`);
        return [];
      }),
    ]);
    // Where it broke is worth a call each, but not a call for every red bot run.
    const failed = newestFirst(workflows.filter((run) => run.state === "failed" && run.kind !== "upkeep")) as WorkflowRun[];
    await mapLimit(failed.slice(0, FAILED_LOOKUPS), 3, async (run) => {
      run.failedAt = await get(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).then(failedStep, () => null);
    });
    return { runs: [...workflows, ...deployed], notes };
  }

  function project(fullName: string, defaultBranch: string | null): CiProject {
    const short = fullName.slice(fullName.lastIndexOf("/") + 1);
    return { name: short, names: [short, fullName], read: (branch) => read(fullName, defaultBranch, branch) };
  }

  return {
    id: "github",
    label: "GitHub",
    fanOut: 10,
    projects: async () => {
      const projects: CiProject[] = [];
      const notes: string[] = [];
      for (let page = 1; page <= REPO_PAGES; page++) {
        const body = await get(`/user/repos?sort=pushed&per_page=100&page=${page}`).catch((error: unknown) => {
          // Not a missing page but a token that is nobody's.
          if (denied(error)) throw new CiError(reason(error), 401);
          throw error;
        });
        const rows = objects(body);
        for (const row of rows) {
          const name = text(row["full_name"]);
          if (name !== "" && row["archived"] !== true) projects.push(project(name, text(row["default_branch"]) || null));
        }
        if (rows.length < 100) break;
        if (page === REPO_PAGES) notes.push(`Only the ${REPO_PAGES * 100} most recently pushed GitHub repositories were looked through.`);
      }
      return { projects, notes };
    },
    named: (query) => (/^[\w-]+\/[\w-][\w.-]*$/.test(query) ? project(query, null) : null),
  };
}
