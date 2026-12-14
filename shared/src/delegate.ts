/**
 * Handing a job on to something that can do more than JARVIS can.
 *
 * The self-development machinery decides for itself whether a request is a
 * small fix -- a few files, an acceptance check, a pull request -- or something
 * bigger. What happens to the bigger half is not core's business. One
 * deployment hands it to a coding agent on another machine over an SSH channel
 * pinned to a forced command; another might use a queue, a ticket, or nothing
 * at all.
 *
 * `NO_DELEGATE` is the default, and it is a real answer rather than a stub. A
 * verdict of "too big" with nowhere to send it ends the way a capability gap
 * already ends: written down, and said out loud. That is worse than having a
 * runner and much better than an assistant that quietly attempts a rewrite it
 * was told not to.
 */

/** What is being handed on, and why JARVIS is not doing it himself. */
export interface DelegatedTask {
  /** What the user asked for, in their own words where possible. */
  instruction: string;
  /** Why this is not a small fix. Travels with the job so the far side knows. */
  reason: string;
}

/**
 * Where a handed-on job ended up, or why it did not.
 *
 * `job` is the far side's name for this particular job, when it names them. A
 * slot is only ever borrowed: the moment a runner dies the slot is handed to
 * the next job, and then "slot 12" no longer says which work is on it. The
 * name does.
 */
export type Delegated =
  | { ok: true; slot: number; job?: string }
  | { ok: false; error: string };

/** What the far side says about one of its slots. */
export interface SlotReport {
  slot: number;
  busy: boolean;
  /** The job in it, when the far side names its jobs and this slot has one. */
  job?: string;
}

/** What a runner is showing right now. */
export type RunnerOutput = { ok: true; text: string } | { ok: false; error: string };

/** Whether a slot could be given back. */
export type Closed = { ok: true } | { ok: false; error: string };

/**
 * Somewhere to send work that is too big to do here.
 *
 * A slot is where one job runs, named by number because the runner tools need
 * an address. How many there are is the far side's business, not a setting:
 * a far side that opens a place for every job it is handed, for as long as the
 * machine has room, has no list to report, and core never counts on one.
 */
export interface Delegate {
  /** Whether anything can actually be handed on. False for `NO_DELEGATE`. */
  readonly available: boolean;

  /**
   * Every slot this delegate has, for one that has a fixed set.
   *
   * Optional, and read only when `occupancy()` is missing: a delegate whose
   * far side opens slots on demand leaves it out, and what is running then
   * comes from `occupancy()` alone.
   */
  readonly slots?: readonly number[];

  /** Which slots a job could land in now, or null when the far side could not be reached. */
  free(): Promise<number[] | null>;

  /**
   * Every slot in use, and what is in it, or null when the far side could not
   * be reached. A far side may list a free slot or two as well.
   *
   * What the board and the supervision read when it is there. It exists next
   * to `free()` for the supervision: a
   * slot that is busy with a job this assistant did not hand it is a slot
   * whose own job has ended, and no amount of reading that screen will say so
   * -- the screen belongs to somebody else's work. A delegate that cannot name
   * its jobs leaves that to be found the slower way, by a runner that stops
   * answering.
   */
  occupancy?(): Promise<SlotReport[] | null>;

  /**
   * Whether the far side answers, for the health panel.
   *
   * Resolves with what answered and throws with why it did not, like any
   * probe. Optional: a delegate without it is asked through `free()`, which
   * can say that the far side is gone but not why -- and "why" is the part
   * that decides whether to wait or to go and fix a setting. A channel that
   * nobody asks after is a channel whose failure is found by the one request
   * that needed it, which is the worst moment to find it.
   */
  check?(): Promise<string>;

  /** Hands the job on. Resolves with the slot it landed in. */
  send(task: DelegatedTask): Promise<Delegated>;

  /** The last few lines of what a slot is doing. */
  tail(slot: number, lines: number): Promise<RunnerOutput>;

  /**
   * Types a message into a slot's runner: an answer to the question it ended
   * its turn on, JARVIS' own or the owner's.
   *
   * Optional: a delegate that cannot reach back into a job it started leaves
   * every question with the owner, to be answered at the runner itself.
   */
  reply?(slot: number, text: string): Promise<Closed>;

  /**
   * Gives a slot back once its job is over.
   *
   * A runner nobody closed holds its share of the machine for as long as the
   * machine stays up, and that share is the next job's. Whether a job is over is not something
   * this seam can tell, so the decision stays with the caller and this is only
   * the door.
   *
   * `job`, the far side's name for the job as `send` returned it, asks for that
   * job only: a slot that has been handed to another job since is refused
   * rather than closed. Slots are reused, and a button for a job that was long
   * over once closed the next job to borrow its slot. A delegate that names no
   * jobs ignores it.
   */
  kill(slot: number, job?: string): Promise<Closed>;
}

/** The default: nothing to hand work to, and honest about it. */
export const NO_DELEGATE: Delegate = {
  available: false,
  slots: [],
  free: async () => [],
  send: async () => ({ ok: false, error: "There is nothing to hand this on to." }),
  tail: async () => ({ ok: false, error: "No runner runs here." }),
  kill: async () => ({ ok: false, error: "No runner runs here." }),
};

/**
 * One delegation slot as the screen shows it.
 *
 * `busy` is what the far side says, and null when it could not be asked; `job`
 * is what this assistant handed that slot and has not seen end. The two are
 * kept apart because they can disagree -- a slot busy with nothing JARVIS
 * knows of is somebody else's, and a job on an idle slot is one that ended
 * without saying so -- and the disagreement is worth seeing.
 */
export interface RunnerRow {
  slot: number;
  busy: boolean | null;
  job?: {
    /** The dev task's number, the one `abandon_dev_task` takes. */
    id: number;
    /** The job's call sign, the name it goes by everywhere, when it has one. */
    name?: string;
    /** What it is about, in one line. */
    topic: string;
    /** When it was handed on, ISO 8601. */
    since: string;
    /** Set when JARVIS started it himself to learn something he lacked. */
    learning?: boolean;
  };
  /** What the last judged screen of the runner meant. */
  note?: {
    state: "working" | "asking" | "done" | "stalled";
    /** The question it asked, what it said it did, or how long its screen has stood still. */
    text?: string;
    /** When that screen was judged, ISO 8601. */
    at: string;
  };
}

/** Every slot in use or holding a job, and whether the far side could be asked at all. */
export interface RunnerBoard {
  reachable: boolean;
  runners: RunnerRow[];
}
