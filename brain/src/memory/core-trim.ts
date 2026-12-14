/**
 * Keeping the core small without asking anyone.
 *
 * Core facts ride along in every prompt, so the core has a ceiling. It used to
 * be enforced by asking: past the ceiling, `remember` told the assistant to ask
 * the owner which fact could stop being core, and it did — every time, about a
 * curation choice the owner had no reason to want to make. The weekly
 * consolidation was meant to keep it in check as well, and when that pass could
 * not reach the model the question was all that was left.
 *
 * The choice is made here instead, by a model, because it is a judgement about
 * meaning that no timestamp or counter can make: hit counts in particular say
 * nothing about a core fact, which never needs looking up because it is always
 * already there. And it is safe to make without anyone: demotion removes
 * nothing. A demoted fact stays in memory, is still found by `recall`, and is
 * still offered ahead of a question that reaches for it. All it loses is its
 * seat in every prompt.
 */

import { query } from "@anthropic-ai/claude-agent-sdk";

import { loadConfig, ownerName } from "../config.js";
import type { Fact, MemoryStore } from "./store.js";
import { recordUsage } from "./usage.js";

/** Past this many core facts, the core is trimmed. */
export const CORE_SOFT_MAX = 30;

/**
 * What a trim brings the core back to. Below the ceiling on purpose: trimmed to
 * exactly the ceiling, the next fact promoted would start another pass.
 */
export const CORE_TARGET = 24;

/**
 * How many characters of core facts still read as a system prompt rather than a
 * filing cabinet. Past it the core is trimmed too, however few facts it holds.
 */
export const CORE_BUDGET = 6000;

/** The core block's size in characters, counted the way `coreBlock` writes it. */
export function coreSize(facts: readonly Fact[]): number {
  return facts.reduce((sum, f) => sum + `- ${f.subject}: ${f.body}`.length + 1, 0);
}

/**
 * How many facts have to leave the core to bring it back within bounds; 0 when
 * it already is.
 *
 * By count it is down to the target. By size it is an estimate from the average
 * fact, aiming a fifth below the budget for the same reason the target sits
 * below the ceiling.
 */
export function coreExcess(facts: readonly Fact[]): number {
  if (facts.length === 0) return 0;
  const size = coreSize(facts);
  if (facts.length <= CORE_SOFT_MAX && size <= CORE_BUDGET) return 0;

  const byCount = facts.length - CORE_TARGET;
  const bySize = size > CORE_BUDGET ? Math.ceil((size - CORE_BUDGET * 0.8) / (size / facts.length)) : 0;
  return Math.min(facts.length, Math.max(byCount, bySize, 1));
}

/** Asks a model one question and returns its text. Swapped out in tests. */
export type Ask = (system: string, prompt: string) => Promise<string>;

export interface TrimResult {
  /** The facts that left the core, in the order they were chosen. */
  demoted: Fact[];
  /** How many had to go; more than `demoted` means the model chose too few. */
  needed: number;
}

const instructions = (owner: string, target: number) => `Je bent JARVIS' geheugenbeheerder. De kern van zijn
geheugen -- de feiten die in elke prompt meegaan -- is groter geworden dan een prompt hoort te dragen. Jij
kiest welke feiten uit de kern gaan. Je vraagt het niemand: ${owner} hoort dit niet te hoeven beslissen.

Uit de kern halen verwijdert niets. Het feit blijft in het geheugen, wordt gevonden zodra een vraag erover
gaat en wordt dan ook vanzelf aangereikt. Het staat alleen niet meer in elke prompt. De kern hoort
hoogstens ${target} feiten te tellen.

Houd in de kern:
- wie er in huis wonen, hoe ze heten en hoe ze bij elkaar horen
- vaste voorkeuren over hoe JARVIS praat, antwoordt en handelt
- wat vrijwel elk gesprek raakt, welk onderwerp het ook heeft

Haal uit de kern, het eerst:
- een feit dat grotendeels zegt wat een ander kernfeit al zegt (houd het vollediger)
- details over een apparaat, een project, een plek of een gebeurtenis
- technische gegevens, adressen van systemen, lopende kwesties
- alles wat pas telt als het onderwerp zelf ter sprake komt

Hoe vaak een kernfeit is opgezocht zegt niets: het staat al in de prompt en hoeft dus nooit opgezocht te
worden.

Antwoord met JSON en niets anders: een array van objecten {"id":<nummer>,"reason":"<kort waarom>"}, het
minst nodige eerst. Noem precies zoveel feiten als gevraagd, en alleen id's uit de lijst.`;

/** The model's choice: ids in the order given, anything unreadable left out. */
export function parseChoice(text: string): number[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(parsed)) return [];
    const ids: number[] = [];
    for (const item of parsed) {
      const id = typeof item === "number" ? item : (item as Record<string, unknown> | null)?.["id"];
      if (typeof id === "number" && Number.isInteger(id)) ids.push(id);
    }
    return ids;
  } catch {
    return [];
  }
}

function describe(fact: Fact): string {
  const who = fact.source === "jarvis" ? "eigen conclusie" : "verteld";
  return `#${fact.id} [${fact.kind}] ${fact.subject}: ${fact.body} (sinds ${fact.createdAt.slice(0, 10)}, ${who})`;
}

/**
 * The judgement runs on the strongest model there is: it happens a handful of
 * times a year, nobody is waiting for it, and a wrong call costs a prompt the
 * fact it needed.
 */
function askModel(store: MemoryStore): Ask {
  return async (system, prompt) => {
    let answer = "";
    for await (const message of query({
      prompt,
      options: {
        model: "opus",
        systemPrompt: system,
        tools: [],
        allowedTools: [],
        settingSources: [],
        maxTurns: 1,
      },
    })) {
      recordUsage(store, message, "core");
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
  };
}

let running: Promise<TrimResult> | null = null;

/**
 * Brings the core back within bounds, if it is out of them.
 *
 * Only ever demotes, only facts that are core right now, and never more than
 * were needed: a model that names too many has the surplus ignored, one that
 * names ids outside the core has those ignored. A pass already under way is
 * joined rather than started twice. A failure is thrown, so whoever is waiting
 * for it can say so; the core is left as it was, and the next fact promoted, the
 * next start or the next weekly pass tries again.
 */
export function trimCore(store: MemoryStore, ask?: Ask): Promise<TrimResult> {
  if (running !== null) return running;
  running = (async () => {
    const core = store.core();
    const needed = coreExcess(core);
    if (needed === 0) return { demoted: [], needed: 0 };

    const prompt = [
      `De kern telt nu ${core.length} feiten (${coreSize(core)} tekens). Haal er ${needed} uit.`,
      "",
      ...core.map(describe),
    ].join("\n");
    const answer = await (ask ?? askModel(store))(instructions(ownerName(loadConfig()), CORE_TARGET), prompt);

    const byId = new Map(core.map((fact) => [fact.id, fact]));
    const chosen = [...new Set(parseChoice(answer))].filter((id) => byId.has(id)).slice(0, needed);
    const demoted: Fact[] = [];
    for (const id of chosen) {
      if (store.setCore(id, false) === null) continue;
      const fact = byId.get(id)!;
      demoted.push(fact);
      console.log(`memory: core trim demoted #${id} (${fact.subject})`);
    }
    console.log(
      `memory: core trimmed from ${core.length} to ${core.length - demoted.length} facts` +
        (demoted.length < needed ? `, ${needed - demoted.length} short of what was needed` : ""),
    );
    return { demoted, needed };
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Starts a trim when the core is out of bounds, and does not wait for it.
 *
 * For the places that just made the core bigger -- a `remember`, a
 * distillation, the start of the service -- none of which should be held up by
 * a model call, and none of which has anyone to tell when it fails.
 */
export function keepCoreSmall(store: MemoryStore): void {
  if (coreExcess(store.core()) === 0) return;
  void trimCore(store).catch((error: unknown) => {
    console.error("memory: core trim failed, the core stays as it is until the next try:", error);
  });
}
