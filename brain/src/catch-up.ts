/**
 * What JARVIS says once a call is over.
 *
 * Lines held back during a call were each written to be said on their own, at
 * the moment they happened. Read out one after the other ten seconds after
 * hanging up, they are a list -- a pull request, then a washing machine, then a
 * pull request again -- and a list is the one thing a voice should not read.
 * So they are handed to a small model once, with the persona, and come back as
 * one thing to say: an apology for barging in, then everything, as one piece of
 * conversation.
 *
 * The model is a nicety, not a dependency. When it is slow, refuses or answers
 * with something that cannot be spoken, the lines are said as they were,
 * behind a fixed apology, because what JARVIS held back is still owed.
 */

import { query } from "@anthropic-ai/claude-agent-sdk";
import type { SpeechLang } from "@jarvis/shared";

/** One line held back, and when it would have been said. */
export interface Held {
  text: string;
  /** Epoch milliseconds. */
  at: number;
}

/** How long the model gets before the plain version is said instead. */
export const CATCH_UP_TIMEOUT_MS = 20_000;

/** Longer than this is not something to say after a call; it is a briefing. */
const MAX_SPOKEN_CHARS = 2_000;

/**
 * The fallback apologies, whole sentences on purpose.
 *
 * "Sorry, but" followed by a held line would have to lower-case that line's
 * first letter, which turns a name into a typo. A sentence of its own needs no
 * surgery on what follows it.
 */
const OPENERS: Record<SpeechLang, readonly string[]> = {
  nl: [
    "Sorry dat ik je even stoor, maar ik heb nog iets voor je.",
    "Excuus dat ik je even onderbreek, maar dit bleef liggen tijdens je gesprek.",
    "Sorry dat ik je even lastigval, maar er is iets wat je moet weten.",
    "Ik wil je niet overvallen, maar ik heb iets voor je bewaard.",
  ],
  en: [
    "Sorry to interrupt, but I have something for you.",
    "Forgive the interruption, but this came up during your call.",
    "Sorry to bother you, but there is something you should know.",
    "Pardon the interruption, but I held this back during your call.",
  ],
};

/** The language's own example of the opening, so the model hears the register. */
const EXAMPLE: Record<SpeechLang, string> = {
  nl: '"Sorry dat ik je even moet storen, maar ..."',
  en: '"Sorry to interrupt, but ..."',
};

const NAMES: Record<SpeechLang, string> = { nl: "Dutch", en: "English" };

/** The held lines behind a fixed apology, for when the model is not there. */
export function plainCatchUp(held: readonly Held[], lang: SpeechLang, pick: () => number = Math.random): string {
  const lines = held.map((line) => line.text.trim()).filter((line) => line !== "");
  if (lines.length === 0) return "";
  const openers = OPENERS[lang];
  const opener = openers[Math.floor(pick() * openers.length) % openers.length] ?? openers[0] ?? "";
  return [opener, ...lines].join(" ").trim();
}

/** How long ago, as the model is shown it. Minutes are enough for a call. */
function ago(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

/** What the model is asked to do, after the persona. */
export function catchUpInstructions(owner: string, lang: SpeechLang): string {
  return [
    "## Right now",
    "",
    `${owner} has just finished a call. While it lasted you kept quiet and held back what you were going to say. ` +
      "Say it now, in one go, as one short spoken message.",
    "",
    `- Open with a brief apology for interrupting, in your own words and not the same every time -- for example ${EXAMPLE[lang]} -- and go straight on into what you wanted to say.`,
    "- Tell it as one flowing piece of conversation, the way you would say it to someone across the room: connected sentences, no list, no numbering, no \"first\" and \"second\", no markdown.",
    "- Keep every fact, figure, name and question. Leave nothing out and add nothing. Say a thing once, even if it was held twice.",
    "- Where something is old news by now, you may say it came up during the call.",
    `- Speak ${NAMES[lang]}, whatever language the held lines are in.`,
    "- Answer with the words to say and nothing else.",
  ].join("\n");
}

/** The held lines, oldest first, with how long each has waited. */
export function catchUpPrompt(held: readonly Held[], now: number): string {
  return [
    "What you held back during the call, oldest first:",
    "",
    ...held.map((line) => `- (${ago(line.at, now)}) ${line.text.trim()}`),
  ].join("\n");
}

/**
 * The model's answer as something a voice can say, or the empty string.
 *
 * Told not to, a model will still now and then hand back a list or a quoted
 * paragraph. Those are cheap to put right; an answer that is empty or the length
 * of a briefing is not, and is refused so the plain version is said instead.
 */
export function spokenFrom(answer: string): string {
  const said = answer
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter((line) => line !== "")
    .join(" ")
    .replace(/[*_`#]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“'](.*)["”']$/s, "$1")
    .trim();
  if (said === "" || said.length > MAX_SPOKEN_CHARS) return "";
  return said;
}

/** What `catchUp` needs besides the lines. */
export interface CatchUpOptions {
  /** The persona text, so the apology is in JARVIS' own voice. */
  persona: string;
  /** What to call the owner in the instructions. */
  owner: string;
  /** The model alias to ask. */
  model?: string;
  /** The clock, for the tests. */
  now?: () => number;
  /** Sees every message the model sends, for the usage record. */
  record?: (message: unknown) => void;
  /** Replaces the model call, for the tests. */
  ask?: (systemPrompt: string, prompt: string) => Promise<string>;
}

/** One model call without tools, and the text it answered. */
async function askModel(model: string, systemPrompt: string, prompt: string, record?: (message: unknown) => void): Promise<string> {
  let answer = "";
  for await (const message of query({
    prompt,
    options: { model, systemPrompt, tools: [], allowedTools: [], settingSources: [], maxTurns: 1 },
  })) {
    record?.(message);
    const value = message as { type?: string; message?: { content?: unknown } };
    if (value.type !== "assistant") continue;
    const content = value.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const b = block as { type?: string; text?: string };
      if (b.type === "text" && typeof b.text === "string") answer += b.text;
    }
  }
  return answer;
}

/**
 * The one thing to say for everything held back. Never throws.
 *
 * Empty only when nothing was held.
 */
export async function catchUp(held: readonly Held[], lang: SpeechLang, options: CatchUpOptions): Promise<string> {
  if (held.every((line) => line.text.trim() === "")) return "";
  const now = (options.now ?? Date.now)();
  const system = `${options.persona.trim()}\n\n${catchUpInstructions(options.owner, lang)}`;
  const prompt = catchUpPrompt(held, now);
  const ask =
    options.ask ?? ((systemPrompt: string, text: string) => askModel(options.model ?? "haiku", systemPrompt, text, options.record));

  let answer = "";
  try {
    answer = await Promise.race([
      ask(system, prompt),
      new Promise<string>((resolve) => setTimeout(() => resolve(""), CATCH_UP_TIMEOUT_MS).unref()),
    ]);
  } catch (error) {
    console.warn("catch-up: the model could not put the held lines together:", error);
  }
  return spokenFrom(answer) || plainCatchUp(held, lang);
}
