/**
 * What is left of the voice, and whether it lasts until the reset.
 *
 * The brain has always asked the voice's service for its balance before a
 * spoken turn, and only to decide whether to try. On 2026-12-18 a briefing
 * stopped mid-sentence because the balance ran out while it was being read, and
 * the first anybody saw of it was the silence. So the balance is now kept here,
 * worked out into a pace, handed to every open screen, and said out loud once
 * per period when the pace says it will not reach the reset.
 *
 * The pace needs no history: what was spent since the period began, divided by
 * the days since then. The period is the month before the reset, which is how
 * ElevenLabs bills. Early in a period that division says very little -- a busy
 * first morning looks like a month's allowance gone in a fortnight -- so no
 * warning is given until a few days have passed.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { formatter, type SpeechLang, type VoiceCredits } from "@jarvis/shared";

/** What a service says about its meter. `limit` and `resetsAt` are null where it has neither. */
export interface Balance {
  left: number;
  limit: number | null;
  resetsAt: Date | null;
}

/**
 * Below this many credits a spoken turn is not attempted.
 *
 * Zero was the old test, and it let a balance of ten through: the socket opened,
 * the HUD was told to expect a voice, and the refusal came only once the first
 * sentence was sent. Ten credits is not a sentence, and neither is anything
 * under a short one.
 */
export const VOICE_MIN_CREDITS = 120;

/** The same floor for a voice that counts dollars. */
export const VOICE_MIN_DOLLARS = 0.01;

/** Days into a period before the pace is trusted enough to warn about. */
export const PACE_TRUSTED_AFTER_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The moment the period began: one calendar month before the reset. */
export function periodStartOf(resetsAt: Date): Date {
  const start = new Date(resetsAt.getTime());
  start.setUTCMonth(start.getUTCMonth() - 1);
  return start;
}

/**
 * The balance worked out into what the screen and the warning need. Pure.
 *
 * `lastKnown` is carried through untouched, so a screen can still show the
 * figure from before the service went quiet, marked as such.
 */
export function creditsFrom(
  balance: Balance | null,
  unit: VoiceCredits["unit"],
  now: Date,
  lastKnown: VoiceCredits["lastKnown"] = null,
): VoiceCredits {
  const at = now.toISOString();
  if (balance === null) {
    return {
      unit,
      left: null,
      limit: null,
      resetsAt: null,
      periodStart: null,
      perDay: null,
      runsOutAt: null,
      level: "unknown",
      lastKnown,
      at,
    };
  }

  const floor = unit === "credits" ? VOICE_MIN_CREDITS : VOICE_MIN_DOLLARS;
  const left = Math.max(0, balance.left);
  const known = { left, limit: balance.limit, at };
  const base = {
    unit,
    left,
    limit: balance.limit,
    resetsAt: balance.resetsAt?.toISOString() ?? null,
    lastKnown: known,
    at,
  };
  if (balance.limit === null || balance.resetsAt === null) {
    return { ...base, periodStart: null, perDay: null, runsOutAt: null, level: left < floor ? "out" : "ok" };
  }

  const start = periodStartOf(balance.resetsAt);
  const elapsedDays = (now.getTime() - start.getTime()) / DAY_MS;
  const used = Math.max(0, balance.limit - left);
  // Under a day the division is noise; a day is the least it is worked out over.
  const perDay = used / Math.max(1, elapsedDays);

  let runsOutAt: Date | null = null;
  if (perDay > 0) {
    const runs = new Date(now.getTime() + (left / perDay) * DAY_MS);
    if (runs.getTime() < balance.resetsAt.getTime()) runsOutAt = runs;
  }

  const level: VoiceCredits["level"] =
    left < floor ? "out" : runsOutAt !== null && elapsedDays >= PACE_TRUSTED_AFTER_DAYS ? "low" : "ok";
  return {
    ...base,
    periodStart: start.toISOString(),
    perDay,
    runsOutAt: runsOutAt?.toISOString() ?? null,
    level,
  };
}

/** Days between two moments, rounded the way a person would say it. */
function daysBetween(from: string, to: string): number {
  return Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS));
}

function spokenDate(iso: string, lang: SpeechLang): string {
  return formatter({ day: "numeric", month: "long" }, lang === "en" ? "en-GB" : "nl-NL").format(new Date(iso));
}

/**
 * The line JARVIS says by itself, or null when there is nothing to say. Pure.
 *
 * Only two things are worth an unasked sentence: that the pace will not reach
 * the reset, and that the voice has run out. Each is said once per period;
 * `said` holds what was already said in this one.
 */
export function warningFor(
  credits: VoiceCredits,
  said: readonly string[],
  lang: SpeechLang,
): { key: "low" | "out"; text: string } | null {
  if (credits.level === "out" && !said.includes("out")) {
    const until = credits.resetsAt === null ? null : spokenDate(credits.resetsAt, lang);
    if (lang === "en") {
      return {
        key: "out",
        text: until === null
          ? "My voice credits have run out. Until they are topped up you will hear the browser voice."
          : `My voice credits have run out. Until ${until} you will hear the browser voice.`,
      };
    }
    return {
      key: "out",
      text: until === null
        ? "Mijn stemcredits zijn op. Tot ze aangevuld zijn hoor je de browserstem."
        : `Mijn stemcredits zijn op. Tot ${until} hoor je de browserstem.`,
    };
  }
  if (credits.level === "low" && !said.includes("low") && !said.includes("out")) {
    if (credits.runsOutAt === null || credits.resetsAt === null) return null;
    const when = spokenDate(credits.runsOutAt, lang);
    const short = daysBetween(credits.runsOutAt, credits.resetsAt);
    if (lang === "en") {
      return {
        key: "low",
        text: `For your information: at this pace my voice runs out around ${when}, ${short} days before the reset.`,
      };
    }
    return {
      key: "low",
      text: `Ter info: in dit tempo is mijn stem rond ${when} op, ${short} dagen voor de reset.`,
    };
  }
  return null;
}

/** Whether a sentence nobody asked for may be said now: not in the night. */
export function wakingHours(now: Date): boolean {
  const hour = Number(formatter({ hour: "numeric", hourCycle: "h23" }, "en-GB").format(now));
  return hour >= 8 && hour < 22;
}

// ---------------------------------------------------------------------------
// What is known now, and who is listening.

type Listener = (credits: VoiceCredits) => void;

let current: VoiceCredits | null = null;
const listeners = new Set<Listener>();

/** Where the warnings already said are kept across restarts. Empty until configured. */
let saidPath = "";

/** File name under the configured data directory. */
export const VOICE_WARNED_FILE = "voice-warned.json";

/** Point the warning memory at a data directory. Called once at process start. */
export function configureVoiceCreditsStore(dataDir: string): void {
  saidPath = join(dataDir, VOICE_WARNED_FILE);
}

/** The latest word on the voice's balance, or null before it was first asked. */
export function voiceCreditsNow(): VoiceCredits | null {
  return current;
}

/** Hears every change. Returns the way to stop hearing. */
export function onVoiceCredits(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Keeps a new reading and tells every screen, when it says something new.
 *
 * A reading equal to the last in everything a screen shows is not sent again:
 * the balance is asked before every spoken turn, and a screen redrawn every
 * turn for nothing is a screen that flickers.
 */
export function publishVoiceCredits(next: VoiceCredits): void {
  const before = current;
  current = next;
  const same =
    before !== null &&
    before.left === current.left &&
    before.level === current.level &&
    before.resetsAt === current.resetsAt &&
    before.runsOutAt?.slice(0, 10) === current.runsOutAt?.slice(0, 10);
  if (same) return;
  for (const listener of listeners) listener(current);
}

/** What was already said in the period that resets at `resetsAt`. */
export function readSaid(resetsAt: string | null): string[] {
  if (saidPath === "") return [];
  try {
    const parsed = JSON.parse(readFileSync(saidPath, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return [];
    const record = parsed as Record<string, unknown>;
    if (record["period"] !== (resetsAt ?? "none")) return [];
    const keys = record["said"];
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** Remembers that a warning was said in this period. */
export function noteSaid(resetsAt: string | null, key: string): void {
  if (saidPath === "") return;
  const said = readSaid(resetsAt);
  if (!said.includes(key)) said.push(key);
  try {
    mkdirSync(join(saidPath, ".."), { recursive: true });
    writeFileSync(saidPath, `${JSON.stringify({ period: resetsAt ?? "none", said })}\n`, "utf8");
  } catch (error) {
    console.error("voice: could not remember the warning:", error);
  }
}

/** Back to knowing nothing. For the tests, which share this module. */
export function forgetVoiceCredits(): void {
  current = null;
  saidPath = "";
  listeners.clear();
}
