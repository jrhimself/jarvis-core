/**
 * The websocket protocol between the HUD and the brain.
 *
 * One conversation is one websocket connection. The client speaks first with an
 * `utterance`; the server answers with a stream of `text` chunks, closed by
 * `done`. Anything the assistant does on the way — a tool call, a memory lookup —
 * arrives as `activity`, which the HUD renders in its pipeline panel.
 */

// The house seam and the pack contract. Re-exported here so both the brain and
// the HUD reach them through the one package name they already import.
export * from "./delegate.js";
export * from "./home.js";
export * from "./pack.js";
export * from "./time.js";

import type { HudTile } from "./pack.js";
import type { RunnerBoard } from "./delegate.js";

/** Messages sent by the HUD to the brain. */
export type ClientMessage =
  | {
      kind: "utterance";
      /** What the user said, already transcribed. */
      text: string;
      /** Client-generated id, echoed back on every message of the answer. */
      turnId: string;
    }
  | {
      /** Open the microphone: the brain answers with a `listen` message. */
      kind: "listen_start";
    }
  | {
      kind: "listen_audio";
      /** Base64 raw PCM: signed 16-bit little-endian, mono, 16 kHz. */
      data: string;
    }
  | {
      kind: "listen_stop";
    }
  | {
      /**
       * Speak this text verbatim; the assistant is not asked anything. Used for
       * the fixed lines JARVIS says on his own — the wake-up greeting above all.
       */
      kind: "say";
      text: string;
      /** Client-generated id, echoed back on every message of the answer. */
      turnId: string;
      /** Which language to pronounce it in. Defaults to the current one. */
      lang?: SpeechLang;
    }
  | {
      /**
       * Switch the language JARVIS speaks, listens and answers in.
       *
       * For the whole deployment, not for this page: the choice is kept by the
       * brain and every open HUD hears about it as a `lang` message.
       */
      kind: "set_lang";
      lang: SpeechLang;
    }
  | {
      /**
       * Switch the model JARVIS answers on, for the whole deployment. Only a
       * model the brain offered in a `model` message is accepted; every open
       * HUD hears the change as a `model` message.
       */
      kind: "set_model";
      model: string;
    }
  | {
      /**
       * The language this page's conversation speaks and answers in, for this
       * connection only: a wall screen can talk English while the deployment
       * stays Dutch. Null goes back to the deployment's language. Nothing is
       * stored and no other page hears of it.
       */
      kind: "session_lang";
      lang: SpeechLang | null;
    }
  | {
      kind: "cancel";
      /** The turn to abandon; the brain stops streaming and replies `done`. */
      turnId: string;
    }
  | {
      /**
       * A window has left the screen.
       *
       * The HUD throws the card away; the brain keeps what was in it. That gap
       * is the whole point of this message: a window closed by mistake is the
       * moment you discover you wanted it, and "show me those mails again"
       * should not mean fetching the mailbox a second time to find out what was
       * already on screen.
       */
      kind: "display_closed";
      /** The id the brain handed out when it pushed the item. */
      id: string;
      /** What took it off the screen. */
      reason: DisplayGone;
    }
  | {
      /**
       * Ask a pack that runs beside the brain to do one of the things it offers,
       * to one thing on screen: bring a laptop session's window to the front,
       * or give that session a new name. The brain answers with
       * `pack_action_result`.
       */
      kind: "pack_action";
      /** Client-generated id, echoed back on the result. */
      requestId: string;
      pack: string;
      action: string;
      /** The id of the thing on screen, as the pack published it. */
      id: string;
      /**
       * One short line typed on the screen, for an action that takes one (a
       * new name). Present only when the page sent it; see `PACK_TEXT_MAX`.
       */
      text?: string;
    };

/** The languages the voice is asked to pronounce. */
export type SpeechLang = "nl" | "en";

/**
 * Something JARVIS puts on screen where the orb normally sits.
 *
 * Images always arrive as a path served by the brain rather than a source URL:
 * the browser must never need a Home Assistant token, and a camera still should
 * not be fetched by whatever the page happens to be pointed at.
 */
export type DisplayPayload =
  | {
      type: "image";
      /** Path on the brain, e.g. /media/ab12cd. */
      url: string;
      /** Spoken-language description, also used as alt text. */
      alt: string;
      caption?: string;
      /** Set for a camera: re-fetch this often, in milliseconds. */
      refreshMs?: number;
      /**
       * A live camera: a path on the brain that streams the moving picture
       * (MJPEG), for as long as the page keeps it open. `url` stays the still
       * to show until the first frame arrives, and if the stream cannot be had.
       */
      stream?: string;
    }
  | {
      type: "panel";
      title: string;
      rows: Array<{
        label: string;
        value: string;
        hint?: string;
        /**
         * This row wants something from the user.
         *
         * A standing mark rather than the gold that says a row is being spoken
         * about: out of a list of mails, these are the ones that need an answer.
         * Which they are is a judgement, so it is made by the assistant and not
         * by the pack that read them.
         */
        mark?: boolean;
      }>;
      /**
       * No row of this list lights up.
       *
       * The gold that travels with the sentence is worth having when a list is
       * a set of separate facts and one of them is being read out. It is worth
       * nothing when the whole list is what is being talked about, which is
       * what a window of four chosen mails is: every row lights, one after the
       * other, and the light stops meaning anything. Per window, because it is
       * a property of the list and not of the screen.
       */
      quiet?: boolean;
      /**
       * The rows are in the order they will be spoken about.
       *
       * A window of the mails the assistant chose is such a list: it was drawn
       * from what he is about to say, in that order. The gold then walks down
       * it rather than jumping to whichever row the sentence resembles most,
       * and a row it would otherwise have missed -- a mail described in words
       * that are in neither its sender nor its subject -- lights when the one
       * after it does, so every row has its blink, once, in the right order.
       */
      ordered?: boolean;
      /**
       * The figure the window opens with, when it is not the number of rows.
       *
       * A mail window after "nothing new since the last briefing" holds the
       * older mails that still want an answer: the figure is 0, what was said
       * about new mail, and `label` says what the rows are ("3 require your
       * attention"). Without it the HUD counts the rows.
       */
      figure?: { value: number; label?: string };
    }
  | {
      type: "chart";
      title: string;
      /** Unit shown on the axis, e.g. "°C" or "kWh". */
      unit?: string;
      points: Array<{ label: string; value: number }>;
    }
  | {
      type: "text";
      title?: string;
      body: string;
    }
  | {
      /**
       * The weather as a picture rather than a table.
       *
       * A forecast read out loud is one sentence; the same forecast looked at
       * is a sky, a temperature and whether to take a coat, and none of those
       * is a row in a table. So the pack that read it hands over the readings
       * and the HUD draws them the way a weather app does: the sky as an icon
       * with the temperature it is now beside it, the condition in words under
       * that, today's high and low, when the sun rises and sets, and the days
       * after as a row of tiles along the bottom.
       *
       * Every reading is optional. Providers disagree about what a day
       * contains, and a missing one is left out of the drawing rather than
       * drawn as a question mark. `condition` is Home Assistant's enum
       * (`sunny`, `partlycloudy`, `rainy`, ...), which is the one vocabulary a
       * house already speaks; `summary` is that condition in words, in
       * whichever language is being spoken, for the caption.
       */
      type: "weather";
      title: string;
      /** The units the figures carry, e.g. "°C", "km/h", "mm". */
      units: { temperature: string; windSpeed?: string; precipitation?: string };
      /**
       * The weather this minute, when the provider has it: the big number on
       * the card. Left out, today's high stands in for it.
       */
      now?: { temperature?: number; condition?: string; summary?: string };
      /** When the sun rises and sets, as clocks: "07:25", "19:35". */
      sun?: { rise?: string; set?: string };
      /**
       * Today first, then the days after. Today is drawn large; the days after
       * are the tiles along the bottom, so a pack sends the days it wants
       * seen there, not only the ones that were asked about.
       */
      days: Array<{
        /** "vandaag", "tomorrow", "wo" -- whatever the caller calls the day. */
        label: string;
        condition?: string;
        summary?: string;
        high?: number;
        low?: number;
        /** 0-100. */
        precipitationChance?: number;
        /** In `units.precipitation`. */
        precipitation?: number;
        /** In `units.windSpeed`. */
        windSpeed?: number;
        /** Short compass point, e.g. "ZW" or "SW". */
        windDirection?: string;
        /** Degrees the wind comes from, for drawing the arrow. */
        windBearing?: number;
      }>;
      /**
       * Today by the hour, from now to the end of the day, when the provider
       * forecasts by the hour. The tiles along the bottom are made of these
       * when there are no days after today to make them of.
       */
      hours?: Array<{
        /** "14:00". */
        label: string;
        temperature?: number;
        precipitation?: number;
        precipitationChance?: number;
        condition?: string;
      }>;
    };

/**
 * Colouring the HUD applies to the audio as it plays. "echo" is a short delay
 * with a darkening tail: the room a film computer speaks in. It is applied in
 * the browser rather than baked into the audio, so it stays adjustable and
 * costs no synthesis credits.
 */
export type SpeechFx = "none" | "echo";

/**
 * Why a window is no longer on screen.
 *
 * "closed" is the only one the user did on purpose, and the only one worth
 * treating as a signal; the rest are the screen tidying up after itself.
 */
export type DisplayGone = "closed" | "timeout" | "next-turn" | "replaced" | "aged-out";

/** When a displayed item should disappear. */
export type DisplayDismiss =
  | { mode: "next-turn" }
  | { mode: "timeout"; ms: number }
  | { mode: "manual" };

/**
 * Where in the answer a displayed item belongs.
 *
 * A tool finishes long before the sentence about it is spoken, so an item put on
 * screen the moment it arrives lands under the wrong words. `chars` is how much
 * of the answer had been written when it was pushed, which is the point in the
 * sentence the tool was reached for; `anchor` is a word the item is about, and
 * beats the count when it is given, because a pack knows what JARVIS is going to
 * call the thing better than the character count does.
 */
export interface DisplayCue {
  /** Characters of the answer already written when this was pushed. */
  chars: number;
  /**
   * Word or short phrase to wait for, matched case-insensitively.
   *
   * Several may be given, separated by `|`, and the first of them to be said
   * releases the item: a deployment that can be switched between languages
   * says "agenda" one morning and "calendar" the next, and a window that only
   * knew the Dutch word waited through the whole English briefing and went up
   * when it was over, under no sentence at all.
   */
  anchor?: string;
}

/** Messages sent by the brain to the HUD. */
/** How the desk draws JARVIS: the cloud of points, or the particle figure. */
export type OrbLook = "figure" | "swarm";

export type ServerMessage =
  | {
      kind: "ready";
      /** Session this connection is bound to, for diagnostics. */
      sessionId: string | null;
      /** What the brain is running, so the page never carries a stale one. */
      version?: string;
    }
  | {
      kind: "text";
      turnId: string;
      /** A fragment of the answer. Concatenating every chunk yields the answer. */
      text: string;
      /**
       * This fragment fills a silence and is not the answer: the brain is still
       * fetching, and the HUD should go on saying what it is fetching rather
       * than treat the turn as being answered.
       */
      opening?: true;
    }
  | {
      kind: "activity";
      turnId: string;
      /** What the brain is doing right now, phrased for display. */
      label: string;
      /** Which pipeline stage this belongs to. */
      stage: PipelineStage;
    }
  | {
      kind: "display";
      /**
       * Absent when nothing was asked: a window the brain put up on its own,
       * which the HUD must not drop for belonging to a turn it does not know.
       */
      turnId?: string;
      /** Identifies this item, so it can be replaced or cleared later. */
      id: string;
      payload: DisplayPayload;
      dismiss: DisplayDismiss;
      /** When in the spoken answer to reveal it. Absent means straight away. */
      cue?: DisplayCue;
      /**
       * The desk window this is new contents for, when the brain knows.
       *
       * Set by the desk clock, which reads a window by its topic and has no
       * reason to make the HUD guess it back from the title. A display with a
       * topic and no turn id replaces that window in place and lights nothing.
       */
      topic?: string;
    }
  | {
      kind: "display_clear";
      /** Omitted clears whatever is on screen. */
      id?: string;
    }
  | {
      /**
       * Whether the owner is on a call, as the call watcher last said: sent when
       * a screen connects and whenever it changes. The HUD's figure sleeps
       * through one.
       */
      kind: "call";
      on: boolean;
    }
  | {
      /**
       * JARVIS, asked to show itself, changing how the desk draws it. Sent only
       * when it changes: each screen remembers its own look, as it does when
       * its orbit button is pressed, and one that cannot draw it ignores it.
       */
      kind: "look";
      look: OrbLook;
    }
  | {
      /** Sent before any audio for a turn: whether the brain can speak it. */
      kind: "voice";
      turnId: string;
      available: boolean;
      /** Why not, when it cannot — safe to show to the user. */
      reason?: string;
      /** Which language this turn is pronounced in. Absent means the current one. */
      lang?: SpeechLang;
      /** Post-processing the HUD should put the audio through. */
      fx?: SpeechFx;
      /** Samples per second of this turn's audio. Absent means 16000. */
      rate?: number;
    }
  | {
      kind: "audio";
      turnId: string;
      /** Chunk order, so the client can spot a gap. */
      seq: number;
      /** Base64 raw PCM: signed 16-bit little-endian, mono, at the rate the turn's `voice` gave. */
      data: string;
      /** Per-character timings within this chunk, when the voice provides them. */
      alignment?: {
        chars: string[];
        startMs: number[];
        durMs: number[];
      };
    }
  | {
      kind: "audio_done";
      turnId: string;
    }
  | {
      /**
       * A line the brain wants said without having been asked anything.
       *
       * The HUD opens a turn of its own for it and speaks it through the normal
       * `say` path, so no turn id is invented on the server and the page keeps
       * deciding when its own voice is free. Used for what cannot wait for the
       * next question -- a fix that fell over while nobody was watching.
       */
      kind: "announce";
      text: string;
      /** Absent means the current language, like everywhere else. */
      lang?: SpeechLang;
    }
  | {
      /**
       * Standing desk windows: which subjects stay on the HUD, and which of
       * those the morning briefing should cover. Sent when a page connects so
       * a newly installed pack can appear without a hard-coded list in the HUD.
       */
      kind: "desk";
      slots: readonly {
        topic: string;
        label: string;
        briefing?: boolean;
      }[];
    }
  | {
      /**
       * What one block of the context panel should show now.
       *
       * Sent when a tool answers with figures, not on a schedule and not per
       * turn: the panel is a standing answer to "what are we talking about", so
       * a block stays up until the same subject is read again. No turn id,
       * because the blocks outlive the turn that summoned them.
       *
       * `topic` is the subject the figures belong to rather than the server
       * they came from: the house pack answers about the weather, the agenda
       * and the rooms, and those are three blocks on the panel, not one that
       * keeps overwriting itself.
       */
      kind: "tiles";
      /** The server whose figures these are, kept for diagnostics. */
      source: string;
      /** The subject these figures belong to, e.g. "weather". */
      topic: string;
      /** What that subject is called on screen, e.g. "Weather". */
      topicLabel: string;
      tiles: HudTile[];
    }
  | {
      /**
       * The language JARVIS speaks now. Sent when the page connects and again
       * whenever it is switched, from this page or any other.
       */
      kind: "lang";
      lang: SpeechLang;
    }
  | {
      /**
       * The language the screen is drawn in. Sent when the page connects and
       * whenever it is switched; apart from the voice's, English until asked.
       */
      kind: "ui_lang";
      lang: SpeechLang;
    }
  | {
      /**
       * The model JARVIS answers on and what may be picked instead. Sent when
       * the page connects and whenever it is switched, from this page or any
       * other.
       */
      kind: "model";
      model: string;
      options: ModelOption[];
    }
  | {
      /** Whether the brain can transcribe; false means the browser should. */
      kind: "listen";
      available: boolean;
      reason?: string;
    }
  | {
      kind: "transcript";
      text: string;
      /** False while still being revised, true once the sentence settled. */
      final: boolean;
    }
  | {
      kind: "done";
      turnId: string;
      /** Milliseconds from receiving the utterance to finishing the answer. */
      durationMs: number;
      /**
       * The answer ended in a question, so a reply is likely. The HUD keeps the
       * microphone open longer than it would after a plain statement.
       */
      expectsReply: boolean;
      /**
       * True when this turn was the morning briefing (a tool was called with
       * `briefing: true`). The HUD folds the stage back to the standing desk.
       * Already sent at runtime; declared here so clients can rely on it.
       */
      briefing?: boolean;
    }
  | {
      /**
       * Which standing desk panel the spoken answer is about right now.
       *
       * Emitted when a display or tool-tiles push maps to a desk topic, so an
       * always-visible /v2 desk can light the right panel without guessing from
       * prose. `panel` is a desk topic id: the core five (`weather`, `agenda`,
       * `mail`, `work`, `notes`) plus any pack topic declared on `desk`. Optional
       * `cue` mirrors the display cue when focus was driven by a cued display,
       * so the HUD can wait for the same spoken word before lighting up.
       */
      kind: "focus";
      panel: string;
      cue?: DisplayCue;
      /**
       * Raised by a section marker in the answer rather than by a tool or a
       * display: `cue.chars` is exactly where the part about `panel` begins,
       * with no anchor to wait for. Once a turn has one, it has them for every
       * part, and focus from anything else in that turn is noise.
       */
      section?: true;
    }
  | {
      /**
       * Clear panel focus. Sent when the turn that raised focus ends (done,
       * error, or cancel), so a lit panel does not stay lit into the next one.
       */
      kind: "unfocus";
    }
  | {
      kind: "error";
      /** Absent when the failure is not tied to a specific turn. */
      turnId?: string;
      /** Safe to show to the user. */
      message: string;
    }
  | {
      /**
       * Result of the health checks that run when a connection opens: one row
       * per tool server, each probed against its real dependency rather than
       * assumed present. Sent after `ready`, once the probes come back.
       */
      kind: "health";
      checks: Array<{
        server: string;
        /** ok: probed and answered; down: probed and failed; off: not configured. */
        state: "ok" | "down" | "off";
        /** Safe to show: what answered, or why it did not. */
        detail: string;
        /** How long the probe took; absent for off and in-process rows. */
        ms?: number;
        /**
         * Whether this row came from a pack rather than from core itself.
         *
         * The HUD's tour answers "what can you do here" out of this list, and
         * the two rows core always contributes are not an answer to it: a
         * deployment that can reach nothing still has a display and a memory.
         */
        pack?: boolean;
      }>;
    }
  | {
      kind: "metrics";
      metrics: BrainMetrics;
    }
  | {
      /** How much of the claude.ai plan is spent, as far as the brain has heard. */
      kind: "usage";
      usage: PlanUsage;
    }
  | {
      /** What is left of the voice's allowance, sent on connecting and on every change. */
      kind: "voice_credits";
      credits: VoiceCredits;
    }
  | {
      /** What Claude cost this month, per API key and for the subscription, on connecting and on change. */
      kind: "claude_cost";
      cost: ClaudeCost;
    }
  | {
      /** How much of the month's free GitHub Actions time is used, on connecting and on change. */
      kind: "actions_usage";
      actions: ActionsUsage;
    }
  | {
      /**
       * What every delegation slot is doing: sent when a page connects and
       * again whenever a job is handed on, judged, dropped or ended.
       */
      kind: "runners";
      board: RunnerBoard;
    }
  | {
      /**
       * The latest reading of a subject a pack keeps on screen, sent when a
       * page connects and again whenever the pack publishes a new one.
       */
      kind: "live";
      pack: string;
      topic: string;
      data: unknown;
    }
  | {
      /** How a `pack_action` came out. */
      kind: "pack_action_result";
      requestId: string;
      ok: boolean;
      /** One short line for the screen. */
      message?: string;
    };

/** One of the plan's metered windows. */
export interface PlanWindow {
  /** Share of the window used, 0-100, or null when only its state is known. */
  utilization: number | null;
  /** When it opens again, ISO 8601, or null when not said. */
  resetsAt: string | null;
}

/**
 * The state of the claude.ai plan the assistant runs on.
 *
 * Two windows are metered, five hours and seven days, and whichever fills
 * first is the one that stops the conversation. `binding` names it when the
 * API has; the pill in the HUD shows both when both are known.
 */
export interface PlanUsage {
  status: "ok" | "warning" | "rejected";
  binding: "session" | "week" | null;
  session: PlanWindow | null;
  week: PlanWindow | null;
  /** When this was learned. */
  at: string;
}

/**
 * What is left of the voice's allowance, and whether it lasts.
 *
 * The brain works the pace out rather than the screen, because the brain also
 * has to decide whether to say something about it: the two must not disagree.
 * ElevenLabs meters credits against a monthly allowance; Fish meters dollars
 * with no allowance, so `limit` and everything worked out from it are null there.
 */
export interface VoiceCredits {
  unit: "credits" | "dollars";
  /** What is left, or null when the service did not answer. */
  left: number | null;
  /** The allowance of this period, or null when there is none or it is not known. */
  limit: number | null;
  /** When the allowance starts again, ISO 8601, or null. */
  resetsAt: string | null;
  /** When this period began, ISO 8601: one month before the reset. */
  periodStart: string | null;
  /** Spent per day so far this period, or null while that cannot be said. */
  perDay: number | null;
  /** When it runs out at that pace, ISO 8601; null when it lasts until the reset. */
  runsOutAt: string | null;
  /**
   * ok: lasts until the reset; low: runs out before it at this pace; out: too
   * little left for a sentence; unknown: the service did not answer.
   */
  level: "ok" | "low" | "out" | "unknown";
  /**
   * The last balance that was known, with the allowance it was out of, for a
   * screen to show while the service is silent.
   */
  lastKnown: { left: number; limit: number | null; at: string } | null;
  /** When this was learned. */
  at: string;
}

/** What one thing cost, in dollars. */
export interface CostLine {
  name: string;
  dollars: number;
}

/**
 * What Claude cost this month.
 *
 * Two things that are paid for differently, kept apart. `bill` is money: the
 * organisation's API keys, as Anthropic bills them, which runs hours behind.
 * `subscription` is what the assistant's own calls would have cost at API
 * prices -- it runs on the claude.ai subscription and is never billed per token,
 * so it is shown beside the bill and never added to it.
 */
export interface ClaudeCost {
  /** The month these figures cover, local, as YYYY-MM. */
  month: string;
  /** How many days the month has. */
  days: number;
  /** Null when no admin key is configured; `error` set when it is but did not answer. */
  bill: {
    total: number;
    keys: CostLine[];
    /** Per day of the month, index 0 the 1st; null where nothing is known yet. */
    perDay: Array<number | null>;
    /** Up to when Anthropic's figures are complete, ISO 8601, or null. */
    through: string | null;
    error?: string;
  } | null;
  subscription: {
    total: number;
    today: number;
    perDay: number[];
    /** Where it went: conversation, runners, the nightly passes, the rest. */
    kinds: CostLine[];
  };
  at: string;
}

/** One private repository's share of the month's Actions time. */
export interface ActionsRepo {
  /** The repository's name, without its owner. */
  name: string;
  /** What its runs cost at GitHub's prices, before the free part is taken off. */
  dollars: number;
  minutes: number;
  /** The runner most of that cost went to: a Windows or macOS minute uses the free part faster. */
  runner: "linux" | "windows" | "macos" | "other";
}

/**
 * How much of the month's free GitHub Actions time is used, and whether it lasts.
 *
 * GitHub counts the free part in dollars of runner time, so `used` and
 * `included` are dollars and the minutes are shown beside them. Only private
 * repositories count: runs in public ones are free and kept apart in
 * `publicMinutes`. As with the voice, the brain works out the pace and the
 * level, because it also decides whether to say something about it.
 */
export interface ActionsUsage {
  /** The month these figures cover, UTC, as YYYY-MM: GitHub meters the calendar month. */
  month: string;
  /** When the month began and when the free part starts again, ISO 8601. */
  periodStart: string;
  resetsAt: string;
  /** The free part of the month, in dollars. */
  included: number;
  /** What the private repositories' runs cost at GitHub's prices; null when GitHub did not answer. */
  used: number | null;
  minutes: number | null;
  /** What GitHub bills beyond the free part, or null when not known. */
  billed: number | null;
  /** Per private repository, the largest first. */
  repos: ActionsRepo[];
  /** Minutes run in public repositories: free, and not counted. */
  publicMinutes: number | null;
  /** Spent per day so far this month, in dollars and in minutes; null while that cannot be said. */
  perDay: number | null;
  minutesPerDay: number | null;
  /** When the free part runs out at that pace, ISO 8601; null when it lasts until the reset. */
  runsOutAt: string | null;
  /** The day the free part ran out, ISO 8601, or null while it has not. */
  outSince: string | null;
  /**
   * ok: lasts until the reset; low: runs out before it at this pace; out: the
   * free part is used up; unknown: GitHub did not answer.
   */
  level: "ok" | "low" | "out" | "unknown";
  /** The last figure that was known, for a screen to show while GitHub is silent. */
  lastKnown: { used: number; at: string } | null;
  /** When this was learned. */
  at: string;
}

/**
 * What the brain measures about itself, for the HUD's own panel.
 *
 * Every field may be `null`, and a null is shown as "not measured" rather than
 * as a zero. That is the same rule the self checks follow: a reading that could
 * not be taken is no opinion, never a number somebody might believe.
 */
export interface BrainMetrics {
  /** Resident memory of the brain process. */
  rssBytes: number | null;
  /** CPU since the previous sample, as a share of one core. Null on the first. */
  cpuShare: number | null;
  /** How long this process has been up. */
  uptimeMs: number | null;
  /** Share of the filesystem holding the database that is in use. */
  diskUsed: number | null;
}

/** Stages the HUD shows while a turn is being handled. */
export type PipelineStage = "stt" | "llm" | "tool" | "memory" | "tts";

/** A model the screen can switch JARVIS to: its id, and what the screen calls it. */
export interface ModelOption {
  id: string;
  label: string;
}

export type WsMessage = ClientMessage | ServerMessage;

const GONE_REASONS: readonly DisplayGone[] = [
  "closed",
  "timeout",
  "next-turn",
  "replaced",
  "aged-out",
];

/** The longest line a page may hand a pack action: a session's name, not a message. */
export const PACK_TEXT_MAX = 80;

/**
 * One typed line as a pack action may receive it, or null.
 *
 * Control and format characters are refused rather than stripped: a line
 * break or a bidi override in a name is not a typo the screen made, and
 * quietly removing it would store something other than what was sent.
 */
export function packText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(raw)) return null;
  const line = raw.replace(/\p{Zs}+/gu, " ").trim();
  return line.length >= 1 && line.length <= PACK_TEXT_MAX ? line : null;
}

/** Narrows unknown JSON to a ClientMessage. */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;

  if (value["kind"] === "utterance") {
    const { text, turnId } = value;
    if (typeof text !== "string" || typeof turnId !== "string") return null;
    if (text.trim() === "" || turnId === "") return null;
    return { kind: "utterance", text, turnId };
  }

  if (value["kind"] === "say") {
    const { text, turnId, lang } = value;
    if (typeof text !== "string" || typeof turnId !== "string") return null;
    if (text.trim() === "" || turnId === "") return null;
    if (lang !== undefined && lang !== "nl" && lang !== "en") return null;
    return lang === undefined
      ? { kind: "say", text, turnId }
      : { kind: "say", text, turnId, lang };
  }

  if (value["kind"] === "set_lang") {
    const { lang } = value;
    if (lang !== "nl" && lang !== "en") return null;
    return { kind: "set_lang", lang };
  }

  if (value["kind"] === "set_model") {
    const { model } = value;
    // An id, never text: whether it is one the brain offers is the brain's call.
    if (typeof model !== "string" || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(model)) return null;
    return { kind: "set_model", model };
  }

  if (value["kind"] === "session_lang") {
    const { lang } = value;
    if (lang !== null && lang !== "nl" && lang !== "en") return null;
    return { kind: "session_lang", lang };
  }

  if (value["kind"] === "listen_start") return { kind: "listen_start" };
  if (value["kind"] === "listen_stop") return { kind: "listen_stop" };

  if (value["kind"] === "listen_audio") {
    const { data } = value;
    if (typeof data !== "string" || data === "") return null;
    return { kind: "listen_audio", data };
  }

  if (value["kind"] === "cancel") {
    const { turnId } = value;
    if (typeof turnId !== "string" || turnId === "") return null;
    return { kind: "cancel", turnId };
  }

  if (value["kind"] === "display_closed") {
    const { id, reason } = value;
    if (typeof id !== "string" || id === "") return null;
    if (!GONE_REASONS.includes(reason as DisplayGone)) return null;
    return { kind: "display_closed", id, reason: reason as DisplayGone };
  }

  if (value["kind"] === "pack_action") {
    const { requestId, pack, action, id, text } = value;
    // Names and ids, and short ones: this is a request to do something named.
    // The one exception is a single typed line, and core only ever hands it to
    // an action a pack declared as taking one (`PackLive.textActions`).
    const word = /^[a-z0-9][a-z0-9_-]{0,63}$/;
    if (typeof requestId !== "string" || requestId === "" || requestId.length > 64) return null;
    if (typeof pack !== "string" || !word.test(pack)) return null;
    if (typeof action !== "string" || !word.test(action)) return null;
    if (typeof id !== "string" || !/^[\w-]{1,80}$/.test(id)) return null;
    if (text === undefined) return { kind: "pack_action", requestId, pack, action, id };
    const line = packText(text);
    if (line === null) return null;
    return { kind: "pack_action", requestId, pack, action, id, text: line };
  }

  return null;
}
