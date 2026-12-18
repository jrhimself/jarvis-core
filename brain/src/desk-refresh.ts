/**
 * Desk windows kept current on a clock.
 *
 * A window on the desk is drawn when a tool answers, and a tool answers because
 * somebody asked. So the agenda the morning briefing put up was still the
 * agenda in the afternoon, with a meeting that had ended hours ago at the top,
 * and the only way to move it on was to ask for the briefing again: seven tool
 * rounds and a minute of speech to redraw five windows.
 *
 * Packs that can read a window straight from its source offer that read, with
 * how long the window may lag behind (`PackRefresh`). One clock for the whole
 * brain takes those readings while a HUD is open and hands every page the
 * result as a display that names its topic and belongs to no turn: the HUD
 * replaces the window where it stands, says nothing and lights nothing. No
 * model is involved, so a reading costs what the source costs and nothing else.
 *
 * Only topics on the desk are read. A reading for anything else would put up a
 * window nobody asked for, which is the one thing this must never do.
 */

import type { DisplayPayload, PackRefresh } from "@jarvis/shared";

import { liveSessionCount } from "./live.js";

/** How often the clock looks whether a window is due. */
export const DESK_TICK_MS = 60 * 1000;

/**
 * How long a window a turn put up stays as it was put up.
 *
 * Something asked for is left alone for a while: the week's agenda, asked for
 * in so many words, should not turn back into today's at the next reading.
 * After that the clock takes the window back, and that works the other way
 * too: "brief me again" puts the briefing's own windows back, which can be two
 * hours old, and they are replaced this long after rather than at the
 * window's own pace -- an hour, for the weather.
 */
export const HOLD_MS = 10 * 60 * 1000;

/** A read that takes longer than this is given up on until its next turn. */
export const READ_TIMEOUT_MS = 30 * 1000;

/** One window as the clock last read it. */
export interface DeskReading {
  topic: string;
  payload: DisplayPayload;
  /** When it was read, epoch milliseconds. */
  at: number;
}

interface Entry {
  refresh: PackRefresh;
  /** When it is next read, epoch milliseconds. */
  due: number;
  /**
   * What the screens show for this topic, as far as this process knows, as
   * JSON: the last reading, or whatever a turn put up after it. A reading equal
   * to it changes nothing and is not sent.
   */
  shown: string | null;
  latest: DeskReading | null;
  /** A read is out; the next tick leaves this topic alone until it is back. */
  reading: boolean;
  /** Until when a window a turn put up is left as it is, epoch milliseconds. */
  hold: number;
}

/** Resolves with the promise, or rejects once `ms` have passed without it. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Whether a pack handed back something that can be drawn at all. */
function drawable(value: unknown): value is DisplayPayload {
  return typeof value === "object" && value !== null &&
    typeof (value as { type?: unknown }).type === "string";
}

export class DeskClock {
  readonly #entries = new Map<string, Entry>();
  readonly #listeners = new Set<(reading: DeskReading) => void>();

  constructor(
    /** Whether anyone is looking: no open HUD, no reading. */
    private readonly watched: () => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The windows to keep current, and the topics on the desk.
   *
   * A refresh for a topic that is not on the desk is dropped, and so is a
   * second one for a topic already taken: the first pack to offer a window
   * keeps it, the same way the first keeps a server name.
   */
  use(refreshes: readonly PackRefresh[], deskTopics: readonly string[]): void {
    const desk = new Set(deskTopics);
    this.#entries.clear();
    for (const refresh of refreshes) {
      if (!desk.has(refresh.topic)) {
        console.warn(`desk: "${refresh.topic}" is not on the desk, so it is not kept current`);
        continue;
      }
      if (this.#entries.has(refresh.topic)) {
        console.warn(`desk: "${refresh.topic}" is already kept current by another pack`);
        continue;
      }
      this.#entries.set(refresh.topic, { refresh, due: 0, shown: null, latest: null, reading: false, hold: 0 });
    }
  }

  /** The topics being kept current. */
  topics(): string[] {
    return [...this.#entries.keys()];
  }

  /** Reads every window that is due, if a HUD is open to show it. */
  async tick(): Promise<void> {
    if (!this.watched()) return;
    const now = this.now();
    const due = [...this.#entries.values()].filter((entry) => !entry.reading && entry.due <= now);
    await Promise.all(due.map((entry) => this.#read(entry, now)));
  }

  async #read(entry: Entry, now: number): Promise<void> {
    entry.reading = true;
    // Set before the read rather than after it, so a turn that puts this
    // window up while the read is out can still move the next one.
    entry.due = now + entry.refresh.every * 60 * 1000;
    try {
      const payload: unknown = await within(entry.refresh.read(), READ_TIMEOUT_MS);
      if (!drawable(payload)) return;
      // A turn put this window up while the read was out: what it asked for
      // stands, and this reading is older than that anyway.
      if (this.now() < entry.hold) return;
      const serial = JSON.stringify(payload);
      if (serial === entry.shown) return;
      entry.shown = serial;
      const reading: DeskReading = { topic: entry.refresh.topic, payload, at: this.now() };
      entry.latest = reading;
      for (const listener of this.#listeners) {
        try {
          listener(reading);
        } catch (error: unknown) {
          console.error("desk: a page could not take a reading:", error);
        }
      }
    } catch {
      // Nothing new was learned; the window keeps what it had until next time.
    } finally {
      entry.reading = false;
    }
  }

  /**
   * A turn put a window up for this topic.
   *
   * Remembered as what is on screen, so the next reading is compared with it
   * rather than with the reading before. When it is not what the clock last
   * read -- the week asked for, or a briefing said again with its windows from
   * this morning -- it is left alone for `HOLD_MS`, and read again then: the
   * standing contents come back if they differ, and nothing happens if not.
   */
  shown(topic: string | null, payload: DisplayPayload): void {
    if (topic === null) return;
    const entry = this.#entries.get(topic);
    if (entry === undefined) return;
    const serial = JSON.stringify(payload);
    if (serial === entry.shown) return;
    entry.shown = serial;
    entry.hold = this.now() + HOLD_MS;
    entry.due = entry.hold;
  }

  /** The last reading of every window, for a page that has just opened. */
  readings(): DeskReading[] {
    const readings: DeskReading[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.latest !== null) readings.push(entry.latest);
    }
    return readings;
  }

  /** Every new reading from now on. Returns the way to stop. */
  onReading(listener: (reading: DeskReading) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

let clock: DeskClock | null = null;

/**
 * The brain's one desk clock, which reads while any HUD is open.
 *
 * One for the brain rather than one per page: a second screen should not
 * double what is asked of the mailbox.
 */
export function deskClock(): DeskClock {
  clock ??= new DeskClock(() => liveSessionCount() > 0);
  return clock;
}
