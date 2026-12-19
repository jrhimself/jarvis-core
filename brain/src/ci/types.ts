/**
 * What a place that builds or deploys software has to answer, whichever it is.
 *
 * A source lists the projects its credential can see and reads the latest runs
 * of one of them. Everything above this file -- finding the project somebody
 * named, the sentence, the figures on the desk -- is written once against these
 * shapes, so another CI service is one more file beside the others.
 */

export type CiState = "passed" | "partial" | "failed" | "cancelled" | "running" | "waiting" | "unknown";

/**
 * `upkeep` is a run that says nothing about the project's own code, such as a
 * dependency bot trying an update. It is reported, because it can fail, and kept
 * apart, because "did the last build pass" is not a question about it.
 */
export type CiKind = "build" | "deploy" | "upkeep";

export interface CiRun {
  kind: CiKind;
  /** The workflow, the pipeline, or the environment that was deployed to. */
  name: string;
  state: CiState;
  branch: string | null;
  /** What was built: the first line of the commit, mostly. Somebody else's words. */
  title: string | null;
  /** When it started. */
  at: string;
  /** How long it took, once it is over and when the source says. */
  tookMs: number | null;
  /** The job and step it broke on, when the source says. */
  failedAt: string | null;
}

export interface CiReading {
  runs: CiRun[];
  /** What could not be read, so a gap is never mistaken for good news. */
  notes: string[];
}

export interface CiProject {
  /** As it is said and shown. */
  name: string;
  /** Every name it may be asked for by. */
  names: readonly string[];
  /** The latest run per workflow, pipeline or environment, on one branch when asked. */
  read: (branch: string | null) => Promise<CiReading>;
}

export interface CiSource {
  id: "github" | "azure-devops" | "cloudflare";
  label: string;
  /** How many projects one question may read here: some cost a call each, some none. */
  fanOut: number;
  /** What the credential can see, the most recently active first where the source knows. */
  projects: () => Promise<{ projects: CiProject[]; notes: string[] }>;
  /** A project named in full that the list does not hold, such as a public repository. */
  named?: (query: string) => CiProject | null;
}

// ---------------------------------------------------------------------------
// Reading JSON nobody promised the shape of.

export type Json = Record<string, unknown>;

export function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

export function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A date as ISO, or null for anything that is not one. */
export function moment(value: unknown): string | null {
  const at = Date.parse(text(value));
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

export function between(from: string | null, to: string | null): number | null {
  if (from === null || to === null) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return ms >= 0 ? ms : null;
}

const TITLE_MAX = 80;

/** The first line of a commit message, short enough to be said. Null when there is none. */
export function headline(value: unknown): string | null {
  const line = (text(value).trim().split(/[\r\n]/, 1)[0] ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  if (line === "") return null;
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
}

/** A pipeline called "Deploy prod" is a deploy, whichever service runs it, and one named after a bot is the bot's. */
export function kindOf(name: string): CiKind {
  if (/dependabot|renovate/i.test(name)) return "upkeep";
  return /deploy|release|publish|\bpages\b|\bcd\b/i.test(name) ? "deploy" : "build";
}

export function newestFirst(runs: readonly CiRun[]): CiRun[] {
  return [...runs].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

// ---------------------------------------------------------------------------
// Asking.

const REQUEST_TIMEOUT_MS = 10_000;

/** A refusal, with its status apart so a caller can tell "not allowed" from "broken". */
export class CiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Whether the source said this credential may not read this, as opposed to failing. */
export function denied(error: unknown): boolean {
  return error instanceof CiError && [401, 403, 404].includes(error.status);
}

export function reason(error: unknown): string {
  if (error instanceof CiError) return error.message;
  if (error instanceof Error && error.name === "TimeoutError") return "it took too long to answer";
  return "it could not be reached";
}

/**
 * One GET. The response body of a failure stays out of the message: the status
 * says what matters, and a body can name accounts.
 *
 * Redirects are not followed, because the one that matters is Azure DevOps
 * sending an expired token to a sign-in page, which answers 200 with HTML.
 */
export async function getJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const response = await fetch(url, {
    headers: { "User-Agent": "jarvis-core", ...headers },
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const status = response.status;
  if (status === 401 || status === 203 || status === 302) throw new CiError("it refused the token, which may have expired", 401);
  if (status === 403) throw new CiError("the token is not allowed to read this, or its rate limit is reached", 403);
  if (status === 404) throw new CiError("it does not exist, or the token cannot see it", 404);
  if (!response.ok) throw new CiError(`it answered ${status}`, status);
  return response.json().catch(() => {
    throw new CiError("it answered with something that is not JSON", status);
  });
}

/** Maps with at most `limit` calls under way, keeping the order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
