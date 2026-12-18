/**
 * Asking about the meters: "hoeveel stem heb ik nog?", "wat kost Claude?",
 * "hoeveel GitHub-minuten heb ik nog?".
 *
 * Both answer from the same figures the header shows, fetched fresh, so what
 * JARVIS says and what the screen says cannot disagree. Every figure goes back
 * as a fact as well as in the sentence: a number the model was asked to repeat
 * is a number it can get wrong.
 */

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";

import {
  answer,
  formatLocal,
  locale,
  type ActionsUsage,
  type ClaudeCost,
  type HudTile,
  type PackAnswer,
  type PlanUsage,
  type VoiceCredits,
} from "@jarvis/shared";

import { refreshClaudeCost } from "./claude-cost.js";
import type { Config } from "./config.js";
import { refreshActionsUsage } from "./github-actions.js";
import type { MemoryStore } from "./memory/store.js";
import { planUsage } from "./plan.js";
import { refreshVoiceCredits } from "./voice/index.js";

export const METERS_SERVER_NAME = "meters";
export const METERS_TOOLS = [`mcp__${METERS_SERVER_NAME}__*`];

function whole(value: number): string {
  return Math.round(value).toLocaleString(locale());
}

function dollars(value: number): string {
  return `$${value.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function day(iso: string): string {
  return formatLocal(new Date(iso), { day: "numeric", month: "long" });
}

/** What the voice tool says, from the figures the header shows. Pure. */
export function voiceCreditsAnswer(credits: VoiceCredits | null): PackAnswer {
  if (credits === null) {
    return answer("Nothing meters this voice: it runs here, or on a free model. There is no balance to run out.");
  }
  if (credits.left === null) {
    const last = credits.lastKnown;
    if (last === null) return answer("The voice's service did not answer, so what it has used is not known right now.");
    const when = formatLocal(new Date(last.at), { hour: "2-digit", minute: "2-digit" });
    const known =
      credits.unit === "dollars"
        ? `${dollars(last.left)} left`
        : last.limit !== null && last.limit > 0
          ? `${whole(last.limit - last.left)} of ${whole(last.limit)} credits used`
          : `${whole(last.left)} credits left`;
    return answer(`The voice's service did not answer. The last figure known was ${known}, at ${when}.`);
  }
  if (credits.unit === "dollars") {
    const left = dollars(credits.left);
    return answer(
      credits.level === "out"
        ? `The voice's balance is used up (${left}); answers are read by the browser voice until it is topped up.`
        : `The voice has ${left} left. This service has no monthly allowance, so there is no reset to reach.`,
      [{ label: "Voice", value: left, on: credits.level !== "out" }],
    );
  }

  const left = credits.left;
  const facts: HudTile[] = [];
  const parts: string[] = [];
  // What is used leads, as on the screen; what is left follows, because that
  // is what the question is usually about.
  if (credits.limit !== null && credits.limit > 0) {
    const used = Math.max(0, credits.limit - left);
    const percent = Math.min(100, Math.round((used / credits.limit) * 100));
    parts.push(`This period the voice has used ${whole(used)} of its ${whole(credits.limit)} credits (${percent}%); ${whole(left)} are left.`);
    facts.push({ label: "Voice used", value: `${percent}%`, on: credits.level === "ok" });
    facts.push({ label: "Credits used", value: whole(used) });
  } else {
    parts.push(`The voice has ${whole(left)} credits left.`);
    facts.push({ label: "Credits", value: whole(left) });
  }
  if (credits.level === "out") {
    parts.push(
      credits.resetsAt === null
        ? "That is too little for a sentence: answers are read by the browser voice."
        : `That is too little for a sentence: answers are read by the browser voice until the reset on ${day(credits.resetsAt)}.`,
    );
  } else if (credits.perDay !== null && credits.resetsAt !== null) {
    parts.push(`This period it has used about ${whole(credits.perDay)} a day.`);
    if (credits.runsOutAt !== null) {
      const short = Math.max(1, Math.round((Date.parse(credits.resetsAt) - Date.parse(credits.runsOutAt)) / 86_400_000));
      parts.push(`At that pace it runs out around ${day(credits.runsOutAt)}, ${short} days before the reset on ${day(credits.resetsAt)}.`);
    } else {
      parts.push(`At that pace it lasts until the reset on ${day(credits.resetsAt)}.`);
    }
  }
  if (credits.resetsAt !== null) facts.push({ label: "Resets", value: day(credits.resetsAt) });
  return answer(parts.join(" "), facts);
}

/** What the cost tool says. Pure. */
export function claudeCostAnswer(cost: ClaudeCost, plan: PlanUsage | null): PackAnswer {
  const parts: string[] = [];
  const facts: HudTile[] = [];
  const month = formatLocal(new Date(`${cost.month}-15T12:00:00Z`), { month: "long" });
  if (cost.bill === null) {
    parts.push("No admin key is configured, so the API keys' bill cannot be read.");
  } else if (cost.bill.error !== undefined && cost.bill.keys.length === 0) {
    parts.push("Anthropic did not answer, so the API keys' bill is not known right now.");
  } else {
    const keys = cost.bill.keys.map((line) => `${line.name} ${dollars(line.dollars)}`).join(", ");
    const through = cost.bill.through === null ? "" : ` up to ${formatLocal(new Date(cost.bill.through), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`;
    parts.push(
      `The API keys cost ${dollars(cost.bill.total)} in ${month}${through}` +
        (keys === "" ? "." : `: ${keys}.`) +
        " Anthropic's figures run a few hours behind.",
    );
    facts.push({ label: "API keys", value: dollars(cost.bill.total) });
  }
  parts.push(
    `Separately, your own calls would have cost ${dollars(cost.subscription.total)} at API prices this month; ` +
      "that is covered by the subscription and is not billed.",
  );
  facts.push({ label: "Subscription value", value: dollars(cost.subscription.total) });
  const week = plan?.week?.utilization;
  const session = plan?.session?.utilization;
  if (typeof week === "number" || typeof session === "number") {
    const windows = [
      typeof session === "number" ? `the five-hour window is at ${Math.round(session)}%` : null,
      typeof week === "number" ? `the week at ${Math.round(week)}%` : null,
    ].filter((part): part is string => part !== null);
    parts.push(`Of the plan, ${windows.join(" and ")}.`);
    if (typeof week === "number") facts.push({ label: "Week", value: `${Math.round(week)}%`, on: week < 80 });
  }
  return answer(parts.join(" "), facts);
}

function utcDay(iso: string): string {
  return formatLocal(new Date(iso), { day: "numeric", month: "long", timeZone: "UTC" });
}

/** What the Actions tool says. Pure. */
export function actionsAnswer(usage: ActionsUsage | null): PackAnswer {
  if (usage === null) {
    return answer("No GitHub billing token is configured, so what GitHub Actions has used is not known here.");
  }
  if (usage.used === null) {
    const last = usage.lastKnown;
    if (last === null || usage.included <= 0) return answer("GitHub did not answer, so what Actions has used this month is not known right now.");
    const when = formatLocal(new Date(last.at), { hour: "2-digit", minute: "2-digit" });
    const percent = Math.min(100, Math.round((last.used / usage.included) * 100));
    return answer(`GitHub did not answer. At ${when} Actions had used ${percent}% of this month's free time.`);
  }
  const facts: HudTile[] = [];
  const parts: string[] = [];
  const covered = Math.min(usage.used, usage.included);
  const percent = usage.included > 0 ? Math.min(100, Math.round((covered / usage.included) * 100)) : 100;
  const minutes = whole(usage.minutes ?? 0);
  // What is used leads, as on the screen.
  parts.push(
    `This month GitHub Actions has used ${percent}% of its free runner time in private repositories: ` +
      `${dollars(covered)} of ${dollars(usage.included)}, about ${minutes} minutes.`,
  );
  facts.push({ label: "Actions used", value: `${percent}%`, on: usage.level === "ok" });
  facts.push({ label: "Minutes", value: minutes });
  const billed = usage.billed ?? 0;
  if (usage.level === "out") {
    const since = usage.outSince === null ? "" : ` since ${utcDay(usage.outSince)}`;
    parts.push(
      billed > 0
        ? `The free part is used up${since}; what runs now is billed, ${dollars(billed)} so far this month.`
        : `The free part is used up${since}. Until the reset on ${utcDay(usage.resetsAt)}, runs in private repositories cost money, or do not run without a budget.`,
    );
    facts.push({ label: "Billed", value: dollars(billed), on: billed === 0 });
  } else if (usage.runsOutAt !== null) {
    const short = Math.max(1, Math.round((Date.parse(usage.resetsAt) - Date.parse(usage.runsOutAt)) / 86_400_000));
    parts.push(`At this month's pace it runs out around ${utcDay(usage.runsOutAt)}, ${short} days before the reset on ${utcDay(usage.resetsAt)}.`);
  } else {
    parts.push(`At this month's pace it lasts until the reset on ${utcDay(usage.resetsAt)}.`);
  }
  const top = usage.repos[0];
  if (top !== undefined && usage.used > 0) {
    parts.push(`Most of it went to ${top.name} (${dollars(top.dollars)}).`);
  }
  if ((usage.publicMinutes ?? 0) > 0) {
    parts.push(`Runs in public repositories are free and not counted (${whole(usage.publicMinutes ?? 0)} minutes).`);
  }
  facts.push({ label: "Resets", value: utcDay(usage.resetsAt) });
  return answer(parts.join(" "), facts);
}

export function createMetersServer(config: Config, store: MemoryStore) {
  const voiceCredits = tool(
    "voice_credits",
    "How much of your voice's credits is used this period and what is left, how fast they are going and " +
      "whether they last until the reset. Call it for 'hoeveel stem heb ik nog', 'hoeveel credits heb je nog', 'is je stem bijna op', " +
      "'hoeveel stem heb ik verbruikt', 'how much voice is left'. Answer in a sentence or two with the figures it gives.",
    {},
    async () => voiceCreditsAnswer(await refreshVoiceCredits(config)),
    { annotations: { readOnlyHint: true, openWorldHint: true } },
  );
  const claudeCost = tool(
    "claude_cost",
    "What Claude costs this month: the organisation's API keys per key (real money, a few hours behind) " +
      "and, separately, what your own calls would have cost at API prices, which the subscription covers. " +
      "Also how full the plan's windows are. Call it for 'wat kost Claude', 'wat kosten de API's', " +
      "'hoeveel heb ik deze maand aan Claude uitgegeven', 'what does Claude cost'. Never add the subscription " +
      "value to the bill: it is not paid per token.",
    {},
    async () => claudeCostAnswer(await refreshClaudeCost(config, store), planUsage()),
    { annotations: { readOnlyHint: true, openWorldHint: true } },
  );
  const githubActions = tool(
    "github_actions",
    "How much of this month's free GitHub Actions time is used, whether it lasts until the reset, and what the " +
      "runs cost per repository, including anything billed beyond the free part. Call it for " +
      "'hoeveel GitHub-minuten heb ik nog', 'zijn mijn Actions-minuten op', 'wat kost GitHub Actions', " +
      "'how many Actions minutes are left'. Answer in a sentence or two with the figures it gives.",
    {},
    async () => actionsAnswer(await refreshActionsUsage(config)),
    { annotations: { readOnlyHint: true, openWorldHint: true } },
  );
  return createSdkMcpServer({
    name: METERS_SERVER_NAME,
    version: "1.0.0",
    tools: [voiceCredits, claudeCost, githubActions],
  });
}
