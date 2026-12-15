/**
 * Packs that keep running beside the brain.
 *
 * Everything else a pack does happens inside a conversation: a session is
 * opened, its packs are created, and they are thrown away with it. That cannot
 * notice a laptop session that starts waiting for an answer while nobody is
 * talking to JARVIS, and it is exactly the moment the screen should change. So
 * a pack may also offer `live`, which is started here once per brain, and given
 * three things: `publish` to keep a subject on every open screen, `announce` to
 * say a line out loud, and a signal for when the brain stops.
 *
 * Three rules are kept here rather than trusted to each pack. A reading is
 * plain JSON under a size limit and a short topic, because it goes to every open
 * page as it is. A spoken line goes through quiet hours, a per-pack hourly cap
 * and a guard against saying the same thing twice in a row, because a pack that
 * gets its own timing wrong should cost one silence rather than a night of
 * announcements. And an action from the HUD reaches a pack only when the pack
 * named it, with nothing but the id of one thing on screen.
 */

import type { JarvisPack, PackActionResult, PackContext, PackLive } from "@jarvis/shared";

/** A topic is a short lower-case word the HUD knows how to draw. */
const TOPIC = /^[a-z][a-z0-9-]{0,31}$/;

/** A reading goes to every open page whole, so it has to stay small. */
export const MAX_READING_BYTES = 64 * 1024;

/** Lines one pack may say in an hour. A pack that needs more is shouting. */
export const ANNOUNCE_PER_HOUR = 4;

/** The same line again within this long is a repeat, not news. */
export const SAME_LINE_MS = 10 * 60_000;

/** How long an action may take before the HUD is told it did not work. */
export const ACTION_TIMEOUT_MS = 10_000;

const HOUR_MS = 60 * 60_000;

/** One subject on screen, as its pack last published it. */
export interface Reading {
  pack: string;
  topic: string;
  data: unknown;
}

/** What the live packs need from the rest of the brain. */
export interface LiveDeps {
  /** Says a line on the HUD somebody is in front of; false when none is open. */
  speak: (text: string) => boolean;
  /** Whether it is the quiet hours now. */
  quiet: (now: Date) => boolean;
  /** The language JARVIS speaks in now. */
  language: () => "nl" | "en";
  /** The clock, for the tests. */
  now?: () => number;
  /** Where to write a line about a pack that misbehaved. */
  log?: (line: string) => void;
}

/** The live packs that started, and what they have put on screen. */
export interface LiveHub {
  /** Every subject currently on screen, for a page that just opened. */
  readings(): Reading[];
  /** Hears every new reading. Returns the way to stop hearing them. */
  onReading(listener: (reading: Reading) => void): () => void;
  /**
   * Runs one action a pack offered. With `text`, only an action the pack
   * listed in `textActions`; without it, only one in `actions`. Never throws.
   */
  act(pack: string, action: string, id: string, text?: string): Promise<PackActionResult>;
  /** The names of the packs that started live, for the log and the tests. */
  started(): string[];
  /** Stops every live pack. */
  stop(): void;
}

function say(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One line for the screen, never a stack trace or a page of text. */
function shortLine(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") return undefined;
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/**
 * Starts `live` on every pack that offers it and is configured.
 *
 * Nothing here throws: a pack whose `configured` or `live` throws is left out
 * with a line in the log, and the rest start.
 */
export function startLive(packs: readonly JarvisPack[], context: PackContext, deps: LiveDeps): LiveHub {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line: string) => console.error(line));
  const controller = new AbortController();
  const readings = new Map<string, Reading & { json: string }>();
  const listeners = new Set<(reading: Reading) => void>();
  const running = new Map<string, PackLive>();

  for (const pack of packs) {
    if (typeof pack.live !== "function") continue;
    const name = pack.name;

    let wanted = false;
    try {
      wanted = pack.configured(context);
    } catch (error) {
      log(`live: ${name}: configured() threw: ${say(error)}`);
    }
    if (!wanted) continue;

    const spoken: number[] = [];
    let lastLine = "";
    let lastLineAt = 0;

    const publish = (topic: string, data: unknown): void => {
      if (controller.signal.aborted) return;
      if (typeof topic !== "string" || !TOPIC.test(topic)) {
        log(`live: ${name}: refused a reading with topic ${JSON.stringify(topic)}`);
        return;
      }
      let json: string;
      try {
        json = JSON.stringify(data) ?? "null";
      } catch (error) {
        log(`live: ${name}: refused a reading that is not JSON: ${say(error)}`);
        return;
      }
      if (Buffer.byteLength(json) > MAX_READING_BYTES) {
        log(`live: ${name}: refused a reading of ${Buffer.byteLength(json)} bytes on ${topic}`);
        return;
      }
      const key = `${name}\u0000${topic}`;
      // An unchanged reading changes nothing on screen, so it is not sent.
      if (readings.get(key)?.json === json) return;
      const reading = { pack: name, topic, data: JSON.parse(json) as unknown };
      readings.set(key, { ...reading, json });
      for (const listener of listeners) {
        try {
          listener(reading);
        } catch (error) {
          log(`live: a listener failed: ${say(error)}`);
        }
      }
    };

    const announce = (text: string): boolean => {
      if (controller.signal.aborted) return false;
      const line = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
      if (line === "" || line.length > 300) return false;
      const at = now();
      if (deps.quiet(new Date(at))) return false;
      if (line === lastLine && at - lastLineAt < SAME_LINE_MS) return false;
      while (spoken.length > 0 && at - (spoken[0] ?? 0) >= HOUR_MS) spoken.shift();
      if (spoken.length >= ANNOUNCE_PER_HOUR) return false;
      if (!deps.speak(line)) return false;
      spoken.push(at);
      lastLine = line;
      lastLineAt = at;
      return true;
    };

    try {
      const live = pack.live({
        config: context.config,
        publish,
        announce,
        language: deps.language,
        signal: controller.signal,
      });
      running.set(name, live ?? {});
      console.log(`live: ${name}`);
    } catch (error) {
      log(`live: ${name}: live() threw: ${say(error)}`);
    }
  }

  return {
    readings: () => [...readings.values()].map(({ pack, topic, data }) => ({ pack, topic, data })),

    onReading: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    act: async (pack, action, id, text) => {
      // Which list is asked is decided by whether text came, so a page cannot
      // hand a line to an action that never said it takes one.
      const live = running.get(pack);
      let run: ((target: string) => Promise<PackActionResult>) | undefined;
      if (text === undefined) {
        run = live?.actions?.[action];
      } else {
        const handler = live?.textActions?.[action];
        if (typeof handler === "function") run = (target) => handler(target, text);
      }
      if (typeof run !== "function") return { ok: false, message: "That action is not available." };
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeout = new Promise<PackActionResult>((resolve) => {
          timer = setTimeout(() => resolve({ ok: false, message: "No answer in time." }), ACTION_TIMEOUT_MS);
          timer.unref();
        });
        const result = await Promise.race([run(id), timeout]);
        const message = shortLine(result?.message);
        return { ok: result?.ok === true, ...(message === undefined ? {} : { message }) };
      } catch (error) {
        log(`live: ${pack}: action ${action} failed: ${say(error)}`);
        return { ok: false, message: "That did not work." };
      } finally {
        clearTimeout(timer);
      }
    },

    started: () => [...running.keys()],

    stop: () => {
      controller.abort();
      listeners.clear();
    },
  };
}

/**
 * The hub this brain runs, once it has started.
 *
 * Module state, like the runner board: the websocket handler for every page
 * reads from the one hub, and a page that opens before the packs have started
 * simply gets its readings a moment later.
 */
let current: LiveHub | null = null;
const waiting = new Set<(hub: LiveHub) => void>();

/** Makes `hub` the one every page reads from. */
export function useLiveHub(hub: LiveHub): void {
  current?.stop();
  current = hub;
  for (const ready of waiting) ready(hub);
  waiting.clear();
}

/**
 * Calls `then` with the hub now, or once it exists.
 *
 * Returns the way to cancel, for a page that closes before the packs start.
 */
export function withLiveHub(then: (hub: LiveHub) => void): () => void {
  if (current !== null) {
    then(current);
    return () => {};
  }
  waiting.add(then);
  return () => {
    waiting.delete(then);
  };
}

/** Runs an action on the current hub, or says nothing is running yet. */
export async function packAction(pack: string, action: string, id: string, text?: string): Promise<PackActionResult> {
  if (current === null) return { ok: false, message: "That action is not available yet." };
  return current.act(pack, action, id, text);
}

/** Stops the live packs, for the shutdown. */
export function stopLive(): void {
  current?.stop();
  current = null;
}
