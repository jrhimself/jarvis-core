/**
 * How much of the month's free GitHub Actions time is used, for the meter in the header.
 *
 * GitHub Free includes runner time in private repositories every month, and
 * counts it in dollars since every runner got a price per minute: $12 on Free,
 * which is about 2,000 minutes on the standard Linux runner, less on Windows and
 * far less on macOS. Runs in public repositories are free and do not count.
 * When the free part is gone, runs either cost money or stop, depending on the
 * account's budget, and the first anybody used to see of it was a red check.
 *
 * The figures come from the billing usage report of the personal account: a
 * line per day, product, runner and repository, with what it would cost
 * (`grossAmount`), what was taken off (`discountAmount`) and what is billed
 * (`netAmount`). A public repository's runs are taken off in full as well, so
 * the discount alone cannot tell the free part from a public run: the account's
 * public repositories are asked for by name and kept apart. What is left is the
 * private runs' gross cost, and that is what eats the free part.
 *
 * No endpoint says how much is free, so that one figure is configuration.
 */

import { join } from "node:path";

import { formatter, type ActionsRepo, type ActionsUsage, type SpeechLang } from "@jarvis/shared";

import type { Config } from "./config.js";
import { noteSaidIn, readSaidIn } from "./said.js";
import { PACE_TRUSTED_AFTER_DAYS } from "./voice/balance.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const API = "https://api.github.com";

// ---------------------------------------------------------------------------
// The month, as GitHub meters it: the calendar month in UTC.

/** The month `now` falls in: its key, where it began and when the free part starts again. */
export function actionsMonth(now: Date): { month: string; start: Date; resetsAt: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { month: start.toISOString().slice(0, 7), start, resetsAt };
}

// ---------------------------------------------------------------------------
// Reading GitHub's answers. Pure, and forgiving: a line that cannot be read is
// left out rather than counted as nothing.

/** One line of the usage report, as far as the meter needs it. */
export interface UsageItem {
  /** The UTC day, YYYY-MM-DD. */
  day: string;
  product: string;
  sku: string;
  quantity: number;
  unitType: string;
  grossAmount: number;
  discountAmount: number;
  netAmount: number;
  repositoryName: string | null;
}

function amount(value: unknown): number {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : Number.NaN;
}

/** The lines of `GET /users/{user}/settings/billing/usage`. */
export function readUsageItems(body: unknown): UsageItem[] {
  const page = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const data = Array.isArray(page["usageItems"]) ? page["usageItems"] : [];
  const items: UsageItem[] = [];
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null) continue;
    const row = entry as Record<string, unknown>;
    const day = typeof row["date"] === "string" ? row["date"].slice(0, 10) : "";
    const gross = amount(row["grossAmount"]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(gross)) continue;
    const quantity = amount(row["quantity"]);
    const discount = amount(row["discountAmount"]);
    const net = amount(row["netAmount"]);
    const repository = typeof row["repositoryName"] === "string" && row["repositoryName"].trim() !== "" ? row["repositoryName"].trim() : null;
    items.push({
      day,
      product: typeof row["product"] === "string" ? row["product"] : "",
      sku: typeof row["sku"] === "string" ? row["sku"] : "",
      quantity: Number.isNaN(quantity) ? 0 : quantity,
      unitType: typeof row["unitType"] === "string" ? row["unitType"] : "",
      grossAmount: gross,
      discountAmount: Number.isNaN(discount) ? 0 : discount,
      netAmount: Number.isNaN(net) ? 0 : net,
      repositoryName: repository,
    });
  }
  return items;
}

/** The public repositories in one page of `GET /users/{user}/repos`, by name and by owner/name, lower case. */
export function readPublicRepos(body: unknown): string[] {
  const data = Array.isArray(body) ? body : [];
  const names: string[] = [];
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null) continue;
    const repo = entry as Record<string, unknown>;
    // A token that can see private repositories lists them here too.
    if (repo["private"] !== false) continue;
    if (typeof repo["name"] === "string") names.push(repo["name"].toLowerCase());
    if (typeof repo["full_name"] === "string") names.push(repo["full_name"].toLowerCase());
  }
  return names;
}

/** The runner a SKU bills: `actions_linux`, `actions_windows_4_core`, `actions_macos`. */
export function runnerOf(sku: string): ActionsRepo["runner"] {
  const name = sku.toLowerCase();
  if (name.includes("windows")) return "windows";
  if (name.includes("macos")) return "macos";
  if (name.includes("linux")) return "linux";
  return "other";
}

/** A repository as the screen names it: without its owner. */
function shortName(repository: string): string {
  return repository.slice(repository.lastIndexOf("/") + 1);
}

function isPublic(repository: string | null, publicRepos: ReadonlySet<string>): boolean {
  if (repository === null) return false;
  const name = repository.toLowerCase();
  return publicRepos.has(name) || publicRepos.has(shortName(name));
}

/** Whether a line is runner time, as opposed to storage or another product. */
function isRunnerTime(item: UsageItem): boolean {
  return item.product.toLowerCase() === "actions" && item.unitType.toLowerCase().startsWith("minute");
}

// ---------------------------------------------------------------------------
// The month worked out.

/** The meter while GitHub is silent: what was known last, and nothing else. Pure. */
export function actionsUnknown(included: number, now: Date, lastKnown: ActionsUsage["lastKnown"]): ActionsUsage {
  const { month, start, resetsAt } = actionsMonth(now);
  return {
    month,
    periodStart: start.toISOString(),
    resetsAt: resetsAt.toISOString(),
    included,
    used: null,
    minutes: null,
    billed: null,
    repos: [],
    publicMinutes: null,
    perDay: null,
    minutesPerDay: null,
    runsOutAt: null,
    outSince: null,
    level: "unknown",
    // A figure from last month says nothing about this one.
    lastKnown: lastKnown !== null && lastKnown.at.slice(0, 7) === month ? lastKnown : null,
    at: now.toISOString(),
  };
}

/**
 * The month's usage worked out into what the screen and the warning need. Pure.
 *
 * What counts against the free part is the private runs' gross cost: the
 * discount on them is the free part being spent. What is billed is GitHub's own
 * net figure, public runs included, which is nothing for those.
 */
export function actionsFrom(
  items: readonly UsageItem[],
  publicRepos: ReadonlySet<string>,
  included: number,
  now: Date,
): ActionsUsage {
  const { month, start, resetsAt } = actionsMonth(now);
  const byRepo = new Map<string, { dollars: number; minutes: number; runners: Map<ActionsRepo["runner"], number> }>();
  const byDay = new Map<string, number>();
  let used = 0;
  let minutes = 0;
  let billed = 0;
  let publicMinutes = 0;
  for (const item of items) {
    if (!isRunnerTime(item) || item.day.slice(0, 7) !== month) continue;
    billed += item.netAmount;
    if (isPublic(item.repositoryName, publicRepos)) {
      publicMinutes += item.quantity;
      continue;
    }
    used += item.grossAmount;
    minutes += item.quantity;
    byDay.set(item.day, (byDay.get(item.day) ?? 0) + item.grossAmount);
    // A line without a repository is still runner time the account pays for.
    const name = item.repositoryName === null ? "—" : shortName(item.repositoryName);
    const repo = byRepo.get(name) ?? { dollars: 0, minutes: 0, runners: new Map() };
    repo.dollars += item.grossAmount;
    repo.minutes += item.quantity;
    const runner = runnerOf(item.sku);
    repo.runners.set(runner, (repo.runners.get(runner) ?? 0) + item.grossAmount);
    byRepo.set(name, repo);
  }

  const repos: ActionsRepo[] = [...byRepo.entries()]
    .map(([name, repo]) => {
      const runner = [...repo.runners.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "other";
      return { name, dollars: repo.dollars, minutes: repo.minutes, runner };
    })
    .filter((repo) => repo.dollars > 0 || repo.minutes > 0)
    .sort((a, b) => b.dollars - a.dollars);

  // The day the running total reached the free part, when it has.
  let outSince: string | null = null;
  if (included > 0 && used >= included) {
    let total = 0;
    for (const [day, dollars] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      total += dollars;
      if (total >= included) {
        outSince = `${day}T00:00:00.000Z`;
        break;
      }
    }
  }

  // Under a day the division is noise; a day is the least it is worked out over.
  const elapsedDays = (now.getTime() - start.getTime()) / DAY_MS;
  const days = Math.max(1, elapsedDays);
  const perDay = used / days;
  const out = billed > 0.005 || (included > 0 ? used >= included : used > 0);
  let runsOutAt: Date | null = null;
  if (!out && perDay > 0) {
    const runs = new Date(now.getTime() + ((included - used) / perDay) * DAY_MS);
    if (runs.getTime() < resetsAt.getTime()) runsOutAt = runs;
  }
  const level: ActionsUsage["level"] = out
    ? "out"
    : runsOutAt !== null && elapsedDays >= PACE_TRUSTED_AFTER_DAYS
      ? "low"
      : "ok";
  const at = now.toISOString();
  return {
    month,
    periodStart: start.toISOString(),
    resetsAt: resetsAt.toISOString(),
    included,
    used,
    minutes,
    billed,
    repos,
    publicMinutes,
    perDay,
    minutesPerDay: minutes / days,
    runsOutAt: runsOutAt?.toISOString() ?? null,
    outSince,
    level,
    lastKnown: { used, at },
    at,
  };
}

// ---------------------------------------------------------------------------
// What JARVIS says by itself.

function spokenDate(iso: string, lang: SpeechLang): string {
  return formatter({ day: "numeric", month: "long", timeZone: "UTC" }, lang === "en" ? "en-GB" : "nl-NL").format(new Date(iso));
}

function spokenDollars(value: number, lang: SpeechLang): string {
  return `$${value.toLocaleString(lang === "en" ? "en-GB" : "nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The line JARVIS says by itself, or null when there is nothing to say. Pure.
 *
 * The same two moments as the voice: that the pace will not reach the reset,
 * and that the free part is gone. Each once a month; `said` holds what was
 * already said in this one.
 */
export function actionsWarningFor(
  usage: ActionsUsage,
  said: readonly string[],
  lang: SpeechLang,
): { key: "low" | "out"; text: string } | null {
  if (usage.level === "out" && !said.includes("out")) {
    const until = spokenDate(usage.resetsAt, lang);
    const billed = usage.billed ?? 0;
    if (lang === "en") {
      return {
        key: "out",
        text: billed > 0
          ? `Your free GitHub Actions minutes are used up. What runs now is billed: ${spokenDollars(billed, lang)} so far.`
          : `Your free GitHub Actions minutes are used up. Until ${until}, runs in your private repositories cost money, or do not run without a budget.`,
      };
    }
    return {
      key: "out",
      text: billed > 0
        ? `Je gratis GitHub Actions-minuten zijn op. Wat nu draait wordt gefactureerd, tot nu ${spokenDollars(billed, lang)}.`
        : `Je gratis GitHub Actions-minuten zijn op. Tot ${until} kosten runs in je privé-repo's geld, of draaien ze niet als er geen budget is.`,
    };
  }
  if (usage.level === "low" && !said.includes("low") && !said.includes("out")) {
    if (usage.runsOutAt === null) return null;
    const when = spokenDate(usage.runsOutAt, lang);
    const short = Math.max(1, Math.round((Date.parse(usage.resetsAt) - Date.parse(usage.runsOutAt)) / DAY_MS));
    if (lang === "en") {
      return {
        key: "low",
        text: `For your information: at this pace your free GitHub Actions minutes run out around ${when}, ${short} days before the reset.`,
      };
    }
    return {
      key: "low",
      text: `Ter info: in dit tempo zijn je gratis GitHub Actions-minuten rond ${when} op, ${short} dagen voor de reset.`,
    };
  }
  return null;
}

/** File name under the configured data directory. */
export const ACTIONS_WARNED_FILE = "actions-warned.json";

let saidPath = "";

/** Point the warning memory at a data directory. Called once at process start. */
export function configureActionsStore(dataDir: string): void {
  saidPath = join(dataDir, ACTIONS_WARNED_FILE);
}

/** What was already said this month. */
export function readActionsSaid(month: string): string[] {
  return readSaidIn(saidPath, month);
}

/** Remembers that a warning was said this month. */
export function noteActionsSaid(month: string, key: string): void {
  noteSaidIn(saidPath, month, key, "actions");
}

// ---------------------------------------------------------------------------
// Asking GitHub.

async function getJson(path: string, token: string): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${token}`,
      "User-Agent": "jarvis-core",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // The body names what was wrong; it never carries the token.
    const text = (await response.text()).slice(0, 200);
    throw new Error(`${response.status} ${text}`);
  }
  return response.json();
}

/** Whose account the token belongs to. */
export async function fetchLogin(token: string): Promise<string> {
  const body = (await getJson("/user", token)) as Record<string, unknown> | null;
  const login = body?.["login"];
  if (typeof login !== "string" || login === "") throw new Error("the token names no account");
  return login;
}

/** The account's public repositories, across pages. */
export async function fetchPublicRepos(token: string, login: string): Promise<Set<string>> {
  const names = new Set<string>();
  for (let page = 1; page <= 10; page++) {
    const body = await getJson(`/users/${encodeURIComponent(login)}/repos?type=owner&per_page=100&page=${page}`, token);
    for (const name of readPublicRepos(body)) names.add(name);
    if (!Array.isArray(body) || body.length < 100) break;
  }
  return names;
}

/** This month's lines of the usage report. */
export async function fetchUsageItems(token: string, login: string, now: Date): Promise<UsageItem[]> {
  const query = new URLSearchParams({ year: String(now.getUTCFullYear()), month: String(now.getUTCMonth() + 1) });
  return readUsageItems(await getJson(`/users/${encodeURIComponent(login)}/settings/billing/usage?${query}`, token));
}

// ---------------------------------------------------------------------------
// What is known now, and who is listening.

type Listener = (usage: ActionsUsage) => void;

let current: ActionsUsage | null = null;
const listeners = new Set<Listener>();
let account: { login: string; publicRepos: Set<string>; at: number } | null = null;

/** Who the token is and which repositories are public change rarely: asked again this often. */
export const ACCOUNT_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** The latest figures, or null before they were first read (and always without a token). */
export function actionsUsageNow(): ActionsUsage | null {
  return current;
}

/** Hears every change. Returns the way to stop hearing. */
export function onActionsUsage(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * What a screen shows of the figures. The pace moves a little with every hour
 * that passes even when nothing ran, and a screen redrawn for that is a screen
 * that flickers: the day it runs out on is what counts, not the minute.
 */
function shown(usage: ActionsUsage): string {
  return JSON.stringify({
    ...usage,
    at: "",
    lastKnown: null,
    perDay: null,
    minutesPerDay: null,
    runsOutAt: usage.runsOutAt?.slice(0, 10) ?? null,
  });
}

function publish(next: ActionsUsage): void {
  const before = current;
  current = next;
  if (before === null || shown(before) !== shown(next)) for (const listener of listeners) listener(next);
}

/**
 * Reads the month again and tells every screen when anything changed.
 *
 * Null without a token: then there is no meter at all, and no screen is told
 * about one. A refusal keeps the last figure as `lastKnown` and turns the
 * meter grey until GitHub answers again.
 */
export async function refreshActionsUsage(config: Config, now = new Date()): Promise<ActionsUsage | null> {
  const token = config.githubBillingToken;
  if (token === "") return null;
  try {
    if (account === null || now.getTime() - account.at >= ACCOUNT_INTERVAL_MS) {
      const login = await fetchLogin(token);
      account = { login, publicRepos: await fetchPublicRepos(token, login), at: now.getTime() };
    }
    const items = await fetchUsageItems(token, account.login, now);
    const next = actionsFrom(items, account.publicRepos, config.githubActionsIncludedUsd, now);
    publish(next);
    return next;
  } catch (error) {
    console.error("actions: could not read the usage report:", String(error));
    const next = actionsUnknown(config.githubActionsIncludedUsd, now, current?.lastKnown ?? null);
    publish(next);
    return next;
  }
}

/** Back to knowing nothing. For the tests, which share this module. */
export function forgetActionsUsage(): void {
  current = null;
  account = null;
  saidPath = "";
  listeners.clear();
}
