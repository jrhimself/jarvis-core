/**
 * The meters in the header: the voice's balance, what Claude cost, and how much
 * of the month's free GitHub Actions time is used.
 *
 * Each is worked out on a slow clock while a screen is open, and once when a
 * screen opens and nothing is known yet. The voice and Claude are read again
 * shortly after every turn, because a turn is what spends them; Actions is not,
 * because nothing a turn does runs there. The clock is also where a warning is
 * said: never in the middle of a turn, only at waking hours, through the call
 * hold, and once per period for each of the two things worth saying.
 */

import type { ActionsUsage, SpeechLang, VoiceCredits } from "@jarvis/shared";

import { refreshClaudeCost, claudeCostNow } from "./claude-cost.js";
import type { Config } from "./config.js";
import { actionsUsageNow, actionsWarningFor, noteActionsSaid, readActionsSaid, refreshActionsUsage } from "./github-actions.js";
import type { MemoryStore } from "./memory/store.js";
import { noteSaid, readSaid, voiceCreditsNow, wakingHours, warningFor } from "./voice/balance.js";
import { refreshVoiceCredits } from "./voice/index.js";

/** Between two readings of the voice's balance while a screen is open. */
export const VOICE_INTERVAL_MS = 15 * 60 * 1000;
/** Between two sums of the month's cost. The bill itself is fetched less often. */
export const COST_INTERVAL_MS = 5 * 60 * 1000;
/** Between two readings of GitHub's usage report, which runs hours behind anyway. */
export const ACTIONS_INTERVAL_MS = 60 * 60 * 1000;
/** How long after a turn the meters are read again: the spend has settled by then. */
export const AFTER_TURN_MS = 20 * 1000;

/**
 * Says the voice's warning when one is due. Returns whether it was said.
 *
 * A line nobody heard is not remembered as said: `speak` answers false when no
 * screen is open, and the next tick tries again.
 */
export function warnIfDue(
  credits: VoiceCredits,
  now: Date,
  lang: SpeechLang,
  speak: (text: string) => boolean,
): boolean {
  if (!wakingHours(now)) return false;
  const warning = warningFor(credits, readSaid(credits.resetsAt), lang);
  if (warning === null) return false;
  if (!speak(warning.text)) return false;
  noteSaid(credits.resetsAt, warning.key);
  return true;
}

/** The same for GitHub Actions: once a month when it will not last, once when it is gone. */
export function warnActionsIfDue(
  usage: ActionsUsage,
  now: Date,
  lang: SpeechLang,
  speak: (text: string) => boolean,
): boolean {
  if (!wakingHours(now)) return false;
  const warning = actionsWarningFor(usage, readActionsSaid(usage.month), lang);
  if (warning === null) return false;
  if (!speak(warning.text)) return false;
  noteActionsSaid(usage.month, warning.key);
  return true;
}

export interface MeterDeps {
  config: Config;
  store: MemoryStore;
  /** Whether any screen is open: nothing is asked of anybody for an empty room. */
  watched: () => boolean;
  speak: (text: string) => boolean;
  language: () => SpeechLang;
}

export class Meters {
  readonly #deps: MeterDeps;
  #soon: ReturnType<typeof setTimeout> | null = null;
  #timers: Array<ReturnType<typeof setInterval>> = [];

  constructor(deps: MeterDeps) {
    this.#deps = deps;
  }

  /** Reads the voice's balance, and says the warning if one is due. */
  async voice(): Promise<void> {
    const { config, speak, language } = this.#deps;
    try {
      const credits = await refreshVoiceCredits(config);
      if (credits !== null) warnIfDue(credits, new Date(), language(), speak);
    } catch (error) {
      console.error("meters: voice balance failed:", error);
    }
  }

  /** Sums the month's cost again. */
  async cost(): Promise<void> {
    try {
      await refreshClaudeCost(this.#deps.config, this.#deps.store);
    } catch (error) {
      console.error("meters: claude cost failed:", error);
    }
  }

  /** Reads GitHub's usage report, and says the warning if one is due. */
  async actions(): Promise<void> {
    const { config, speak, language } = this.#deps;
    try {
      const usage = await refreshActionsUsage(config);
      if (usage !== null) warnActionsIfDue(usage, new Date(), language(), speak);
    } catch (error) {
      console.error("meters: actions usage failed:", error);
    }
  }

  /** Starts the clocks. Returns the way to stop them. */
  start(): () => void {
    const voice = setInterval(() => {
      if (this.#deps.watched()) void this.voice();
    }, VOICE_INTERVAL_MS);
    const cost = setInterval(() => {
      if (this.#deps.watched()) void this.cost();
    }, COST_INTERVAL_MS);
    const actions = setInterval(() => {
      if (this.#deps.watched()) void this.actions();
    }, ACTIONS_INTERVAL_MS);
    voice.unref();
    cost.unref();
    actions.unref();
    this.#timers = [voice, cost, actions];
    return () => {
      for (const timer of this.#timers) clearInterval(timer);
      this.#timers = [];
      if (this.#soon !== null) clearTimeout(this.#soon);
    };
  }

  /** A screen opened: read whatever is not known yet. */
  opened(): void {
    if (voiceCreditsNow() === null) void this.voice();
    if (claudeCostNow() === null) void this.cost();
    if (actionsUsageNow() === null && this.#deps.config.githubBillingToken !== "") void this.actions();
  }

  /** A turn ended: read the voice and Claude again once it has settled, however many turns end meanwhile. */
  afterTurn(): void {
    if (this.#soon !== null) return;
    this.#soon = setTimeout(() => {
      this.#soon = null;
      void this.voice();
      void this.cost();
    }, AFTER_TURN_MS);
    this.#soon.unref();
  }
}

let shared: Meters | null = null;

/** The process's one set of meters, made when the service starts. */
export function setMeters(meters: Meters | null): void {
  shared = meters;
}

/** The meters, or null in a process that never started them (the CLIs, the tests). */
export function meters(): Meters | null {
  return shared;
}
