/**
 * The voice, spoken by ElevenLabs.
 *
 * The connection is a websocket rather than a series of requests because the
 * answer arrives sentence by sentence: text is pushed in as the model produces
 * it, and audio comes back while the rest is still being written. That is the
 * difference between speech starting after two seconds and after five.
 *
 * The API key stays here. Audio is relayed to the browser over our own socket,
 * so the page never holds a credential and never talks to ElevenLabs directly.
 */

import { WebSocket } from "ws";

import type { SpeechLang } from "@jarvis/shared";

import type { Config } from "../config.js";
import type { Balance } from "./balance.js";
import type { Alignment, SpeakingVoice, VoiceHandlers } from "./types.js";

export type { Alignment, VoiceHandlers } from "./types.js";

/**
 * Where a stream opens: the model and the rate are the deployment's
 * (`JARVIS_ELEVENLABS_MODEL`, `JARVIS_ELEVENLABS_RATE`), and the format is raw
 * PCM because it is trivial to schedule gaplessly in a browser; mp3 chunks are
 * not. Pure, so the address can be tested without a socket.
 */
export function streamUrl(config: Config, voice: string, lang: SpeechLang): string {
  const model = config.elevenLabsModel;
  // Only the v2.5 models take a language to hold to; the others answer the
  // parameter with an error and read the language they are given anyway.
  const pinned = forcesLanguage(model) ? `&language_code=${lang}` : "";
  return (
    // A path segment, and no longer one that only the env file can set.
    `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}/stream-input` +
    `?model_id=${encodeURIComponent(model)}&output_format=pcm_${config.elevenLabsRate}${pinned}`
  );
}

/** Whether a model accepts `language_code`: Flash and Turbo v2.5 do, the rest refuse it. */
export function forcesLanguage(model: string): boolean {
  return /^eleven_(flash|turbo)_v2_5$/.test(model);
}
/** Give up on a silent socket rather than leaving a turn hanging. */
const CONNECT_TIMEOUT_MS = 8000;
/**
 * How often to nudge a connected voice that has nothing to say yet.
 *
 * ElevenLabs closes an idle stream with `input_timeout_exceeded` after twenty
 * seconds, and the socket is opened when the turn starts rather than when the
 * first word exists -- a question that needs a tool call, or a session that has
 * to warm up first, spends longer than that thinking. A space is not speech: it
 * keeps the stream open, costs no credit and produces no audio.
 */
const KEEPALIVE_MS = 10000;

/**
 * One speaking session. Text goes in as it is written, audio comes out.
 */
export class Voice implements SpeakingVoice {
  #socket: WebSocket | null = null;
  #open = false;
  #queue: string[] = [];
  #closed = false;
  #failed = false;
  #keepalive: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: Config,
    private readonly handlers: VoiceHandlers,
    /**
     * One socket pronounces one language: the code is fixed when the stream
     * opens. An English line therefore has to be its own turn, never a fragment
     * glued into a Dutch sentence.
     */
    private readonly lang: SpeechLang = "nl",
    /** Which voice reads it; the deployment's own unless one was asked for. */
    private readonly voice: string = voiceIdFor(config, lang),
  ) {
    this.#connect();
  }

  get failed(): boolean {
    return this.#failed;
  }

  #connect(): void {
    const url = streamUrl(this.config, this.voice, this.lang);

    const socket = new WebSocket(url, {
      headers: { "xi-api-key": this.config.elevenLabsKey },
    });
    this.#socket = socket;

    const timeout = setTimeout(() => {
      if (!this.#open) this.#fail("de stem reageerde niet op tijd");
    }, CONNECT_TIMEOUT_MS);

    socket.on("open", () => {
      clearTimeout(timeout);
      this.#open = true;

      // The opening message sets up the voice; a single space is the documented
      // way to start a stream without speaking anything yet.
      socket.send(
        JSON.stringify({
          text: " ",
          voice_settings: {
            stability: this.config.voiceStability,
            similarity_boost: this.config.voiceSimilarity,
            speed: this.config.voiceSpeed,
          },
          generation_config: {
            // Start generating after a short phrase rather than waiting for a full
            // buffer: latency matters more here than perfectly even prosody.
            chunk_length_schedule: [80, 160, 250, 290],
          },
        }),
      );

      this.handlers.onOpen();
      this.#startKeepalive();

      for (const text of this.#queue) this.#send(text);
      this.#queue = [];
      if (this.#closed) this.#send("");
    });

    socket.on("message", (raw) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const audio = message["audio"];
      if (typeof audio === "string" && audio !== "") {
        // The plain alignment is one entry per character of the text that was
        // sent, which is the text on the transcript. The normalised one is of
        // the text as the voice read it, numbers written out and marks dropped,
        // and its count drifts from the transcript's a little more per sentence.
        this.handlers.onAudio(audio, normaliseAlignment(message["alignment"] ?? message["normalizedAlignment"]));
      }

      if (message["isFinal"] === true) {
        this.handlers.onDone();
        this.#socket?.close();
      }

      const error = message["error"];
      if (typeof error === "string") this.#fail(error);
      // Credit exhaustion arrives as a normal message, not a socket error.
      if (message["code"] === "quota_exceeded") this.#fail("de credits van de stem zijn op");
    });

    socket.on("error", (error) => {
      clearTimeout(timeout);
      this.#fail(error.message);
    });

    socket.on("close", (code) => {
      clearTimeout(timeout);
      if (!this.#failed && code !== 1000 && !this.#closed) {
        this.#fail(`de stem verbrak de verbinding (${code})`);
      }
    });
  }

  #startKeepalive(): void {
    if (this.#keepalive !== null) return;
    this.#keepalive = setInterval(() => {
      if (this.#closed || this.#failed) {
        this.#stopKeepalive();
        return;
      }
      this.#send(" ");
    }, KEEPALIVE_MS);
    // Nothing here should hold the process open on its own.
    this.#keepalive.unref?.();
  }

  #stopKeepalive(): void {
    if (this.#keepalive === null) return;
    clearInterval(this.#keepalive);
    this.#keepalive = null;
  }

  #fail(reason: string): void {
    if (this.#failed) return;
    this.#failed = true;
    this.#stopKeepalive();
    // A voice that gives up is otherwise only visible in the browser, which
    // quietly falls back to the local one: the answer is still spoken, so
    // nothing looks broken while every turn is costing credit for audio nobody
    // hears. Say it here, where the logs are.
    console.warn(`voice: giving up -- ${reason}`);
    this.handlers.onError(reason);
    try {
      this.#socket?.close();
    } catch {
      // already gone
    }
  }

  #send(text: string): void {
    if (this.#socket === null || this.#socket.readyState !== WebSocket.OPEN) return;
    this.#socket.send(JSON.stringify(text === "" ? { text: "" } : { text, try_trigger_generation: true }));
  }

  /** Feeds the next piece of the answer. Safe to call before the socket is up. */
  speak(text: string): void {
    if (this.#failed || this.#closed || text === "") return;
    if (this.#open) this.#send(text);
    else this.#queue.push(text);
  }

  /** No more text is coming. */
  finish(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#stopKeepalive();
    if (this.#open) this.#send("");
  }

  /** Stop now — the turn was cancelled. */
  abort(): void {
    this.#closed = true;
    this.#failed = true;
    this.#stopKeepalive();
    try {
      this.#socket?.close();
    } catch {
      // already gone
    }
  }
}

/** Which voice speaks this language; English gets its own when one is set. */
export function voiceIdFor(config: Config, lang: SpeechLang): string {
  return lang === "en" && config.voiceIdEn !== "" ? config.voiceIdEn : config.voiceId;
}

function normaliseAlignment(value: unknown): Alignment | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const raw = value as Record<string, unknown>;

  const chars = raw["chars"];
  const starts = raw["charStartTimesMs"];
  const durations = raw["charDurationsMs"];

  if (!Array.isArray(chars) || !Array.isArray(starts) || !Array.isArray(durations)) return undefined;
  if (chars.length === 0) return undefined;

  return {
    chars: chars.map(String),
    startMs: starts.map(Number),
    durMs: durations.map(Number),
  };
}

/**
 * The subscription as the voice's meter, or null when it cannot be read.
 *
 * ElevenLabs still calls the fields characters, but they count credits: Flash
 * spends half a credit per character, Multilingual one. The reset comes with the
 * same answer, which is what lets the screen say whether the balance lasts.
 * Pure, so the shape of the answer can be tested without the network.
 */
export function readSubscription(body: unknown): Balance | null {
  if (typeof body !== "object" || body === null) return null;
  const fields = body as Record<string, unknown>;
  const used = fields["character_count"];
  const limit = fields["character_limit"];
  if (typeof used !== "number" || typeof limit !== "number" || !Number.isFinite(used) || !Number.isFinite(limit)) {
    return null;
  }
  const reset = fields["next_character_count_reset_unix"];
  return {
    left: Math.max(0, limit - used),
    limit,
    resetsAt: typeof reset === "number" && reset > 0 ? new Date(reset * 1000) : null,
  };
}

/**
 * The balance this billing period, or null when it cannot be established.
 * A missing key is a balance of nothing, so the voice is not tried at all.
 */
export async function elevenLabsBalance(config: Config): Promise<Balance | null> {
  if (config.elevenLabsKey === "") return { left: 0, limit: null, resetsAt: null };
  try {
    const response = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
      headers: { "xi-api-key": config.elevenLabsKey },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return readSubscription(await response.json());
  } catch {
    return null;
  }
}
