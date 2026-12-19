/** What the build tool says, worked out apart from the asking so it can be tested. */

import { answer, formatLocal, type HudTile, type PackAnswer } from "@jarvis/shared";

import { CI_NEEDS, CI_SOURCES, type CiQuestion, type CiSourceId, type CiStatus, type FoundRun } from "./status.js";
import type { CiState } from "./types.js";

const LINES_MAX = 14;
const FACTS_MAX = 6;
const NOTES_MAX = 6;

const SAID: Record<CiState, string> = {
  passed: "passed",
  partial: "partly succeeded",
  failed: "FAILED",
  cancelled: "was cancelled",
  running: "is running now",
  waiting: "is waiting to start or for approval",
  unknown: "has an outcome this does not know",
};

function took(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

function line(run: FoundRun): string {
  const when = formatLocal(new Date(run.at), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const kind = run.kind === "upkeep" ? "dependency bot, not a build of the project" : run.kind;
  return [
    `- ${run.project}, ${run.name} (${kind}, ${run.source}): ${SAID[run.state]}`,
    ...(run.failedAt === null ? [] : [`at ${run.failedAt}`]),
    `started ${when}`,
    ...(run.tookMs === null ? [] : [`took ${took(run.tookMs)}`]),
    ...(run.branch === null ? [] : [`on ${run.branch}`]),
    ...(run.title === null ? [] : [`"${run.title}"`]),
  ].join(", ");
}

function failure(text: string): PackAnswer & { isError: true } {
  return { content: [{ type: "text", text }], isError: true };
}

/** The sources there is no credential for, with what connects each. */
function unconnected(connected: readonly CiSourceId[]): string {
  return CI_SOURCES.filter((id) => !connected.includes(id))
    .map((id) => `${CI_NEEDS[id].label} (${CI_NEEDS[id].env})`)
    .join(", ");
}

/** The answer. `connected` is what has a credential here. Pure. */
export function ciAnswer(status: CiStatus, question: CiQuestion, connected: readonly CiSourceId[]): PackAnswer {
  const missing = unconnected(connected);
  if (connected.length === 0) {
    return failure(`No CI or hosting is connected, so no build can be read. Each needs a read token in the env file: ${missing}.`);
  }
  if (question.source !== null && !connected.includes(question.source)) {
    const need = CI_NEEDS[question.source];
    return failure(`${need.label} is not connected: it needs ${need.env} in the env file.`);
  }
  const notes = status.notes.slice(0, NOTES_MAX);
  if (status.notes.length > NOTES_MAX) notes.push(`${status.notes.length - NOTES_MAX} more things could not be read.`);
  if (status.answered.length === 0) return failure(notes.join("\n"));

  const where = status.answered.join(", ");
  if (status.found.length === 0) {
    const parts =
      question.project === null
        ? [`${where} shows no projects to this token.`]
        : [`No project called "${question.project}" in ${where}.`, ...(status.known.length === 0 ? [] : [`Recent ones there: ${status.known.join(", ")}.`])];
    if (missing !== "") parts.push(`Not connected, so not looked in: ${missing}.`);
    return answer([...parts, ...notes].join("\n"));
  }
  if (status.runs.length === 0) {
    const what = question.kind ?? "build or deploy";
    const branch = question.branch === null ? "" : ` on branch ${question.branch}`;
    return answer([`Found ${status.found.slice(0, 5).join(", ")} in ${where}, but no recent ${what}${branch}.`, ...notes].join("\n"));
  }

  const shown = status.runs.slice(0, LINES_MAX);
  const rest = status.runs.slice(LINES_MAX);
  const lines = shown.map(line);
  if (rest.length > 0) {
    const failed = rest.filter((run) => run.state === "failed");
    const bots = failed.length > 0 && failed.every((run) => run.kind === "upkeep") ? ", only dependency bots" : "";
    lines.push(`- and ${rest.length} more, ${failed.length === 0 ? "none of them failed" : `${failed.length} of them failed${bots}`}`);
  }
  const heading =
    question.project === null
      ? `The latest run of each pipeline in the most recently active projects (${where}), what is wrong first:`
      : `The latest run of each pipeline and deployment (${where}), newest first:`;
  const facts: HudTile[] = shown
    .filter((run) => run.kind !== "upkeep")
    .slice(0, FACTS_MAX)
    .map((run) => ({ label: `${run.project} · ${run.name}`, value: run.state, on: run.state === "passed" || run.state === "running" }));
  return answer([heading, ...lines, ...notes].join("\n"), facts);
}
