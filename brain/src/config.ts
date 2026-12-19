/**
 * Runtime configuration, read from the environment.
 *
 * Everything has a default that works for local development, so the service can
 * be started without an env file while it is still being built out.
 */

import type { SpeechLang } from "@jarvis/shared";

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { LISTEN_PROVIDERS, VOICE_PROVIDERS, type ListenProvider, type VoiceProvider } from "./voice/types.js";
import { parseAllowedOrigins } from "./ws-guard.js";

/** What the HUD's memory panel may do: nothing, look, or look and change. */
export type MemoryPanelMode = "off" | "read" | "edit";

const MEMORY_PANEL_MODES: readonly MemoryPanelMode[] = ["off", "read", "edit"];

/** The rates ElevenLabs streams raw PCM at. */
const ELEVENLABS_RATES = ["16000", "22050", "24000", "44100"] as const;

/** The languages a deployment can be run in. */
export const SPEECH_LANGS: readonly SpeechLang[] = ["nl", "en"];

/** What JARVIS says in one language without asking the model. */
export interface SpokenLines {
  /**
   * What fills the silence while a slow turn is still fetching.
   *
   * One is picked at random: a turn that needs half a minute is rare enough
   * that a single fixed line would be a tic before it was a courtesy. Empty
   * turns the acknowledgement off.
   */
  thinking: string[];
  /**
   * What is said when a turn was stopped by one of the brakes. Short on
   * purpose: it is an admission, not an explanation.
   */
  stopped: string;
  /**
   * What is said when the plan is spent and the model cannot answer.
   *
   * `{reset}` becomes the time the window opens again, as an hour or a weekday
   * and an hour; the sentence carrying it is dropped when that is not known.
   */
  limit: string;
}

/** The lines a deployment gets without writing any of its own. */
const BUILT_IN_LINES: Record<SpeechLang, SpokenLines> = {
  en: {
    thinking: ["One moment.", "Let me look.", "Bear with me."],
    stopped:
      "I did not get to the bottom of that in one go. Say the word and I will have it looked into.",
    limit:
      "I have reached the limit of my plan and cannot look anything up right now. It opens again at {reset}.",
  },
  nl: {
    thinking: ["Momentje.", "Even kijken.", "Ik zoek het op."],
    stopped: "Dat kreeg ik niet in één keer rond. Zeg het maar, dan laat ik het uitzoeken.",
    limit:
      "Ik zit aan de limiet van mijn plan en kan nu even niets opzoeken. Vanaf {reset} kan het weer.",
  },
};

/**
 * One language's lines, from the environment where it names them.
 *
 * `JARVIS_THINKING_LINES_NL` is the Dutch set, `_EN` the English one. The
 * unsuffixed names are older than the switch: they were written in whatever
 * language the deployment spoke, so they still count for the language it
 * starts in, and for no other -- a Dutch sentence is no fallback for English.
 */
function spokenLinesFor(lang: SpeechLang, starting: SpeechLang): SpokenLines {
  const base = BUILT_IN_LINES[lang];
  const named = (name: string): string | null => {
    const suffixed = `${name}_${lang.toUpperCase()}`;
    if (process.env[suffixed] !== undefined) return suffixed;
    return lang === starting ? name : null;
  };
  const thinking = named("JARVIS_THINKING_LINES");
  const stopped = named("JARVIS_STOPPED_SENTENCE");
  const limit = named("JARVIS_LIMIT_SENTENCE");
  return {
    thinking: thinking === null ? base.thinking : envList(thinking, base.thinking),
    stopped: stopped === null ? base.stopped : envString(stopped, base.stopped),
    limit: limit === null ? base.limit : envString(limit, base.limit),
  };
}

/**
 * How far JARVIS is allowed to go on his own.
 *
 * A ladder, not a set: each rung includes the one before it. `off` is the
 * default and means the proactive side does not exist -- nothing watches,
 * nothing is written, no model is called, and the service behaves exactly as it
 * did before any of this was built. `observe` watches and records but never
 * speaks. `suggest` will offer something when asked or when the HUD is opened.
 * `announce` may interrupt.
 *
 * The rungs exist so the thing can be left running for the two weeks a
 * behavioural baseline needs before it has earned the right to say anything.
 */
export type ProactiveMode = "off" | "observe" | "suggest" | "announce";

const PROACTIVE_MODES: readonly ProactiveMode[] = ["off", "observe", "suggest", "announce"];

/** True when the configured mode is at least this rung of the ladder. */
export function proactiveAtLeast(mode: ProactiveMode, level: ProactiveMode): boolean {
  return PROACTIVE_MODES.indexOf(mode) >= PROACTIVE_MODES.indexOf(level);
}

export interface Config {
  /** Port the HTTPS server listens on. */
  port: number;
  /** Directory holding the TLS certificate and key. */
  certDir: string;
  /** Certificate file name inside certDir. */
  certFile: string;
  /** Private key file name inside certDir. */
  keyFile: string;
  /** Directory served as static content — the HUD. */
  hudDir: string;
  /**
   * Base URL of Home Assistant, empty when not configured yet.
   *
   * Still here although the tools that use it left for a pack of their own: the
   * observation layer is core, and it watches the house whether or not anyone
   * is talking. A pack reads the same two from the environment itself.
   */
  haUrl: string;
  /** Long-lived access token for Home Assistant, empty when not configured yet. */
  haToken: string;
  /**
   * What to call the person this assistant belongs to.
   *
   * Used where a prompt has to name somebody -- the nightly passes over the
   * notes and the conversations, which read better with a name than with a
   * pronoun. Empty falls back to "the user", which works and reads like a
   * manual. The persona is where the name really lives; this is for the prompts
   * the persona does not reach.
   */
  owner: string;
  /**
   * Where a written notice goes through the house: a notify entity.
   *
   * Empty leaves JARVIS with the spoken channel alone, which is a working
   * assistant that says a thing once rather than a broken one. A review link is
   * then never written down, so it is worth setting one of the two written
   * routes on any machine that runs unattended.
   */
  notifyEntity: string;
  /**
   * The service that entity is driven with.
   *
   * `notify.send_message` is the generic one every notify entity answers, and
   * the default for that reason. A deployment whose messaging wants extra
   * arguments -- a parse mode, a topic, a priority -- names its own service here
   * and puts the arguments in `notifyData`.
   */
  notifyService: string;
  /** Extra arguments for that service, as a JSON object. Empty is none. */
  notifyData: Record<string, unknown>;
  /**
   * A written channel that needs no house at all.
   *
   * The other route goes through the house, which is no use to a deployment
   * that has none. This one posts the notice to a URL, which is enough for a
   * bot API, a push service or anything that accepts a webhook. Empty leaves it
   * out of the list.
   */
  notifyWebhook: string;
  /** The body to post. `{{json}}` is the notice as a JSON string, `{{text}}` raw. */
  notifyWebhookBody: string;
  /** Content type for that body. */
  notifyWebhookContentType: string;
  /** Extra request headers, as a JSON object. Empty is none. */
  notifyWebhookHeaders: Record<string, string>;
  /**
   * A bot token, for the one channel that can be answered.
   *
   * The notify routes above are one-way. This one is a chat: findings go out
   * with buttons under them and the press comes back, which is the only way a
   * verdict on a finding ever gets recorded. Empty leaves the whole thing off,
   * detection included in nothing but the log.
   */
  suggestToken: string;
  /** Where suggestions are sent, and the only chat whose answers are taken. */
  suggestChat: string;
  /**
   * A second bot that only ever sends: the results of jobs scheduled with
   * `deliver: digest`. It is never polled, so it answers nobody and takes no
   * orders; a stranger who finds it gets silence. Either empty leaves digest
   * results on the ordinary written channels.
   */
  digestToken: string;
  /** The one chat the digest bot writes to. */
  digestChat: string;
  /**
   * House Ops triage webhook for ripe anomalies.
   *
   * When set, Core POSTs each ripe finding here instead of Telegram. Empty keeps
   * the previous Telegram path so a host without these variables does not go
   * silent. The key is sent as Authorization: Bearer when non-empty.
   */
  houseOpsWebhookUrl: string;
  /** Shared secret for that webhook; empty posts without an Authorization header. */
  houseOpsWebhookKey: string;
  /**
   * Shared secret a delegated runner reports with, empty leaves the door shut.
   *
   * The far side is a shell hook on another machine, so there is no session and
   * no user to authenticate -- one token, compared in constant time, is the
   * whole of it. Without it the report route does not exist at all.
   */
  runnerToken: string;
  /**
   * Shared secret a call watcher reports with, empty leaves the door shut.
   *
   * The watcher runs on the owner's own machine and says one word -- ringing,
   * in a call, or free -- so JARVIS holds what it wanted to say until the call
   * is over. Without a token the route does not exist and nothing is held.
   */
  callToken: string;
  /** Seconds between the end of a call and the first held word. */
  callGraceSeconds: number;
  /**
   * When the credentials this deployment lives on stop working, as
   * `name=YYYY-MM-DD` pairs separated by commas. Empty checks nothing.
   *
   * Some credentials carry no expiry anyone can read back -- a long-lived model
   * token is an opaque string -- so the date is whatever the person who minted
   * it wrote down. Held here as text; the self checks parse it, so a typo is a
   * finding rather than a startup failure.
   */
  credentialExpiry: string;
  /** How many may be sent in a rolling day, before anything is rendered. */
  suggestPerDay: number;
  /** Local hour the quiet window opens; equal to `quietTo` means never quiet. */
  quietFrom: number;
  /** And the local hour it closes again. */
  quietTo: number;
  /** SQLite file holding what JARVIS remembers. */
  memoryPath: string;
  /** Directory the nightly memory backups are written to. */
  backupDir: string;
  /** Directory holding the copy of the owner's own notes the nightly ingest reads. */
  corpusDir: string;
  /** How many backups to keep before the oldest is dropped. */
  backupKeep: number;
  /**
   * Which service speaks: ElevenLabs, or Fish Audio. Listening stays with
   * ElevenLabs either way -- Fish transcribes files, not a live microphone.
   */
  voiceProvider: VoiceProvider;
  /** ElevenLabs API key, empty when neither speaking nor transcribing is configured. */
  elevenLabsKey: string;
  /** Which ElevenLabs voice JARVIS speaks with. */
  voiceId: string;
  /** Voice for English turns; empty means the same voice as the Dutch one. */
  voiceIdEn: string;
  /**
   * Which ElevenLabs model reads. The fastest by default; `eleven_multilingual_v2`
   * sounds best, starts a little later and costs twice the credit per character.
   */
  elevenLabsModel: string;
  /**
   * Samples per second of what ElevenLabs sends: 16000, 22050 and 24000 on any
   * plan, 44100 only from Pro. The HUD plays each turn at the rate it is told.
   */
  elevenLabsRate: number;
  /** Fish Audio API key, empty when Fish is not to speak. */
  fishAudioKey: string;
  /** Fish model: `s2.1-pro-free` costs nothing, `s2.1-pro` is the same model with guarantees. */
  fishModel: string;
  /** Where Fish's live socket is; overridden only by a test or a proxy. */
  fishEndpoint: string;
  /** Which Fish voice reads Dutch; empty leaves Fish's own default. */
  fishVoiceId: string;
  /** Which Fish voice reads English; empty means the Dutch one reads both. */
  fishVoiceIdEn: string;
  /** The Python that runs Piper, with `piper-tts` installed; empty of a venv it is the system one. */
  piperPython: string;
  /** The script that keeps Piper's voices loaded and answers the brain over a pipe. */
  piperServer: string;
  /** Directory holding the voices, as `<name>.onnx` next to `<name>.onnx.json`. */
  piperModels: string;
  /** Which Piper voice reads Dutch. */
  piperVoice: string;
  /** Which Piper voice reads English. */
  piperVoiceEn: string;
  /**
   * Where the published Piper voices are, so that a voice this machine does not
   * have can be fetched when somebody asks for it by name. Empty makes the set
   * of voices exactly what is in `piperModels` and nothing more.
   */
  piperVoicesUrl: string;
  /** Which service listens: ElevenLabs Scribe, or Whisper on this machine. */
  listenProvider: ListenProvider;
  /** The Python that runs Whisper, with `faster-whisper` installed. */
  sttPython: string;
  /** The script that keeps Whisper loaded and answers the brain over a pipe. */
  sttServer: string;
  /** Where Whisper's model is kept; it is downloaded there the first time. */
  sttModels: string;
  /** The Whisper model: `tiny`, `base`, `small`. Bigger hears better and takes longer and more memory. */
  sttModel: string;
  /**
   * The languages a person may speak, which is not the language the assistant answers in: asking in
   * Dutch of an assistant that answers in English is ordinary. With one, that is the language; with
   * several, the model picks, once per utterance.
   */
  sttLanguages: string[];
  /** Whether text appears while the person is still speaking, at the price of the model working all that time. */
  sttPartials: boolean;
  /**
   * How Fish trades the first word against the prosody of the rest.
   *
   * `balanced` starts speaking about a second in; `normal` waits for the whole
   * sentence to be synthesised first -- three seconds on a long one -- and
   * gets the stress and the melody right more often, which on Dutch is the
   * difference that is heard.
   */
  fishLatency: "balanced" | "normal";
  /** Whether Fish expands numbers and dates before reading them. */
  fishNormalize: boolean;
  /** From which percentage of a window the model is told to economise. */
  planWarnPct: number;
  /** How evenly the voice reads: 0 performs, 1 keeps one register. */
  voiceStability: number;
  /** How closely the voice holds to its own timbre. */
  voiceSimilarity: number;
  /** Reading speed, 1 being the voice's own. */
  voiceSpeed: number;
  /**
   * How much the browser colours the voice, 0 to 100.
   *
   * The brain sends the same audio either way; this only says how the HUD plays
   * it, which is why it is served to the page rather than used here.
   */
  voiceTimbre: number;
  /** How much of the memory store the HUD is allowed to see and change. */
  memoryPanel: MemoryPanelMode;
  /**
   * Shared secret for the HUD websocket. Empty leaves clients that send no
   * Origin accepted, which is what a local script has always been.
   *
   * Set, every connection has to present it, as a `token` query parameter or
   * as the first frame. The HUD reads it from `/api/config` and sends the
   * frame; a script has to be given the value. A browser on another origin is
   * refused either way, and that request is not handed the secret.
   */
  wsToken: string;
  /**
   * Browser origins allowed to open `/ws` besides the request's own host.
   *
   * Same-origin is always allowed, including the host a reverse proxy names in
   * `X-Forwarded-Host`. This list is for a page that is genuinely served
   * elsewhere.
   */
  wsAllowedOrigins: readonly string[];
  /** Model every turn opens on. */
  model: string;
  /**
   * Model a turn is raised to once it has run into an error or started
   * building. Empty leaves every turn on `model`, which is what a deployment
   * that has not thought about it should get.
   */
  escalateModel: string;
  /** Model to fall back on when the primary one is overloaded. Empty tries nothing else. */
  fallbackModel: string;
  /**
   * Whether the assistant may search the web and read a page.
   *
   * On, and the only built-in tools that are granted at all. Reading a page
   * needs no credential and no pack, so a deployment that has to switch it on
   * first is one whose assistant says it cannot look anything up while it
   * perfectly well can. Off withdraws both tools, which is the right answer on
   * a machine that is to reach nothing it was not pointed at.
   */
  web: boolean;
  /**
   * Whether the assistant may do things later on its own: reminders, daily
   * checks, watches. On, because a reminder is about the least surprising thing
   * an assistant can be asked for. Off withdraws the tool and stops the clock.
   */
  schedule: boolean;
  /**
   * Whether the assistant may drive a real browser for pages that will not be
   * fetched. Off until switched on, because it needs Chromium on the machine
   * and is the heaviest thing the assistant can start.
   */
  browser: boolean;
  /** Chromium to use instead of the one Playwright installs. Empty uses Playwright's. */
  browserExecutable: string;
  /** Whether Chromium's own sandbox is used. Off only where the machine cannot provide one. */
  browserSandbox: boolean;
  /** How many steps one question may take before the turn is stopped. 0 does not stop it. */
  maxSteps: number;
  /** How long a briefing is repeated from memory rather than fetched again, in hours. 0 keeps none. */
  briefingCacheHours: number;
  /** What one question may cost before the turn is stopped, in dollars. 0 does not stop it. */
  maxTurnUsd: number;
  /**
   * The language a deployment starts in, before anybody has chosen one.
   *
   * Only the starting point: the HUD switches between the languages while the
   * brain runs, and that choice is kept in the deployment's own database rather
   * than here -- see `language.ts`. Whichever language is current decides what
   * the assistant answers in, which voice reads the answer, what the
   * microphone is transcribed as, and which of the lines below are spoken.
   */
  speechLang: SpeechLang;
  /**
   * The lines JARVIS says himself rather than the model, one set per language.
   *
   * Spoken, so each belongs to a language rather than to the program; with the
   * language switchable while the brain runs, every language needs its set
   * ready, not only the one the deployment happened to start in.
   */
  spoken: Record<SpeechLang, SpokenLines>;
  /**
   * How long a turn may work in silence before one of those lines is spoken.
   *
   * The clock starts at the first tool call, not at the question: a turn that
   * reaches for nothing is a turn that is already answering. Zero turns the
   * acknowledgement off.
   */
  thinkingAfterMs: number;
  /** How long a conversation survives without a turn before the agent is dropped. */
  sessionIdleMs: number;
  /** Turns after which the conversation restarts, to bound how big its context gets. */
  sessionMaxTurns: number;
  /** How far JARVIS may go on his own. `off` is the default and changes nothing. */
  proactive: ProactiveMode;
  /** Directory holding runtime state: the database, the backups, the deploy handshake. */
  dataDir: string;
  /**
   * An Anthropic Admin API key, for what the organisation's API keys cost.
   * Empty leaves the Claude meter with the subscription's figures only. Its own
   * name on purpose: anything called ANTHROPIC_* is read by the SDK, and an
   * API key there would switch the assistant from the subscription to per-token
   * billing.
   */
  anthropicAdminKey: string;
  /**
   * A GitHub token that can read the account's billing, for the Actions meter.
   * Fine-grained with only "Plan: read", and kept apart from the
   * self-development token on purpose: that one can write to the repository.
   * Empty leaves the meter out.
   */
  githubBillingToken: string;
  /** The month's free Actions time in dollars: 12 on GitHub Free, 18 on Pro. No endpoint says it. */
  githubActionsIncludedUsd: number;
  /**
   * Read-only credentials for the latest builds and deploys, one per service and
   * each optional. The GitHub one is apart from the two other GitHub tokens for
   * the same reason those are apart: each can do one thing.
   */
  ciGithubToken: string;
  ciAzureOrg: string;
  ciAzureToken: string;
  ciCloudflareToken: string;
  /** Empty asks Cloudflare which accounts the token can see. */
  ciCloudflareAccount: string;
  /** Root of the git checkout the service runs from; where self-development happens. */
  devRepo: string;
  /** Directory the throwaway worktrees are made in. Must be writable by the unit. */
  devWorktrees: string;
  /** owner/name of the repository on GitHub. */
  devGitHubRepo: string;
  /** Fine-grained GitHub token with contents and pull-requests write on that repo.
   *  Empty leaves JARVIS able to write code and push a branch, but not to open a PR. */
  devGitHubToken: string;
}

/**
 * What to call the owner inside a prompt.
 *
 * Falls back to a word rather than to a placeholder: an unset name should
 * produce a prompt that reads like a manual, not one with a hole in it. The
 * persona is where a real name belongs; this covers the prompts the persona
 * does not reach -- the nightly passes, which are written in Dutch because
 * that is the language they read and write in.
 */
export function ownerName(config: Config): string {
  return config.owner === "" ? "the user" : config.owner;
}

/**
 * A JSON object from the environment, or the empty one.
 *
 * A malformed value costs the extra arguments and never the service: a typo in
 * an env file should not be the reason a notice does not go out.
 */
function envObject(name: string): Record<string, unknown> {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return {};

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      console.warn(`${name} must be a JSON object — ignored`);
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch {
    console.warn(`${name} is not valid JSON — ignored`);
    return {};
  }
}

function envString(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

/**
 * A list written as one line, separated by `|`.
 *
 * A pipe rather than a comma because these are sentences, and a sentence with a
 * comma in it is the ordinary case rather than the exception.
 */
/** A yes or a no, in any of the usual spellings. */
function envFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  console.warn(`config: ${name}="${raw}" is not a yes or a no; using ${fallback}`);
  return fallback;
}

function envList(name: string, fallback: string[]): string[] {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const items = value
    .split("|")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  return items;
}

function envPort(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`${name} must be a port number between 1 and 65535, got: ${value}`);
  }
  return parsed;
}

/**
 * A fractional setting, for the knobs that are not whole numbers.
 *
 * Separate from `envNumber`, which insists on integers: a voice stability of
 * 0.9 is not a typo for 9, and rounding it would silently change the voice.
 */
function envDecimal(name: string, fallback: number, min: number, max: number): number {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    console.warn(`${name} must be a number between ${min} and ${max}, got: ${value} -- falling back to ${fallback}`);
    return fallback;
  }
  return parsed;
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    console.warn(`${name} must be a whole number between ${min} and ${max}, got: ${value} — falling back to ${fallback}`);
    return fallback;
  }
  return parsed;
}

/**
 * One of a fixed set of words, or the fallback.
 *
 * A misspelt mode falls back rather than throwing, deliberately: the failure
 * that matters here is a service that will not start because of a typo in an
 * env file, not one that runs with a setting somebody meant to change.
 */
/**
 * A dollar amount, which unlike every other number here is not a whole one.
 *
 * Nonsense is refused rather than rounded: a budget read as 0 would mean "no
 * limit" and a typo would silently remove the brake it was meant to set.
 */
function envMoney(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    console.warn(`${name} must be a positive amount in dollars, got: ${value} — falling back to ${fallback}`);
    return fallback;
  }
  return parsed;
}

function envEnum<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;

  if (!allowed.includes(value as T)) {
    console.warn(
      `${name} must be one of ${allowed.join(", ")}, got: ${value} — falling back to ${fallback}`,
    );
    return fallback;
  }
  return value as T;
}

export function loadConfig(): Config {
  const elevenLabsKey = envString("ELEVENLABS_API_KEY", "");
  const fishAudioKey = envString("FISH_AUDIO_API_KEY", "");
  const speechLang = envEnum("JARVIS_SPEECH_LANG", SPEECH_LANGS, "en");
  return {
    port: envPort("JARVIS_PORT", 443),
    certDir: envString("JARVIS_CERT_DIR", "/etc/jarvis/certs"),
    certFile: envString("JARVIS_CERT_FILE", "jarvis.crt"),
    keyFile: envString("JARVIS_KEY_FILE", "jarvis.key"),
    hudDir: resolve(envString("JARVIS_HUD_DIR", "../hud/public")),
    haUrl: envString("HA_URL", ""),
    haToken: envString("HA_TOKEN", ""),
    owner: envString("JARVIS_OWNER", ""),
    notifyEntity: envString("JARVIS_NOTIFY_ENTITY", ""),
    notifyService: envString("JARVIS_NOTIFY_SERVICE", "notify.send_message"),
    notifyData: envObject("JARVIS_NOTIFY_DATA"),
    notifyWebhook: envString("JARVIS_NOTIFY_WEBHOOK", ""),
    notifyWebhookBody: envString("JARVIS_NOTIFY_WEBHOOK_BODY", '{"text":{{json}}}'),
    notifyWebhookContentType: envString("JARVIS_NOTIFY_WEBHOOK_CONTENT_TYPE", "application/json"),
    notifyWebhookHeaders: envObject("JARVIS_NOTIFY_WEBHOOK_HEADERS") as Record<string, string>,
    suggestToken: envString("JARVIS_TELEGRAM_TOKEN", ""),
    suggestChat: envString("JARVIS_TELEGRAM_CHAT", ""),
    digestToken: envString("JARVIS_DIGEST_TELEGRAM_TOKEN", ""),
    digestChat: envString("JARVIS_DIGEST_TELEGRAM_CHAT", ""),
    houseOpsWebhookUrl: envString("HOUSE_OPS_WEBHOOK_URL", ""),
    houseOpsWebhookKey: envString("HOUSE_OPS_WEBHOOK_KEY", ""),
    runnerToken: envString("JARVIS_RUNNER_TOKEN", ""),
    callToken: envString("JARVIS_CALL_TOKEN", ""),
    callGraceSeconds: envNumber("JARVIS_CALL_GRACE_SECONDS", 10, 0, 600),
    credentialExpiry: envString("JARVIS_CREDENTIAL_EXPIRY", ""),
    suggestPerDay: envNumber("JARVIS_SUGGEST_PER_DAY", 6, 1, 50),
    quietFrom: envNumber("JARVIS_QUIET_FROM", 21, 0, 23),
    quietTo: envNumber("JARVIS_QUIET_TO", 7, 0, 23),
    memoryPath: resolve(envString("JARVIS_MEMORY_PATH", "../data/memory.db")),
    backupDir: resolve(envString("JARVIS_BACKUP_DIR", "../data/backups")),
    corpusDir: resolve(envString("JARVIS_CORPUS_DIR", "../data/corpus")),
    backupKeep: envNumber("JARVIS_BACKUP_KEEP", 14, 1, 365),
    // Unnamed, the provider is whichever key was given; both given, ElevenLabs
    // keeps speaking as it always has, and switching is a deliberate line.
    voiceProvider: envEnum(
      "JARVIS_VOICE_PROVIDER",
      VOICE_PROVIDERS,
      fishAudioKey !== "" && elevenLabsKey === "" ? "fish" : "elevenlabs",
    ),
    elevenLabsKey,
    // Jessica: bright and quick, chosen by ear from the stock voices. She
    // sounds like someone already standing by, which is the whole point.
    voiceId: envString("JARVIS_VOICE_ID", "cgSgspJ2msm6clMCkdW9"),
    // A voice picked for Dutch rarely reads English well, and the other way
    // around. Empty keeps one voice for both, as before.
    voiceIdEn: envString("JARVIS_VOICE_ID_EN", ""),
    elevenLabsModel: envString("JARVIS_ELEVENLABS_MODEL", "eleven_flash_v2_5"),
    // Telephone width unless asked: every rate above it is a choice between
    // bandwidth and sound that the deployment makes, not this file.
    elevenLabsRate: Number(envEnum("JARVIS_ELEVENLABS_RATE", ELEVENLABS_RATES, "16000")),
    fishAudioKey,
    fishModel: envString("JARVIS_FISH_MODEL", "s2.1-pro-free"),
    fishEndpoint: envString("JARVIS_FISH_ENDPOINT", "wss://api.fish.audio/v1/tts/live"),
    fishVoiceId: envString("JARVIS_FISH_VOICE_ID", ""),
    fishVoiceIdEn: envString("JARVIS_FISH_VOICE_ID_EN", ""),
    // Piper is never picked by the keys that happen to be present: it has none,
    // so it speaks only when somebody names it.
    piperPython: envString("JARVIS_PIPER_PYTHON", "python3"),
    piperServer: envString("JARVIS_PIPER_SERVER", fileURLToPath(new URL("../piper/server.py", import.meta.url))),
    piperModels: resolve(envString("JARVIS_PIPER_MODELS", "../data/piper")),
    // Alan reads like a butler; Dutch has no voice of that character. Pim is
    // the one that is understood: a spoken greeting read back by Whisper came
    // out word for word, where MLS came out as noise.
    piperVoice: envString("JARVIS_PIPER_VOICE", "nl_NL-pim-medium"),
    piperVoiceEn: envString("JARVIS_PIPER_VOICE_EN", "en_GB-alan-medium"),
    // The collection the voices themselves were downloaded from, with an index
    // of every published voice and the files each one is. Set so that "speak
    // with Cori" is a download rather than an errand for somebody; a deployment
    // that wants no downloads empties it.
    piperVoicesUrl: envString(
      "JARVIS_PIPER_VOICES_URL",
      "https://huggingface.co/rhasspy/piper-voices/resolve/main/",
    ),
    // Listening is separate from speaking: naming Piper does not move the
    // microphone off ElevenLabs, and the other way around.
    listenProvider: envEnum("JARVIS_LISTEN_PROVIDER", LISTEN_PROVIDERS, "elevenlabs"),
    sttPython: envString("JARVIS_STT_PYTHON", "python3"),
    sttServer: envString("JARVIS_STT_SERVER", fileURLToPath(new URL("../stt/server.py", import.meta.url))),
    sttModels: resolve(envString("JARVIS_STT_MODELS", "../data/stt")),
    // Base is the smallest that reads Dutch well; tiny is fine for English only.
    sttModel: envString("JARVIS_STT_MODEL", "base"),
    sttLanguages: envString("JARVIS_STT_LANGUAGES", "nl,en")
      .split(",")
      .map((language) => language.trim())
      .filter((language) => language !== ""),
    sttPartials: envFlag("JARVIS_STT_PARTIALS", true),
    fishLatency: envEnum("JARVIS_FISH_LATENCY", ["balanced", "normal"] as const, "normal"),
    fishNormalize: envFlag("JARVIS_FISH_NORMALIZE", true),
    planWarnPct: envNumber("JARVIS_PLAN_WARN_PCT", 75, 0, 100),
    // An assistant reading out the temperature is not performing, so the
    // defaults lean towards an even register rather than an expressive one: a
    // voice that acts is a voice that surprises you halfway through a sentence.
    voiceStability: envDecimal("JARVIS_VOICE_STABILITY", 0.4, 0, 1),
    voiceSimilarity: envDecimal("JARVIS_VOICE_SIMILARITY", 0.75, 0, 1),
    voiceSpeed: envDecimal("JARVIS_VOICE_SPEED", 1.0, 0.7, 1.2),
    voiceTimbre: envNumber("JARVIS_VOICE_TIMBRE", 0, 0, 100),
    memoryPanel: envEnum("JARVIS_MEMORY_PANEL", MEMORY_PANEL_MODES, "read"),
    wsToken: envString("JARVIS_WS_TOKEN", ""),
    wsAllowedOrigins: parseAllowedOrigins(process.env["JARVIS_WS_ALLOWED_ORIGINS"]),
    speechLang,
    spoken: { en: spokenLinesFor("en", speechLang), nl: spokenLinesFor("nl", speechLang) },
    model: envString("JARVIS_MODEL", "sonnet"),
    escalateModel: envString("JARVIS_ESCALATE_MODEL", ""),
    fallbackModel: envString("JARVIS_FALLBACK_MODEL", ""),
    web: envFlag("JARVIS_WEB", true),
    schedule: envFlag("JARVIS_SCHEDULE", true),
    browser: envFlag("JARVIS_BROWSER", false),
    browserExecutable: envString("JARVIS_BROWSER_EXECUTABLE", ""),
    browserSandbox: envFlag("JARVIS_BROWSER_SANDBOX", true),
    // Sixteen is roughly twice the longest turn seen in ordinary use, which is
    // the shape a brake should have: invisible until something is wrong.
    maxSteps: envNumber("JARVIS_MAX_STEPS", 16, 0, 200),
    // Two hours: long enough that the second person into the kitchen hears the
    // same morning, short enough that the afternoon gets its own weather.
    briefingCacheHours: envDecimal("JARVIS_BRIEFING_CACHE_HOURS", 2, 0, 24),
    maxTurnUsd: envMoney("JARVIS_MAX_TURN_USD", 0),
    // Long enough that an ordinary question -- one tool, an answer three
    // seconds later -- never hears it, short enough to land before the silence
    // is what he notices.
    thinkingAfterMs: envNumber("JARVIS_THINKING_AFTER_MS", 2000, 0, 30_000),
    sessionIdleMs: envNumber("JARVIS_SESSION_IDLE_MIN", 20, 1, 240) * 60_000,
    sessionMaxTurns: envNumber("JARVIS_SESSION_MAX_TURNS", 30, 2, 500),
    proactive: envEnum("JARVIS_PROACTIVE", PROACTIVE_MODES, "off"),
    dataDir: resolve(envString("JARVIS_DATA_DIR", "../data")),
    anthropicAdminKey: envString("JARVIS_ANTHROPIC_ADMIN_KEY", ""),
    githubBillingToken: envString("JARVIS_GITHUB_BILLING_TOKEN", ""),
    githubActionsIncludedUsd: envMoney("JARVIS_GITHUB_ACTIONS_INCLUDED_USD", 12),
    ciGithubToken: envString("JARVIS_CI_GITHUB_TOKEN", ""),
    ciAzureOrg: envString("JARVIS_CI_AZURE_ORG", ""),
    ciAzureToken: envString("JARVIS_CI_AZURE_TOKEN", ""),
    ciCloudflareToken: envString("JARVIS_CI_CLOUDFLARE_TOKEN", ""),
    ciCloudflareAccount: envString("JARVIS_CI_CLOUDFLARE_ACCOUNT", ""),
    devRepo: resolve(envString("JARVIS_DEV_REPO", "..")),
    devWorktrees: resolve(envString("JARVIS_DEV_WORKTREES", "../../jarvis-dev")),
    devGitHubRepo: envString("JARVIS_GITHUB_REPO", ""),
    devGitHubToken: envString("GITHUB_TOKEN_JARVIS", ""),
  };
}
