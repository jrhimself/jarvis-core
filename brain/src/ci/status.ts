/**
 * The latest builds and deploys of a project, wherever it is built or hosted.
 *
 * Every connected source is asked at once and each answers or fails on its own:
 * a source that did not answer is named, never left out, because "the last build
 * passed" from half the sources is the kind of good news that is not.
 */

import { azureDevOpsSource } from "./azure-devops.js";
import { cloudflareSource } from "./cloudflare.js";
import { githubSource } from "./github.js";
import { mapLimit, reason, type CiProject, type CiRun, type CiSource } from "./types.js";

/** The credentials, as far as this needs core's configuration. */
export interface CiConfig {
  ciGithubToken: string;
  ciAzureOrg: string;
  ciAzureToken: string;
  ciCloudflareToken: string;
  ciCloudflareAccount: string;
}

export const CI_SOURCES = ["github", "azure-devops", "cloudflare"] as const;
export type CiSourceId = (typeof CI_SOURCES)[number];

/** What each source is called and what connects it. */
export const CI_NEEDS: Record<CiSourceId, { label: string; env: string }> = {
  github: { label: "GitHub", env: "JARVIS_CI_GITHUB_TOKEN" },
  "azure-devops": { label: "Azure DevOps", env: "JARVIS_CI_AZURE_ORG and JARVIS_CI_AZURE_TOKEN" },
  cloudflare: { label: "Cloudflare", env: "JARVIS_CI_CLOUDFLARE_TOKEN" },
};

/** The sources this deployment holds a credential for. */
export function ciSources(config: CiConfig): CiSource[] {
  return [
    ...(config.ciGithubToken === "" ? [] : [githubSource(config.ciGithubToken)]),
    ...(config.ciAzureOrg === "" || config.ciAzureToken === "" ? [] : [azureDevOpsSource(config.ciAzureOrg, config.ciAzureToken)]),
    ...(config.ciCloudflareToken === "" ? [] : [cloudflareSource(config.ciCloudflareToken, config.ciCloudflareAccount)]),
  ];
}

// ---------------------------------------------------------------------------
// Which project was meant. The name was heard, not typed.

function plain(name: string): string {
  return name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Words people put around a name that are not part of it. */
const AROUND = /\b(the|de|het|app|application|applicatie|project|repo|repository|website|site|pipeline|worker)\b/gi;

function score(query: string, name: string): number {
  if (query === "" || name === "") return 0;
  if (query === name) return 3;
  if (query.length >= 3 && name.startsWith(query)) return 2;
  if (query.length >= 3 && name.includes(query)) return 1;
  return 0;
}

/** The projects a spoken name fits best: only the best fit, and all that fit equally well. Pure. */
export function matchProjects<T extends { names: readonly string[] }>(projects: readonly T[], query: string): T[] {
  // As it was said first: a project really called "website" is found by that.
  for (const wanted of [plain(query), plain(query.replace(AROUND, " "))]) {
    const scored = projects.map((project) => ({ project, score: Math.max(0, ...project.names.map((name) => score(wanted, plain(name)))) }));
    const best = Math.max(0, ...scored.map((entry) => entry.score));
    if (best > 0) return scored.filter((entry) => entry.score === best).map((entry) => entry.project);
  }
  return [];
}

// ---------------------------------------------------------------------------
// Asking them all.

export interface CiQuestion {
  /** Null is everything: the most recently active projects. */
  project: string | null;
  source: CiSourceId | null;
  branch: string | null;
  kind: "build" | "deploy" | null;
}

export interface FoundRun extends CiRun {
  project: string;
  source: string;
}

export interface CiStatus {
  runs: FoundRun[];
  /** Projects that were found, whether or not anything ever ran there. */
  found: string[];
  /** What the sources do hold, when the name fits nothing. */
  known: string[];
  notes: string[];
  /** Sources that answered, and those that did not. */
  answered: string[];
  failed: string[];
}

/** Inside the minute a tool call gets, with room left for the answer. */
const SOURCE_DEADLINE_MS = 40_000;
const KNOWN_PER_SOURCE = 15;

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error("deadline");
      error.name = "TimeoutError";
      reject(error);
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function askSource(source: CiSource, question: CiQuestion) {
  const listed = await source.projects();
  const notes = [...listed.notes];
  let chosen: CiProject[] = listed.projects;
  if (question.project !== null) {
    chosen = matchProjects(listed.projects, question.project);
    const named = source.named?.(question.project.trim()) ?? null;
    // A full name is exact: a near miss in the list is another project.
    if (named !== null && !chosen.some((project) => project.names.some((name) => plain(name) === plain(question.project ?? "")))) {
      chosen = [named];
    }
  }
  if (chosen.length > source.fanOut) {
    notes.push(
      question.project === null
        ? `Only the ${source.fanOut} most recently active of ${chosen.length} projects on ${source.label} were read.`
        : `${chosen.length} projects on ${source.label} fit that name; only ${source.fanOut} were read.`,
    );
  }
  const runs: FoundRun[] = [];
  const found: string[] = [];
  let failure: unknown = null;
  const read = chosen.slice(0, source.fanOut);
  await mapLimit(read, 5, async (project) => {
    try {
      const reading = await project.read(question.branch);
      found.push(project.name);
      notes.push(...reading.notes);
      runs.push(...reading.runs.map((run) => ({ ...run, project: project.name, source: source.label })));
    } catch (error) {
      failure = error;
      notes.push(`${project.name} on ${source.label} could not be read: ${reason(error)}.`);
    }
  });
  if (failure !== null && found.length === 0) throw failure;
  return { runs, found, notes, known: listed.projects.slice(0, KNOWN_PER_SOURCE).map((project) => project.name) };
}

const URGENCY: Record<CiRun["state"], number> = { failed: 0, partial: 1, running: 2, waiting: 3, unknown: 4, cancelled: 5, passed: 6 };

/** Asks every source; `sources` is already narrowed to the ones connected. */
export async function readCiStatus(sources: readonly CiSource[], question: CiQuestion): Promise<CiStatus> {
  const asked = sources.filter((source) => question.source === null || source.id === question.source);
  const status: CiStatus = { runs: [], found: [], known: [], notes: [], answered: [], failed: [] };
  const settled = await Promise.allSettled(asked.map((source) => within(askSource(source, question), SOURCE_DEADLINE_MS)));
  settled.forEach((result, index) => {
    const label = asked[index]?.label ?? "";
    if (result.status === "rejected") {
      status.failed.push(label);
      status.notes.push(`${label} did not answer: ${reason(result.reason)}.`);
      return;
    }
    status.answered.push(label);
    status.runs.push(...result.value.runs);
    status.found.push(...result.value.found);
    status.known.push(...result.value.known);
    status.notes.push(...result.value.notes);
  });
  const { kind, project } = question;
  status.runs = status.runs
    .filter((run) => kind === null || run.kind === kind)
    .sort((a, b) => {
      const upkeep = Number(a.kind === "upkeep") - Number(b.kind === "upkeep");
      // About one project the latest leads; about everything, what is wrong does.
      const urgency = project === null ? URGENCY[a.state] - URGENCY[b.state] : 0;
      return upkeep || urgency || Date.parse(b.at) - Date.parse(a.at);
    });
  status.found = [...new Set(status.found)];
  status.known = [...new Set(status.known)];
  status.notes = [...new Set(status.notes)];
  return status;
}
