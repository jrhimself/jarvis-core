/**
 * What Claude cost this month, for the meter in the header.
 *
 * Two figures that are paid for differently and are kept apart on purpose.
 *
 * The bill is money: what the organisation's API keys cost, as Anthropic
 * charges it. It comes from the Usage and Cost Analytics API, grouped by key,
 * and the keys are named from the organisation's own list, so an app that gets
 * a key of its own shows up as a line of its own without anything changing
 * here. Reading it needs an Admin API key, which can manage the whole
 * organisation; without one the bill is simply not shown. Anthropic's figures
 * run four to twenty-four hours behind, so the most recent days are "not known
 * yet" rather than zero.
 *
 * The subscription is not money. The assistant runs on the claude.ai
 * subscription and is never billed per token; what is shown is what its calls
 * would have cost at API prices, as the SDK reports after every call and the
 * `usage` table keeps. It sits beside the bill and is never added to it.
 */

import { formatter, type ClaudeCost, type CostLine } from "@jarvis/shared";

import type { Config } from "./config.js";
import type { MemoryStore } from "./memory/store.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const API = "https://api.anthropic.com/v1/organizations";
const HEADERS_BASE = {
  "anthropic-version": "2026-10-21",
};
/** The cost endpoint is in beta and answers a bare 404 without this. */
const COST_BETA = "analytics-usage-cost-2026-08-24";

/** Where each kind of call goes on the screen: what it was for, not how it is stored. */
const KIND_GROUP: Record<string, string> = {
  turn: "conversations",
  "catch-up": "conversations",
  supervise: "runners",
  distil: "nightly",
  consolidate: "nightly",
  recipes: "nightly",
  core: "nightly",
};
const GROUP_ORDER = ["conversations", "runners", "nightly", "other"];

// ---------------------------------------------------------------------------
// The month, in the deployment's own zone.

/** The local date of a moment, as YYYY-MM-DD. */
export function localDay(at: Date): string {
  // en-CA writes dates the ISO way round, which is the only reason it is used.
  return formatter({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA").format(at);
}

/** How many days a month has, from YYYY-MM. */
export function daysIn(month: string): number {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
}

// ---------------------------------------------------------------------------
// The subscription: what the assistant's own calls would have cost.

/** The month's calls summed per day and per purpose. Pure. */
export function subscriptionFrom(
  rows: ReadonlyArray<{ at: string; kind: string; costUsd: number }>,
  now: Date,
): { month: string; days: number; subscription: ClaudeCost["subscription"] } {
  const today = localDay(now);
  const month = today.slice(0, 7);
  const days = daysIn(month);
  const perDay = new Array<number>(days).fill(0);
  const groups = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    const day = localDay(new Date(row.at));
    if (day.slice(0, 7) !== month || !Number.isFinite(row.costUsd)) continue;
    const index = Number(day.slice(8, 10)) - 1;
    perDay[index] = (perDay[index] ?? 0) + row.costUsd;
    const group = KIND_GROUP[row.kind] ?? "other";
    groups.set(group, (groups.get(group) ?? 0) + row.costUsd);
    total += row.costUsd;
  }
  const kinds: CostLine[] = GROUP_ORDER.filter((name) => (groups.get(name) ?? 0) > 0).map((name) => ({
    name,
    dollars: groups.get(name) ?? 0,
  }));
  return {
    month,
    days,
    subscription: { total, today: perDay[Number(today.slice(8, 10)) - 1] ?? 0, perDay, kinds },
  };
}

// ---------------------------------------------------------------------------
// The bill: what the organisation's API keys cost.

/** One row of the cost endpoint, as far as the meter needs it. */
export interface CostRow {
  /** The UTC day the row starts on, YYYY-MM-DD; null for a row that covers the whole range. */
  day: string | null;
  keyId: string | null;
  dollars: number;
}

/**
 * One page of `GET /organizations/analytics/cost`. Pure.
 *
 * Amounts are decimal strings in cents ("41280.000000" is $412.80). A row whose
 * amount cannot be read is left out rather than counted as nothing.
 */
export function readCostPage(body: unknown, bucketed: boolean): {
  rows: CostRow[];
  next: string | null;
  refreshedAt: string | null;
} {
  const page = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const data = Array.isArray(page["data"]) ? page["data"] : [];
  const rows: CostRow[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as Record<string, unknown>;
    const cost = row["cost"] as Record<string, unknown> | undefined;
    const cents = Number(cost?.["amount"]);
    if (!Number.isFinite(cents)) continue;
    const group = row["group"] as Record<string, unknown> | undefined;
    const keyId = typeof group?.["api_key_id"] === "string" ? group["api_key_id"] : null;
    const start = typeof row["starting_at"] === "string" ? row["starting_at"].slice(0, 10) : null;
    rows.push({ day: bucketed ? start : null, keyId, dollars: cents / 100 });
  }
  const next = page["has_more"] === true && typeof page["next_page"] === "string" ? page["next_page"] : null;
  const refreshedAt = typeof page["data_refreshed_at"] === "string" ? page["data_refreshed_at"] : null;
  return { rows, next, refreshedAt };
}

/** One page of `GET /organizations/api_keys`: id to name. Pure. */
export function readKeyPage(body: unknown): { names: Array<[string, string]>; after: string | null } {
  const page = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const data = Array.isArray(page["data"]) ? page["data"] : [];
  const names: Array<[string, string]> = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const key = item as Record<string, unknown>;
    if (typeof key["id"] === "string" && typeof key["name"] === "string" && key["name"].trim() !== "") {
      names.push([key["id"], key["name"].trim()]);
    }
  }
  const after = page["has_more"] === true && typeof page["last_id"] === "string" ? page["last_id"] : null;
  return { names, after };
}

/** What a key is called on the screen: its own name, or the end of its id. */
export function keyName(id: string | null, names: ReadonlyMap<string, string>): string {
  if (id === null) return "Console";
  return names.get(id) ?? `key …${id.slice(-4)}`;
}

/**
 * The month's bill per key and per day. Pure.
 *
 * Days after the last one Anthropic says is complete are null, not zero: a
 * day that is not in yet would otherwise look like a day nothing was spent.
 */
export function billFrom(
  rows: readonly CostRow[],
  names: ReadonlyMap<string, string>,
  month: string,
  refreshedAt: string | null,
): NonNullable<ClaudeCost["bill"]> {
  const days = daysIn(month);
  const complete = refreshedAt === null ? null : refreshedAt.slice(0, 10);
  const perDay: Array<number | null> = Array.from({ length: days }, (_, index) => {
    const day = `${month}-${String(index + 1).padStart(2, "0")}`;
    return complete !== null && day <= complete ? 0 : null;
  });
  const byKey = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    const name = keyName(row.keyId, names);
    byKey.set(name, (byKey.get(name) ?? 0) + row.dollars);
    total += row.dollars;
    if (row.day !== null && row.day.slice(0, 7) === month) {
      const index = Number(row.day.slice(8, 10)) - 1;
      perDay[index] = (perDay[index] ?? 0) + row.dollars;
    }
  }
  const keys = [...byKey.entries()]
    .map(([name, dollars]) => ({ name, dollars }))
    .sort((a, b) => b.dollars - a.dollars);
  return { total, keys, perDay, through: refreshedAt };
}

/** The UTC moments the month's bill is asked for: from the 1st up to the start of tomorrow. */
export function billRange(month: string, now: Date): { from: string; to: string } {
  const from = `${month}-01T00:00:00Z`;
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY_MS);
  // Just after midnight on the 1st, local time can be a month ahead of UTC.
  const to = tomorrow.getTime() > Date.parse(from) ? tomorrow : new Date(Date.parse(from) + DAY_MS);
  return { from, to: to.toISOString().replace(".000Z", "Z") };
}

async function getJson(url: string, key: string, beta?: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { ...HEADERS_BASE, "x-api-key": key, ...(beta === undefined ? {} : { "anthropic-beta": beta }) },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // The body names what was wrong; it never carries the key.
    const text = (await response.text()).slice(0, 200);
    throw new Error(`${response.status} ${text}`);
  }
  return response.json();
}

/** Every key's name, across pages. */
export async function fetchKeyNames(key: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({ limit: "1000" });
    if (after !== null) query.set("after_id", after);
    const read = readKeyPage(await getJson(`${API}/api_keys?${query}`, key));
    for (const [id, name] of read.names) names.set(id, name);
    after = read.after;
    if (after === null) break;
  }
  return names;
}

/**
 * The month's cost rows per key, a row per day when the endpoint allows it.
 *
 * Asked per day first, for the bars. Should that be refused, the totals per key
 * are asked once for the whole month instead: the bars go blank, the bill
 * itself stays right.
 */
export async function fetchCostRows(
  key: string,
  month: string,
  now: Date,
): Promise<{ rows: CostRow[]; refreshedAt: string | null }> {
  const { from, to } = billRange(month, now);
  const ask = async (bucketed: boolean): Promise<{ rows: CostRow[]; refreshedAt: string | null }> => {
    const rows: CostRow[] = [];
    let refreshedAt: string | null = null;
    let next: string | null = null;
    for (let page = 0; page < 10; page++) {
      const query = new URLSearchParams({ starting_at: from, limit: "1000" });
      query.append("group_by[]", "api_key_id");
      if (bucketed) {
        query.set("ending_at", to);
        query.set("time_bucket_width", "1d");
      }
      if (next !== null) query.set("page", next);
      const read = readCostPage(await getJson(`${API}/analytics/cost?${query}`, key, COST_BETA), bucketed);
      rows.push(...read.rows);
      refreshedAt = read.refreshedAt ?? refreshedAt;
      next = read.next;
      if (next === null) break;
    }
    return { rows, refreshedAt };
  };
  try {
    return await ask(true);
  } catch (error) {
    console.warn("claude cost: per-day figures refused, asking for the month instead:", String(error));
    return ask(false);
  }
}

// ---------------------------------------------------------------------------
// What is known now, and who is listening.

type Listener = (cost: ClaudeCost) => void;

let current: ClaudeCost | null = null;
const listeners = new Set<Listener>();

/** The bill moves slowly and is hours behind anyway: asked at most this often. */
export const BILL_INTERVAL_MS = 30 * 60 * 1000;
/** Key names change when somebody makes a key: a few times a year. */
export const NAMES_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** After a refusal: not asked again before this, so a wrong key is one line in the log, not one a tick. */
export const BILL_RETRY_MS = 15 * 60 * 1000;

let bill: { value: NonNullable<ClaudeCost["bill"]>; month: string; at: number } | null = null;
let failedAt = 0;
let names: { value: Map<string, string>; at: number } | null = null;

/** The latest figures, or null before they were first worked out. */
export function claudeCostNow(): ClaudeCost | null {
  return current;
}

/** Hears every change. Returns the way to stop hearing. */
export function onClaudeCost(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function freshBill(config: Config, month: string, now: Date): Promise<ClaudeCost["bill"]> {
  if (config.anthropicAdminKey === "") return null;
  const message = "Anthropic did not answer";
  const stale = (): NonNullable<ClaudeCost["bill"]> =>
    bill !== null && bill.month === month
      ? { ...bill.value, error: message }
      : { total: 0, keys: [], perDay: new Array<number | null>(daysIn(month)).fill(null), through: null, error: message };
  const due = bill === null || bill.month !== month || now.getTime() - bill.at >= BILL_INTERVAL_MS;
  if (!due && bill !== null) return bill.value;
  if (now.getTime() - failedAt < BILL_RETRY_MS) return stale();
  try {
    if (names === null || now.getTime() - names.at >= NAMES_INTERVAL_MS) {
      names = { value: await fetchKeyNames(config.anthropicAdminKey), at: now.getTime() };
    }
    const read = await fetchCostRows(config.anthropicAdminKey, month, now);
    bill = { value: billFrom(read.rows, names.value, month, read.refreshedAt), month, at: now.getTime() };
    failedAt = 0;
    return bill.value;
  } catch (error) {
    console.error("claude cost: could not read the bill:", String(error));
    failedAt = now.getTime();
    // The last bill that was read stays on screen, marked; with none, an empty one says why.
    return stale();
  }
}

/**
 * Works the month out again and tells every screen when anything changed.
 *
 * The subscription's figures are read from the database every time, which is a
 * small query; the bill is fetched only when it is due.
 */
export async function refreshClaudeCost(config: Config, store: MemoryStore, now = new Date()): Promise<ClaudeCost> {
  // Thirty-two days back always covers the local month, whatever the zone.
  const since = new Date(now.getTime() - 32 * DAY_MS).toISOString();
  const own = subscriptionFrom(store.usageCostsSince(since), now);
  const next: ClaudeCost = {
    month: own.month,
    days: own.days,
    bill: await freshBill(config, own.month, now),
    subscription: own.subscription,
    at: now.toISOString(),
  };
  const before = current;
  current = next;
  const same =
    before !== null &&
    JSON.stringify({ ...before, at: "" }) === JSON.stringify({ ...next, at: "" });
  if (!same) for (const listener of listeners) listener(next);
  return next;
}

/** Back to knowing nothing. For the tests, which share this module. */
export function forgetClaudeCost(): void {
  current = null;
  bill = null;
  names = null;
  failedAt = 0;
  listeners.clear();
}
