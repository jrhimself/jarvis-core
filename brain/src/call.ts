/**
 * Not talking over a call.
 *
 * JARVIS speaks unasked from the speaker beside the owner's desk, and a voice
 * that announces a finished pull request into a meeting is the one thing worse
 * than an assistant that says nothing. Whether a call is going on is something
 * only the owner's own machine can see -- a window, a microphone in use -- so a
 * watcher there rings a doorbell here with one word, and this module keeps its
 * mouth shut until the word changes.
 *
 * Nothing it was going to say is lost. Every unprompted line is held while the
 * call lasts. When it ends there is a pause first, because the first seconds
 * after hanging up belong to the person who hung up, and because a call that
 * drops and is picked up again should not be greeted with a monologue in
 * between. Then everything held is said as one message, through `compose`,
 * which turns a pile of separate announcements into something a person would
 * say.
 *
 * Only unprompted speech passes here; an answer to a question is not held. See
 * `holdUnpromptedWith` for why that is a rule rather than a detail.
 */

import type { IncomingMessage, ServerResponse } from "node:http";

import { bearer, readBody, sameToken } from "./bell.js";
import type { Held } from "./catch-up.js";

/** What a watcher can say about the call. */
export type CallState = "ringing" | "incall" | "idle";

const STATES: ReadonlySet<string> = new Set<CallState>(["ringing", "incall", "idle"]);

/** The most lines kept for one call. Past it the oldest go: a call that long is a flood. */
export const MAX_HELD = 30;

/**
 * A call that has not ended after this long is a watcher that stopped.
 *
 * The watcher reports changes, not a heartbeat, so a laptop that went to sleep
 * mid-call would otherwise keep JARVIS quiet until somebody noticed. Four hours
 * is longer than any meeting worth having and shorter than a working day.
 */
export const LONGEST_CALL_MS = 4 * 60 * 60_000;

/** Where the hold stands. */
type Phase =
  /** No call: lines are said as they come. */
  | "free"
  /** A call is going on, or ringing. */
  | "busy"
  /** The call ended and the pause before speaking is running. */
  | "after"
  /** The held lines are being put into words. */
  | "telling";

/** What the screens need from the hold: whether a call is on, and word when that changes. */
export interface CallWatch {
  readonly onCall: boolean;
  /** Calls `seen` whenever `onCall` changes, and hands back the way to stop. */
  watch(seen: (onCall: boolean) => void): () => void;
}

/** Runs `run` after `ms`, and hands back the way to call it off. */
export type Later = (run: () => void, ms: number) => () => void;

const timer: Later = (run, ms) => {
  const handle = setTimeout(run, ms);
  handle.unref();
  return () => clearTimeout(handle);
};

const nothing = (): void => {};

/** What the hold needs from the rest of the brain. */
export interface CallHoldDeps {
  /** Says a line straight away, past the hold. False when no screen is open. */
  speak: (text: string) => boolean;
  /** Turns the held lines into one thing to say. Expected never to throw. */
  compose: (held: readonly Held[]) => Promise<string>;
  /** The pause between the end of a call and the first word. */
  graceMs: number;
  /** The clock, for the tests. */
  now?: () => number;
  /** The timer, for the tests. */
  later?: Later;
  /** Where to write what the hold did. */
  log?: (line: string) => void;
}

/** Holds unprompted speech while a call is going on, and says it afterwards. */
export class CallHold implements CallWatch {
  readonly #deps: CallHoldDeps;
  readonly #now: () => number;
  readonly #later: Later;
  readonly #log: (line: string) => void;

  #phase: Phase = "free";
  #held: Held[] = [];
  #cancelPause: () => void = nothing;
  #cancelLongest: () => void = nothing;
  /** Counts the times the held lines were taken to be told, so a stale telling knows it is stale. */
  #telling = 0;
  readonly #watchers = new Set<(onCall: boolean) => void>();

  constructor(deps: CallHoldDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#later = deps.later ?? timer;
    this.#log = deps.log ?? ((line) => console.log(line));
  }

  /** Whether JARVIS is holding its tongue now. */
  get holding(): boolean {
    return this.#phase !== "free";
  }

  /**
   * Whether a call is going on or ringing now. Narrower than `holding`, which
   * also covers the pause after a call and the telling: a screen shows the
   * call, not the hold.
   */
  get onCall(): boolean {
    return this.#phase === "busy";
  }

  watch(seen: (onCall: boolean) => void): () => void {
    this.#watchers.add(seen);
    return () => {
      this.#watchers.delete(seen);
    };
  }

  /** Tells the watchers, when the phase moved into or out of a call. */
  #told(wasOnCall: boolean): void {
    if (this.onCall === wasOnCall) return;
    for (const seen of this.#watchers) seen(this.onCall);
  }

  /** How many lines are waiting to be said. */
  get waiting(): number {
    return this.#held.length;
  }

  /**
   * Takes a line to say later, when there is a call to keep quiet for.
   *
   * False when there is none, which leaves the line to be said at once.
   */
  take(text: string): boolean {
    if (this.#phase === "free") return false;
    const line = text.trim();
    if (line === "") return true;
    // The same line twice is one thing to say, however often a pack retried it.
    if (this.#held.some((held) => held.text === line)) return true;
    this.#held.push({ text: line, at: this.#now() });
    if (this.#held.length > MAX_HELD) {
      this.#held.shift();
      this.#log(`call: more than ${MAX_HELD} lines held; the oldest was dropped`);
    }
    return true;
  }

  /** Hears what the watcher says about the call. */
  set(state: CallState): void {
    if (state === "idle") {
      this.#ended();
      return;
    }

    // Ringing again within the pause is the same conversation picked up, and
    // whatever was being told when a call came in waits for that call too.
    this.#cancelPause();
    this.#cancelPause = nothing;
    // Every word from a watcher is proof it is still alive, so the longest call
    // is counted from the last one.
    this.#cancelLongest();
    this.#cancelLongest = this.#later(() => {
      this.#cancelLongest = nothing;
      this.#log("call: no end of the call heard in four hours; speaking again");
      this.#ended();
    }, LONGEST_CALL_MS);

    if (this.#phase !== "busy") this.#log(`call: ${state}; holding what comes up`);
    const was = this.onCall;
    this.#phase = "busy";
    this.#told(was);
  }

  #ended(): void {
    this.#cancelLongest();
    this.#cancelLongest = nothing;
    // A watcher says idle when it starts and after every call it saw end; only
    // the end of a call this side heard begin means anything.
    if (this.#phase !== "busy") return;
    this.#phase = "after";
    this.#told(true);
    this.#cancelPause = this.#later(() => {
      this.#cancelPause = nothing;
      void this.#release();
    }, this.#deps.graceMs);
  }

  async #release(): Promise<void> {
    if (this.#phase !== "after") return;
    if (this.#held.length === 0) {
      this.#phase = "free";
      this.#log("call: over, nothing was held");
      return;
    }

    const telling = ++this.#telling;
    this.#phase = "telling";
    const told = this.#held;
    this.#held = [];

    let said = "";
    try {
      said = (await this.#deps.compose(told)).trim();
    } catch (error) {
      this.#log(`call: could not put the held lines into words: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Another call began while this was being written: it all waits for that
    // one to end, in the order it came in.
    if (this.#phase !== "telling" || telling !== this.#telling) {
      this.#held = [...told, ...this.#held];
      return;
    }

    // Lines that came up while the words were being found go on the end, in the
    // same breath: a second announcement now would land in the middle of the
    // first and be cut off by it.
    const late = this.#held.map((held) => held.text);
    this.#held = [];
    this.#phase = "free";

    const text = [said === "" ? told.map((held) => held.text).join(" ") : said, ...late].join(" ").trim();
    if (this.#deps.speak(text)) {
      this.#log(`call: over; said ${told.length + late.length} held line(s) as one`);
    } else {
      this.#log(`call: over, but no screen was open to say ${told.length + late.length} held line(s)`);
    }
  }

  /** Calls off the timers, for the shutdown and the tests. */
  stop(): void {
    this.#cancelPause();
    this.#cancelLongest();
    this.#cancelPause = nothing;
    this.#cancelLongest = nothing;
  }
}

/** A watcher's message is small: one word in a JSON object. */
const MAX_BYTES = 1024;

const PATH = "/call/state";

/** The state a parsed body names, or null when it names none. */
export function readCallState(payload: unknown): CallState | null {
  if (typeof payload !== "object" || payload === null) return null;
  const state = (payload as { state?: unknown }).state;
  return typeof state === "string" && STATES.has(state) ? (state as CallState) : null;
}

/**
 * Serves the call doorbell, and says whether it took the request.
 *
 * The same shape as the runner's: an empty token leaves the route off, because
 * a deployment with no watcher has nothing to hear and a 404 is the honest
 * answer. A body is `{"state":"ringing"|"incall"|"idle"}`, which is what a
 * watcher that drives call lights already sends.
 */
export function serveCallState(
  req: IncomingMessage,
  res: ServerResponse,
  token: string,
  onState: (state: CallState) => void,
): boolean {
  const path = (req.url ?? "").split("?")[0];
  if (path !== PATH) return false;
  if (token === "") return false;

  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST" });
    res.end("Method not allowed");
    return true;
  }

  if (!sameToken(bearer(req), token)) {
    res.writeHead(401);
    res.end("Unauthorized");
    return true;
  }

  void readBody(req, MAX_BYTES).then((text) => {
    if (text === null) {
      if (!res.headersSent) {
        res.writeHead(413);
        res.end("Too large");
      }
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      res.writeHead(400);
      res.end("Not JSON");
      return;
    }

    const state = readCallState(payload);
    if (state === null) {
      res.writeHead(400);
      res.end("Not a call state");
      return;
    }

    onState(state);
    res.writeHead(204);
    res.end();
  });

  return true;
}
