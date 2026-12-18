/**
 * GitHub Actions: the usage report read, the free part worked out with the
 * public repositories kept apart, and the warning said once.
 *
 * GitHub is a stub on `fetch`; nothing leaves the machine. The repositories
 * are made up.
 */

process.env["JARVIS_TIMEZONE"] = "Europe/Amsterdam";

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import type { ActionsUsage } from "@jarvis/shared";

import type { Config } from "../dist/config.js";
import {
  actionsFrom,
  actionsMonth,
  actionsUnknown,
  actionsWarningFor,
  configureActionsStore,
  forgetActionsUsage,
  onActionsUsage,
  readActionsSaid,
  readPublicRepos,
  readUsageItems,
  refreshActionsUsage,
  runnerOf,
  type UsageItem,
} from "../dist/github-actions.js";
import { actionsAnswer } from "../dist/meter-tools.js";
import { warnActionsIfDue } from "../dist/meters.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  forgetActionsUsage();
});

const PUBLIC = new Set(["owner/open-thing", "open-thing"]);

/** A day's runner time in one repository, priced as GitHub does. */
function run(day: string, repo: string | null, dollars: number, sku = "actions_linux", price = 0.006): UsageItem {
  return {
    day,
    product: "actions",
    sku,
    quantity: dollars / price,
    unitType: "Minutes",
    grossAmount: dollars,
    discountAmount: dollars,
    netAmount: 0,
    repositoryName: repo,
  };
}

/** `total` dollars of private runs spread over the first `days` days of December. */
function december(total: number, days: number): UsageItem[] {
  const items: UsageItem[] = [];
  for (let d = 1; d <= days; d++) {
    const day = `2026-12-${String(d).padStart(2, "0")}`;
    items.push(run(day, "owner/app-1", (total * 0.6) / days));
    items.push(run(day, "owner/app-2", (total * 0.4) / days, "actions_windows", 0.01));
  }
  return items;
}

test("the month is GitHub's: the calendar month in UTC", () => {
  // Just after midnight on the 1st in Amsterdam it is still November in UTC.
  const m = actionsMonth(new Date("2026-11-30T23:30:00Z"));
  assert.equal(m.month, "2026-11");
  assert.equal(m.resetsAt.toISOString(), "2026-12-01T00:00:00.000Z");
});

test("the report's lines are read, and a line that cannot be is left out", () => {
  const items = readUsageItems({
    usageItems: [
      { date: "2026-12-03T00:00:00Z", product: "actions", sku: "actions_linux", quantity: 120, unitType: "Minutes", pricePerUnit: 0.006, grossAmount: 0.72, discountAmount: 0.72, netAmount: 0, repositoryName: "owner/app-1" },
      { date: "2026-12-03", product: "actions", sku: "actions_linux", quantity: "10", unitType: "Minutes", grossAmount: "0.06", discountAmount: 0, netAmount: "0.06" },
      { date: "not a day", grossAmount: 1 },
      { date: "2026-12-04T00:00:00Z", grossAmount: "lots" },
      null,
    ],
  });
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    day: "2026-12-03",
    product: "actions",
    sku: "actions_linux",
    quantity: 120,
    unitType: "Minutes",
    grossAmount: 0.72,
    discountAmount: 0.72,
    netAmount: 0,
    repositoryName: "owner/app-1",
  });
  assert.equal(items[1]?.netAmount, 0.06);
  assert.equal(items[1]?.repositoryName, null);
  assert.deepEqual(readUsageItems(null), []);
});

test("only public repositories are taken from the list, by name and by owner/name", () => {
  const names = readPublicRepos([
    { name: "Open-Thing", full_name: "owner/Open-Thing", private: false },
    { name: "app-1", full_name: "owner/app-1", private: true },
    { name: "odd" },
  ]);
  assert.deepEqual(names, ["open-thing", "owner/open-thing"]);
  assert.deepEqual(readPublicRepos({ message: "Not Found" }), []);
});

test("a SKU names its runner", () => {
  assert.equal(runnerOf("actions_linux"), "linux");
  assert.equal(runnerOf("actions_windows_4_core"), "windows");
  assert.equal(runnerOf("actions_macos"), "macos");
  assert.equal(runnerOf("actions_self_hosted"), "other");
});

test("public runs, storage, other products and other months do not eat the free part", () => {
  const items = [
    ...december(3, 10),
    run("2026-12-05", "owner/open-thing", 9),
    run("2026-12-05", "open-thing", 1),
    { ...run("2026-12-05", "owner/app-1", 0.5), unitType: "GigabyteHours", sku: "actions_storage" },
    { ...run("2026-12-05", "owner/app-1", 0.5), product: "copilot" },
    run("2026-11-30", "owner/app-1", 3),
  ];
  const usage = actionsFrom(items, PUBLIC, 12, new Date("2026-12-10T12:00:00Z"));
  assert.equal(usage.month, "2026-12");
  assert.ok(Math.abs((usage.used ?? 0) - 3) < 1e-9, `used ${usage.used}`);
  assert.ok(Math.abs((usage.publicMinutes ?? 0) - 10 / 0.006) < 1e-6);
  assert.equal(usage.billed, 0);
  assert.equal(usage.level, "ok");
  assert.deepEqual(
    usage.repos.map((r) => [r.name, r.runner]),
    [["app-1", "linux"], ["app-2", "windows"]],
    "largest first, without the owner, with the runner most of it went to",
  );
});

test("a pace that lasts until the reset is ok; one that does not is low, and says when", () => {
  const calm = actionsFrom(december(4, 17), PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  assert.equal(calm.level, "ok");
  assert.equal(calm.runsOutAt, null);

  // $9.30 in 17.3 days is 54 cents a day: the last $2.70 is gone in five days.
  const fast = actionsFrom(december(9.3, 17), PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  assert.equal(fast.level, "low");
  assert.equal(fast.runsOutAt?.slice(0, 10), "2026-12-23");
  assert.ok(fast.perDay !== null && Math.abs(fast.perDay - 9.3 / ((Date.parse("2026-12-18T08:00:00Z") - Date.parse("2026-12-01T00:00:00Z")) / 86_400_000)) < 1e-9);
});

test("the first days of the month are not judged on their pace", () => {
  const early = actionsFrom(december(2, 2), PUBLIC, 12, new Date("2026-12-02T12:00:00Z"));
  assert.notEqual(early.runsOutAt, null, "the arithmetic still says it runs out");
  assert.equal(early.level, "ok", "but two days say nothing about a month");
});

test("the free part used up is out, with the day it ran out and what is billed since", () => {
  const items = [...december(12, 14), { ...run("2026-12-15", "owner/app-1", 3.46), discountAmount: 0, netAmount: 3.46 }];
  const usage = actionsFrom(items, PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  assert.equal(usage.level, "out");
  assert.equal(usage.outSince, "2026-12-14T00:00:00.000Z");
  assert.ok(Math.abs((usage.billed ?? 0) - 3.46) < 1e-9);
  assert.equal(usage.runsOutAt, null);

  // Something billed is out, even before the gross reaches the allowance as configured.
  const billed = actionsFrom([{ ...run("2026-12-02", "owner/app-1", 1), netAmount: 1 }], PUBLIC, 12, new Date("2026-12-05T08:00:00Z"));
  assert.equal(billed.level, "out");
});

test("a silent GitHub is unknown and keeps the last figure, but not last month's", () => {
  const now = new Date("2026-12-18T08:00:00Z");
  const kept = actionsUnknown(12, now, { used: 7.44, at: "2026-12-18T07:00:00.000Z" });
  assert.equal(kept.level, "unknown");
  assert.equal(kept.used, null);
  assert.equal(kept.lastKnown?.used, 7.44);
  assert.equal(actionsUnknown(12, now, { used: 11, at: "2026-11-30T23:00:00.000Z" }).lastKnown, null);
});

test("the warning is said once for low and once for out, never low after out", () => {
  const low = actionsFrom(december(9.3, 17), PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  const said = actionsWarningFor(low, [], "nl");
  assert.equal(said?.key, "low");
  assert.equal(said?.text, "Ter info: in dit tempo zijn je gratis GitHub Actions-minuten rond 23 december op, 9 dagen voor de reset.");
  assert.equal(actionsWarningFor(low, ["low"], "nl"), null);
  assert.equal(actionsWarningFor(low, ["out"], "nl"), null);

  const billed = actionsFrom([...december(12, 14), { ...run("2026-12-15", "owner/app-1", 3.46), netAmount: 3.46 }], PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  assert.equal(actionsWarningFor(billed, ["low"], "en")?.text, "Your free GitHub Actions minutes are used up. What runs now is billed: $3.46 so far.");
  const stopped = actionsFrom(december(12, 15), PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  assert.match(actionsWarningFor(stopped, [], "nl")?.text ?? "", /Tot 1 januari kosten runs in je privé-repo's geld, of draaien ze niet als er geen budget is\.$/);
  assert.equal(actionsWarningFor(stopped, ["out"], "nl"), null);
  assert.equal(actionsWarningFor(actionsFrom(december(4, 17), PUBLIC, 12, new Date("2026-12-18T08:00:00Z")), [], "nl"), null);
});

test("nothing is said at night, nothing is remembered that nobody heard, and nothing twice a month", () => {
  const dir = mkdtempSync(join(tmpdir(), "actions-warned-"));
  try {
    configureActionsStore(dir);
    const low = actionsFrom(december(9.3, 17), PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
    const lines: string[] = [];
    assert.equal(warnActionsIfDue(low, new Date("2026-12-18T02:00:00Z"), "nl", (t) => (lines.push(t), true)), false);
    assert.equal(warnActionsIfDue(low, new Date("2026-12-18T10:00:00Z"), "nl", () => false), false);
    assert.deepEqual(readActionsSaid("2026-12"), []);
    assert.equal(warnActionsIfDue(low, new Date("2026-12-18T10:00:00Z"), "nl", (t) => (lines.push(t), true)), true);
    assert.equal(warnActionsIfDue(low, new Date("2026-12-18T11:00:00Z"), "nl", (t) => (lines.push(t), true)), false);
    assert.equal(lines.length, 1);
    assert.deepEqual(readActionsSaid("2026-12"), ["low"]);
    assert.deepEqual(readActionsSaid("2027-01"), [], "a new month starts with nothing said");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A GitHub that answers the three questions the meter asks. */
function github(report: unknown, calls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/user")) return Response.json({ login: "owner" });
    if (url.includes("/users/owner/repos")) {
      return Response.json([
        { name: "open-thing", full_name: "owner/open-thing", private: false },
        { name: "app-1", full_name: "owner/app-1", private: true },
      ]);
    }
    if (url.includes("/users/owner/settings/billing/usage?year=2026&month=12")) return Response.json(report);
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
}

const CONFIG = { githubBillingToken: "token", githubActionsIncludedUsd: 12 } as Config;

test("without a token there is no meter and nothing is asked", async () => {
  globalThis.fetch = (async () => {
    throw new Error("must not be asked");
  }) as typeof fetch;
  assert.equal(await refreshActionsUsage({ githubBillingToken: "", githubActionsIncludedUsd: 12 } as Config), null);
});

test("read from GitHub, told to every screen once, and grey with the last figure when GitHub goes quiet", async () => {
  const calls: string[] = [];
  const report = {
    usageItems: [
      { date: "2026-12-03T00:00:00Z", product: "actions", sku: "actions_linux", quantity: 600, unitType: "Minutes", grossAmount: 3.6, discountAmount: 3.6, netAmount: 0, repositoryName: "owner/app-1" },
      { date: "2026-12-03T00:00:00Z", product: "actions", sku: "actions_linux", quantity: 900, unitType: "Minutes", grossAmount: 5.4, discountAmount: 5.4, netAmount: 0, repositoryName: "owner/open-thing" },
    ],
  };
  globalThis.fetch = github(report, calls);
  const heard: ActionsUsage[] = [];
  onActionsUsage((u) => heard.push(u));

  const first = await refreshActionsUsage(CONFIG, new Date("2026-12-18T08:00:00Z"));
  assert.equal(first?.used, 3.6, "the public repository's run is not counted");
  assert.equal(first?.publicMinutes, 900);
  assert.equal(calls.length, 3);
  await refreshActionsUsage(CONFIG, new Date("2026-12-18T09:00:00Z"));
  assert.equal(calls.length, 4, "who the token is and which repositories are public are not asked every hour");
  assert.equal(heard.length, 1, "the same figures are not sent again");

  globalThis.fetch = (async () => new Response("{}", { status: 502 })) as typeof fetch;
  const quiet = await refreshActionsUsage(CONFIG, new Date("2026-12-18T10:00:00Z"));
  assert.equal(quiet?.level, "unknown");
  assert.equal(quiet?.lastKnown?.used, 3.6);
  assert.equal(heard.length, 2);
});

test("asked out loud, what is used leads and the figures go back as facts", () => {
  const fast = actionsFrom(december(9.3, 17), PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  const said = actionsAnswer(fast);
  const text = said.content[0]?.text ?? "";
  assert.match(text, /^This month GitHub Actions has used 77% of its free runner time in private repositories: \$9,30 of \$12,00/);
  assert.match(text, /runs out around 23 december, 9 days before the reset on 1 januari/);
  assert.match(text, /Most of it went to app-1 \(\$5,58\)/);
  assert.deepEqual(said.structuredContent?.facts.map((f) => f.label), ["Actions used", "Minutes", "Resets"]);

  const billed = actionsFrom([...december(12, 14), { ...run("2026-12-15", "owner/app-1", 3.46), netAmount: 3.46 }], PUBLIC, 12, new Date("2026-12-18T08:00:00Z"));
  assert.match(actionsAnswer(billed).content[0]?.text ?? "", /used 100%.*used up since 14 december; what runs now is billed, \$3,46 so far/);

  assert.match(actionsAnswer(null).content[0]?.text ?? "", /No GitHub billing token/);
  const quiet = actionsUnknown(12, new Date("2026-12-18T08:00:00Z"), { used: 7.44, at: "2026-12-18T07:00:00.000Z" });
  assert.match(actionsAnswer(quiet).content[0]?.text ?? "", /GitHub did not answer\. At 08:00 Actions had used 62%/);
});
