/**
 * What Claude cost: the subscription's value from the usage table, the bill
 * from Anthropic's cost endpoint, and the two never added together.
 *
 * The endpoint is a stub on `fetch`; nothing leaves the machine.
 */

process.env["JARVIS_TIMEZONE"] = "Europe/Amsterdam";

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import type { ClaudeCost } from "@jarvis/shared";

import {
  billFrom,
  billRange,
  daysIn,
  fetchCostRows,
  forgetClaudeCost,
  keyName,
  localDay,
  onClaudeCost,
  readCostPage,
  readKeyPage,
  refreshClaudeCost,
  subscriptionFrom,
} from "../dist/claude-cost.js";
import type { Config } from "../dist/config.js";
import type { MemoryStore } from "../dist/memory/store.js";
import { claudeCostAnswer } from "../dist/meter-tools.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  forgetClaudeCost();
});

test("days are the deployment's own, not UTC's", () => {
  // 23:30 UTC on New Year's Eve is already the first in Amsterdam.
  assert.equal(localDay(new Date("2026-12-31T23:30:00Z")), "2027-01-01");
  assert.equal(daysIn("2026-12"), 31);
  assert.equal(daysIn("2027-02"), 28);
});

test("the subscription's month is summed per day and per purpose", () => {
  const now = new Date("2026-12-27T09:00:00Z");
  const own = subscriptionFrom(
    [
      { at: "2026-11-30T12:00:00Z", kind: "turn", costUsd: 9 }, // last month
      { at: "2026-12-01T08:00:00Z", kind: "turn", costUsd: 1.5 },
      { at: "2026-12-01T09:00:00Z", kind: "supervise", costUsd: 0.5 },
      { at: "2026-12-26T23:30:00Z", kind: "distil", costUsd: 0.25 }, // the 27th, locally
      { at: "2026-12-27T08:00:00Z", kind: "catch-up", costUsd: 0.75 },
      { at: "2026-12-27T08:30:00Z", kind: "something-new", costUsd: 0.1 },
    ],
    now,
  );
  assert.equal(own.month, "2026-12");
  assert.equal(own.days, 31);
  assert.equal(own.subscription.perDay[0], 2);
  assert.equal(own.subscription.perDay[26]?.toFixed(2), "1.10");
  assert.equal(own.subscription.today.toFixed(2), "1.10");
  assert.equal(own.subscription.total.toFixed(2), "3.10");
  assert.deepEqual(
    own.subscription.kinds.map((k) => [k.name, Number(k.dollars.toFixed(2))]),
    [["conversations", 2.25], ["runners", 0.5], ["nightly", 0.25], ["other", 0.1]],
  );
});

test("a page of the cost endpoint is read in dollars, per key and day", () => {
  const page = readCostPage(
    {
      data: [
        { starting_at: "2026-12-01T00:00:00Z", group: { api_key_id: "apikey_01aaa" }, cost: { currency: "USD", amount: "41280.000000" } },
        { starting_at: "2026-12-02T00:00:00Z", group: { api_key_id: null }, cost: { amount: "12.5" } },
        { starting_at: "2026-12-02T00:00:00Z", group: {}, cost: { amount: "not a number" } },
      ],
      has_more: true,
      next_page: "page_2",
      data_refreshed_at: "2026-12-26T18:00:00Z",
    },
    true,
  );
  assert.deepEqual(page.rows, [
    { day: "2026-12-01", keyId: "apikey_01aaa", dollars: 412.8 },
    { day: "2026-12-02", keyId: null, dollars: 0.125 },
  ]);
  assert.equal(page.next, "page_2");
  assert.equal(page.refreshedAt, "2026-12-26T18:00:00Z");
  assert.equal(readCostPage({ data: [], has_more: false }, true).next, null);
});

test("keys are named as the organisation named them", () => {
  const page = readKeyPage({
    data: [{ id: "apikey_01aaa", name: "app-1" }, { id: "apikey_01bbb", name: "  " }, { id: 3, name: "x" }],
    has_more: true,
    last_id: "apikey_01bbb",
  });
  assert.deepEqual(page.names, [["apikey_01aaa", "app-1"]]);
  assert.equal(page.after, "apikey_01bbb");
  const names = new Map(page.names);
  assert.equal(keyName("apikey_01aaa", names), "app-1");
  assert.equal(keyName("apikey_01zz9f", names), "key …zz9f");
  assert.equal(keyName(null, names), "Console");
});

test("the bill is per key, and days not in yet are unknown rather than free", () => {
  const bill = billFrom(
    [
      { day: "2026-12-01", keyId: "a", dollars: 2 },
      { day: "2026-12-03", keyId: "b", dollars: 5 },
      { day: "2026-12-03", keyId: "a", dollars: 1 },
    ],
    new Map([["a", "app-1"], ["b", "app-2"]]),
    "2026-12",
    "2026-12-04T05:00:00Z",
  );
  assert.equal(bill.total, 8);
  assert.deepEqual(bill.keys, [{ name: "app-2", dollars: 5 }, { name: "app-1", dollars: 3 }]);
  assert.deepEqual(bill.perDay.slice(0, 6), [2, 0, 6, 0, null, null]);
  assert.equal(bill.perDay.length, 31);
});

test("the month is asked from the 1st to the start of tomorrow, in UTC", () => {
  assert.deepEqual(billRange("2026-12", new Date("2026-12-27T09:00:00Z")), {
    from: "2026-12-01T00:00:00Z",
    to: "2026-12-28T00:00:00Z",
  });
  // Half past midnight on the 1st in Amsterdam is still the 31st in UTC.
  assert.deepEqual(billRange("2027-01", new Date("2026-12-31T23:30:00Z")), {
    from: "2027-01-01T00:00:00Z",
    to: "2027-01-02T00:00:00Z",
  });
});

test("the endpoint is asked per day with the beta header, and per month when that is refused", async () => {
  const asked: Array<{ url: string; headers: Record<string, string> }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.includes("time_bucket_width")) return new Response("{\"error\":\"nope\"}", { status: 400 });
    return Response.json({
      data: [{ starting_at: "2026-12-01T00:00:00Z", group: { api_key_id: "a" }, cost: { amount: "700" } }],
      has_more: false,
      data_refreshed_at: "2026-12-26T18:00:00Z",
    });
  }) as typeof fetch;

  const read = await fetchCostRows("test-admin-key", "2026-12", new Date("2026-12-27T09:00:00Z"));
  assert.deepEqual(read.rows, [{ day: null, keyId: "a", dollars: 7 }]);
  assert.equal(asked.length, 2);
  assert.match(asked[0]?.url ?? "", /group_by%5B%5D=api_key_id/);
  assert.match(asked[0]?.url ?? "", /time_bucket_width=1d/);
  assert.match(asked[0]?.url ?? "", /starting_at=2026-12-01T00%3A00%3A00Z/);
  assert.equal(asked[0]?.headers["anthropic-beta"], "analytics-usage-cost-2026-08-24");
  assert.equal(asked[0]?.headers["x-api-key"], "test-admin-key");
  assert.doesNotMatch(asked[1]?.url ?? "", /time_bucket_width/);
});

function fakeStore(rows: Array<{ at: string; kind: string; costUsd: number }>): MemoryStore {
  return { usageCostsSince: () => rows } as unknown as MemoryStore;
}

test("without an admin key there is no bill, only the subscription, and nothing is fetched", async () => {
  globalThis.fetch = (async () => {
    throw new Error("must not be asked");
  }) as typeof fetch;
  const heard: ClaudeCost[] = [];
  onClaudeCost((c) => heard.push(c));
  const config = { anthropicAdminKey: "" } as Config;
  const store = fakeStore([{ at: "2026-12-27T08:00:00Z", kind: "turn", costUsd: 1.25 }]);
  const cost = await refreshClaudeCost(config, store, new Date("2026-12-27T09:00:00Z"));
  assert.equal(cost.bill, null);
  assert.equal(cost.subscription.total, 1.25);
  await refreshClaudeCost(config, store, new Date("2026-12-27T09:05:00Z"));
  assert.equal(heard.length, 1, "the same figures are not sent again");
});

test("a bill that cannot be read says so and is not asked for again at once", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response("{}", { status: 401 });
  }) as typeof fetch;
  const config = { anthropicAdminKey: "wrong" } as Config;
  const cost = await refreshClaudeCost(config, fakeStore([]), new Date("2026-12-27T09:00:00Z"));
  assert.equal(cost.bill?.error, "Anthropic did not answer");
  const before = calls;
  await refreshClaudeCost(config, fakeStore([]), new Date("2026-12-27T09:05:00Z"));
  assert.equal(calls, before, "backed off");
});

test("asked out loud, the subscription is named and never added to the bill", () => {
  const said = claudeCostAnswer(
    {
      month: "2026-12",
      days: 31,
      bill: { total: 12.79, keys: [{ name: "app-1", dollars: 9.97 }, { name: "app-2", dollars: 2.82 }], perDay: [], through: null },
      subscription: { total: 66, today: 1.74, perDay: [], kinds: [] },
      at: "2026-12-27T09:00:00Z",
    },
    { status: "ok", binding: "week", session: { utilization: 34, resetsAt: null }, week: { utilization: 61, resetsAt: null }, at: "x" },
  );
  const text = said.content[0]?.text ?? "";
  assert.match(text, /The API keys cost \$12,79 in december: app-1 \$9,97, app-2 \$2,82\./);
  assert.match(text, /would have cost \$66,00 at API prices this month; that is covered by the subscription/);
  assert.match(text, /five-hour window is at 34% and the week at 61%/);
  assert.doesNotMatch(text, /78,79/);
});
