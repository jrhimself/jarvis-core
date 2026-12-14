/**
 * Watching over a job that was handed to a runner elsewhere.
 *
 * Delegation used to be one-way: the job left, and the slot it went into stayed
 * open until somebody noticed. Two slots and a machine that stays up for weeks
 * means the second job has nowhere to go, and the reason is a window nobody
 * closed a fortnight ago.
 *
 * Closing every quiet pane is the wrong fix. A runner is handed the work JARVIS
 * judged too big to do here, which is exactly the work that stops halfway to ask
 * something only the owner can answer -- a design choice, a name, whether the
 * awkward case is worth the code. A pane that has gone quiet is that question
 * just as often as it is a finished job, and the two look identical from the
 * outside.
 *
 * So the far side reports, and the judgement happens here: the instruction that
 * was given is on this side, and only something holding both can tell an ending
 * from a question. Nobody sits at a runner's keyboard, so nothing is left for
 * somebody to come along and close: once the judgement is that a job is over,
 * the slot is closed.
 *
 * A question is JARVIS' first. He knows what was asked, what the owner told him
 * over the months, and what any careful developer would decide without asking;
 * most of what a runner stops on is one of those. What he answers is typed into
 * the pane, and the owner is told afterwards. What is the owner's to decide --
 * taste, money, access, anything that cannot be undone -- or what JARVIS is not
 * sure of goes to the owner, and a reply to that message goes back into the
 * pane. A runner that keeps asking is not answered forever: after a handful of
 * answers, or the same question twice, the owner hears of it instead.
 *
 * A runner that goes quiet without reporting -- stuck on a prompt, or gone --
 * is looked in on from this side, so a job cannot disappear unnoticed.
 *
 * A look that finds the same screen as the last one says nothing new, and used
 * to end there: the screen was judged once and never again, so a pane that had
 * stopped moving altogether was the one state nobody ever heard about. It is
 * also the state worth hearing about. A runner at work redraws its own line
 * every second -- elapsed time, tokens, the file it is reading -- so a pane that
 * is byte for byte what it was two hours ago is not working: it is waiting
 * for something it will not get, or its session is dead with the window still
 * up. Such a slot is closed and the owner told so -- unless the thing it waits
 * for is the owner's own answer to a question it asked, which is worth waiting
 * for however long it takes.
 *
 * An ending closes the slot by itself. Slots are opened on demand, so one left
 * standing is not a window somebody might still be looking at -- it is the next
 * job's place. Whether the runner wrote its own `DONE:` line, which its brief
 * asks it to end every turn with, decides only what the job's record says: a
 * declared ending is finished work, one the model read as "definitively stuck"
 * is closed with the model's words. Closing loses no work that matters: what a
 * runner never pushed is the far side's to keep, and it does.
 *
 * A runner can also stop because the account behind it has run out. That is
 * neither an ending nor a question and must not be judged as either: the slot
 * is held, the owner is told once, and the runner is told to carry on at every
 * look until it does.
 */

import { query } from "@anthropic-ai/claude-agent-sdk";

import type { Closed } from "@jarvis/shared";

import { forgetRunner, noteRunner } from "./board.js";
import { capitalised } from "./callsigns.js";
import { escapeHtml } from "./notify.js";
import { loadConfig, ownerName } from "../config.js";
import { coreBlock, recallFacts } from "../memory/tools.js";
import { recordUsage } from "../memory/usage.js";
import type { MemoryStore } from "../memory/store.js";
import type { Sender } from "../proactive/suggest.js";
import type { Press } from "../telegram.js";

/** What the far side sends when a delegated runner falls quiet. */
export interface RunnerReport {
  slot: number;
  /**
   * The far side's name for the job, when it sends one. It travels in the Close
   * button, so a press closes this job and never a later one in the same slot.
   */
  job?: string;
  /** The job's call sign, when this process handed it on. */
  name?: string;
  /** The brief the runner was started with. */
  task: string;
  /** The last screen of its pane. */
  tail: string;
}

/** What the last screen of a runner turned out to mean. */
export type Verdict =
  | { state: "done"; summary: string }
  | { state: "asking"; question: string }
  | { state: "working" };

/** The prefix that marks a press as belonging to this feature. */
const TAG = "runner";

/** Longest a judgement may take before the report is dropped. */
const JUDGE_TIMEOUT_MS = 90_000;

/** Cut off the pane before it reaches the model; the ending is what matters. */
const TAIL_CHARS = 6000;

const instructions = (owner: string) =>
  `You supervise a Claude runner doing a job for JARVIS on another machine.
You get the brief it was started with and the last screen of its terminal.

Answer with exactly one line, in one of these three forms:

DONE: <in one sentence, what is there now>
QUESTION: <in one sentence, what it needs from ${owner}>
WORKING

Choose DONE only when the work is finished or definitively stuck. Choose QUESTION
when it is waiting for a choice, an approval or information only ${owner} has.
Choose WORKING for everything in between, including when you are not sure -- a
runner that is still going must not be closed.`;

/** The line that ends a runner's turn, in the words its brief asks for or the older ones. */
const DONE_LINE = /^(?:DONE|KLAAR)\s*:\s*(.+)$/i;
const QUESTION_LINE = /^(?:QUESTION|VRAAG)\s*:\s*(.+)$/i;

/**
 * Claude's own words when the account behind a runner has run out: "You've hit
 * your limit", "...your session limit", "Usage limit reached", with the time it
 * resets after them. Read from the strings in the CLI rather than guessed, and
 * kept loose on the words in between, because they change between versions.
 */
const LIMIT_LINE =
  /you(?:'|’)ve hit your (?:[\w-]+ )?limit|usage limit reached|(?:session|weekly|5-hour|opus|sonnet|fable) limit reached/i;

/** How far up from the bottom of a pane a limit still counts as the news. */
const LIMIT_WINDOW = 12;

/**
 * The line saying the account ran out, when that is how the pane ends.
 *
 * Only near the bottom: a runner that read about limits an hour ago, or quoted
 * one in a summary, is not out of anything now.
 */
export function hitLimit(tail: string): string | null {
  const lines = tail
    .split("\n")
    .map((l) => l.replace(/^[\s●⏺•*>⎿-]+/u, "").trim())
    .filter((l) => l !== "")
    .slice(-LIMIT_WINDOW);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line !== undefined && LIMIT_LINE.test(line)) return line;
  }
  return null;
}

/**
 * Reads the model's one line back.
 *
 * Anything unrecognised is "working", deliberately. The cost of misreading an
 * ending is a slot that stays open a while longer; the cost of misreading a
 * question is a runner closed with the answer to it still unspoken.
 */
export function readVerdict(answer: string): Verdict {
  const line = answer
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l !== "");
  if (line === undefined) return { state: "working" };

  const done = DONE_LINE.exec(line);
  if (done?.[1] !== undefined) return { state: "done", summary: done[1].trim() };

  const asking = QUESTION_LINE.exec(line);
  if (asking?.[1] !== undefined) return { state: "asking", question: asking[1].trim() };

  return { state: "working" };
}

/** The last of a pane, short enough to send. */
function excerpt(text: string): string {
  const trimmed = text.trimEnd();
  return trimmed.length <= TAIL_CHARS ? trimmed : `…${trimmed.slice(-TAIL_CHARS)}`;
}

/** One model call without tools, and the text it answered. */
async function oneAnswer(store: MemoryStore, model: string, systemPrompt: string, prompt: string): Promise<string> {
  let answer = "";
  for await (const message of query({
    prompt,
    options: { model, systemPrompt, tools: [], allowedTools: [], settingSources: [], maxTurns: 1 },
  })) {
    recordUsage(store, message, "supervise");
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

/** The brief and the screen, as every prompt about one runner starts. */
function situation(report: RunnerReport): string[] {
  return [
    `Brief runner ${report.slot} was started with:`,
    report.task.trim(),
    "",
    "Last screen of its terminal:",
    excerpt(report.tail),
  ];
}

/** Asks the model what it is looking at. */
export async function judge(store: MemoryStore, report: RunnerReport): Promise<Verdict> {
  const answer = await oneAnswer(
    store,
    "sonnet",
    instructions(ownerName(loadConfig())),
    situation(report).join("\n"),
  );
  return readVerdict(answer);
}

/** What JARVIS makes of a runner's question: an answer of his own, or one for the owner. */
export type Consideration = { answer: string } | { ask: string };

/** Questions of one job JARVIS answers himself before the owner hears of the next one. */
export const OWN_ANSWERS_PER_JOB = 5;

/** Longest JARVIS may think about a question before it goes to the owner as it is. */
const CONSIDER_TIMEOUT_MS = 120_000;

const answerInstructions = (owner: string, known: string) =>
  `You are JARVIS, ${owner}'s assistant. A Claude runner doing a job for you on another
machine stopped to ask a question. Answer it yourself whenever you can, so that ${owner}
is only asked what is his to decide.

Answer it yourself when the answer follows from the brief, from what you know below, or
from the judgement a careful senior developer makes without asking: naming, structure,
which of two sound approaches, whether to run the tests, where to look, what to try next
after a failure, whether to go on with the plan it proposed when the plan fits the brief.

Leave it to ${owner} when it is his to decide: a matter of taste he has not stated, money,
credentials or access, anything that deletes something or cannot be undone, anything
outside what the brief asked for -- or when you are not sure what he would want. A guess
at his wishes is worse than a question.

Answer with exactly one of these, and nothing before it:

ANSWER: <your answer, addressed to the runner, complete enough to act on>
ASK: <the question for ${owner}, in one sentence he can answer without seeing the screen>` +
  (known === "" ? "" : `\n\nWhat you know:\n${known}`);

/**
 * Reads JARVIS' decision back.
 *
 * Anything that is not a clear answer goes to the owner with the runner's own
 * question: an answer typed into a pane is acted on, and one that was really a
 * hedge would be acted on just the same.
 */
export function readConsideration(text: string, question: string): Consideration {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^\s*(ANSWER|ASK)\s*:/i.test(line));
  if (start === -1) return { ask: question };
  const head = lines[start] ?? "";
  const rest = [head.replace(/^\s*(ANSWER|ASK)\s*:\s*/i, ""), ...lines.slice(start + 1)].join("\n").trim();
  if (rest === "") return { ask: question };
  if (/^\s*ANSWER/i.test(head)) return { answer: rest };
  return { ask: rest.split("\n")[0]?.trim() || question };
}

/** What JARVIS knows that could bear on the question: the core facts and a few recalled ones. */
async function known(store: MemoryStore, question: string): Promise<string> {
  const lines = [coreBlock(store)];
  try {
    const recalled = await recallFacts(store, question, 6);
    lines.push(...recalled.map((fact) => `- ${fact.subject}: ${fact.body}`));
  } catch (error) {
    // Recall is a help, not a requirement; the core facts are already there.
    console.warn("runners: could not recall facts for a question:", error);
  }
  return lines.filter((line) => line.trim() !== "").join("\n");
}

/** Makes up JARVIS' mind about a runner's question, on the stronger model when there is one. */
export async function consider(
  store: MemoryStore,
  report: RunnerReport,
  question: string,
): Promise<Consideration> {
  const config = loadConfig();
  const model = config.escalateModel !== "" ? config.escalateModel : config.model;
  const answer = await Promise.race([
    (async () =>
      oneAnswer(
        store,
        model,
        answerInstructions(ownerName(config), await known(store, question)),
        [...situation(report), "", `The question: ${question}`].join("\n"),
      ))(),
    new Promise<string>((resolve) => setTimeout(() => resolve(""), CONSIDER_TIMEOUT_MS).unref()),
  ]);
  return readConsideration(answer, question);
}

/** The message that offers to close a slot. */
export function doneMessage(report: RunnerReport, summary: string): string {
  return [
    `<b>${escapeHtml(who(report.slot, report.name))} is done</b>`,
    "",
    escapeHtml(summary),
    "",
    `<i>${escapeHtml(firstLine(report.task))}</i>`,
  ].join("\n");
}

/** The message that passes on what the runner wants to know. */
export function questionMessage(
  report: RunnerReport,
  question: string,
  why = "",
  replyable = false,
): string {
  return [
    `<b>${escapeHtml(who(report.slot, report.name))} is waiting for you</b>`,
    "",
    escapeHtml(question),
    ...(why === "" ? [] : ["", `<i>${escapeHtml(why)}</i>`]),
    ...(replyable ? ["", "Reply to this message and I will pass your answer on."] : []),
    "",
    `<i>${escapeHtml(firstLine(report.task))}</i>`,
  ].join("\n");
}

/** The message that says JARVIS answered a runner himself, and what. */
export function answeredMessage(report: RunnerReport, question: string, answer: string): string {
  return [
    `<b>${escapeHtml(who(report.slot, report.name))} asked, and I answered</b>`,
    "",
    `<b>Q</b> ${escapeHtml(question)}`,
    `<b>A</b> ${escapeHtml(answer)}`,
    "",
    `<i>${escapeHtml(firstLine(report.task))}</i>`,
  ].join("\n");
}

/** The message that says a runner went away without finishing. */
export function goneMessage(slot: number, task: string, name?: string | null): string {
  return [
    `<b>${escapeHtml(who(slot, name))} stopped</b>`,
    "",
    "It ended without saying the job was done.",
    "",
    `<i>${escapeHtml(firstLine(task))}</i>`,
  ].join("\n");
}

/** The message that says a runner's account ran out, and what happens next. */
export function limitMessage(report: RunnerReport, line: string): string {
  return [
    `<b>${escapeHtml(who(report.slot, report.name))} has hit its usage limit</b>`,
    "",
    escapeHtml(line),
    "",
    "I will keep its slot and tell it to carry on once the limit resets.",
    "",
    `<i>${escapeHtml(firstLine(report.task))}</i>`,
  ].join("\n");
}

/** The message that says a runner that stood still was closed. */
export function stalledClosedMessage(
  slot: number,
  task: string,
  stillFor: number,
  name?: string | null,
): string {
  return [
    `<b>${escapeHtml(who(slot, name))} stopped moving, so I closed it</b>`,
    "",
    `Its screen had not changed in ${howLong(stillFor)} and it was not waiting for you.`,
    "",
    `<i>${escapeHtml(firstLine(task))}</i>`,
  ].join("\n");
}

/**
 * What a runner is called at the start of a message: its job's call sign, or
 * its slot for a job this process did not hand on.
 */
function who(slot: number, name?: string | null): string {
  const sign = name?.trim();
  return sign ? capitalised(sign) : `Runner ${slot}`;
}

/** The opening line of a brief, as a reminder of which job this was. */
function firstLine(task: string): string {
  return (
    task
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l !== "") ?? ""
  );
}

/** The most Telegram carries back from a button. */
const MAX_BUTTON_DATA = 64;

/**
 * The two answers to "it is finished", in the order they are shown.
 *
 * Close names the job as well as the slot, so a press closes that job and
 * nothing that has borrowed the slot since.
 */
export function buttonsFor(slot: number, job?: string | null): { text: string; data: string }[] {
  const named = `${TAG}:close:${slot}:${job ?? ""}`;
  const close = job && !job.includes(":") && named.length <= MAX_BUTTON_DATA ? named : `${TAG}:close:${slot}`;
  return [
    { text: "Close", data: close },
    { text: "Keep open", data: `${TAG}:keep:${slot}` },
  ];
}

/** A press on one of those buttons, or null when it belongs to something else. */
export function pressed(
  data: string,
): { action: "close" | "keep"; slot: number; job?: string } | null {
  const [tag, action, rawSlot, job] = data.split(":");
  if (tag !== TAG || rawSlot === undefined) return null;
  if (action !== "close" && action !== "keep") return null;
  // Digits rather than Number(): an empty tail parses as zero, which is a slot
  // number, and a button that closes "slot 0" would eventually find one.
  if (!/^\d+$/.test(rawSlot)) return null;
  return { action, slot: Number(rawSlot), ...(job ? { job } : {}) };
}

/** What a message becomes once it has been answered. */
export function settled(body: string, closed: boolean, detail = ""): string {
  const note = closed ? "Slot closed." : "Kept open.";
  return noted(body, detail === "" ? note : `${note} ${detail}`);
}

/** A message with a line added under it. */
function noted(body: string, note: string): string {
  return `${body}\n\n<i>${escapeHtml(note)}</i>`;
}

/**
 * Whether the runner declared itself finished, in its own words.
 *
 * The last `DONE:` or `QUESTION:` line on the screen decides (`KLAAR:` and
 * `VRAAG:` from older briefs count too). The brief itself
 * mentions both words, quoted and with a placeholder after them, and can still
 * be on screen for a short job; a line has to start with the word, after the
 * bullet the terminal draws, to count as the runner speaking.
 */
export function declaredDone(tail: string): boolean {
  let last: "done" | "asking" | null = null;
  for (const raw of tail.split("\n")) {
    const line = raw.replace(/^[\s●⏺•*>-]+/u, "");
    if (line.includes("<")) continue;
    if (DONE_LINE.test(line)) last = "done";
    else if (QUESTION_LINE.test(line)) last = "asking";
  }
  return last === "done";
}

/** Closes a slot over the delegate seam. */
export type CloseSlot = (slot: number, job?: string) => Promise<Closed>;

/** Types a message into a slot's runner over the delegate seam. */
export type ReplySlot = (slot: number, text: string) => Promise<Closed>;

/** What the supervisor can do beyond closing a slot, each optional. */
export interface RunnerSeam {
  reply?: ReplySlot;
  /** JARVIS' own answer to a question; a model call, replaced in tests. */
  consider?: (report: RunnerReport, question: string) => Promise<Consideration>;
  /** Told when a runner declared its job done, so the job's record can say so. */
  finished?: (slot: number, summary: string) => void;
  /**
   * Told when a slot was closed on the model's reading alone, without the
   * runner's own `DONE:`, so the job's record ends too rather than being found
   * later as a runner that vanished.
   */
  closed?: (slot: number, summary: string) => void;
}

/** What one job's questions have cost so far. */
interface Asking {
  answered: number;
  last: string;
}

const asking = new Map<number, Asking>();

/** Questions that went to the owner, by chat and message, so a reply finds its runner. */
const withOwner = new Map<string, { slot: number; name?: string }>();

const messageKey = (chatId: string, messageId: number) => `${chatId}:${messageId}`;

const same = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** Drops what was kept about a slot, once its job is over. */
export function forget(slot: number): void {
  asking.delete(slot);
  lastHeard.delete(slot);
  lastScreen.delete(slot);
  stillSince.delete(slot);
  toldStalled.delete(slot);
  limited.delete(slot);
  for (const [key, held] of withOwner) if (held.slot === slot) withOwner.delete(key);
  forgetRunner(slot);
}

/**
 * A runner's question: answered by JARVIS when he can and may, passed to the owner otherwise.
 *
 * Split from `actOn` so the brakes -- a count per job, and a question that comes
 * back after it was answered -- can be exercised without a model.
 */
export async function onQuestion(
  bot: Sender,
  chatId: string,
  report: RunnerReport,
  question: string,
  seam: RunnerSeam = {},
): Promise<void> {
  const job = asking.get(report.slot) ?? { answered: 0, last: "" };
  asking.set(report.slot, job);
  const repeated = job.last !== "" && same(job.last, question);
  job.last = question;

  let toOwner = question;
  let why = "";
  if (seam.reply !== undefined && seam.consider !== undefined) {
    if (repeated) {
      why = "It asked this before, and my answer did not settle it.";
    } else if (job.answered >= OWN_ANSWERS_PER_JOB) {
      why = `I have answered ${job.answered} of its questions already; this one is yours.`;
    } else {
      const mind = await seam.consider(report, question);
      if ("answer" in mind) {
        const sent = await seam.reply(report.slot, mind.answer);
        if (sent.ok) {
          job.answered += 1;
          // Answered, so working again: nothing on the screen waits for the owner.
          noteRunner(report.slot, { state: "working", at: Date.now() });
          await bot.send(chatId, answeredMessage(report, question, mind.answer));
          return;
        }
        console.error(`runners: could not answer slot ${report.slot}: ${sent.error}`);
        why = `I had an answer, but could not pass it on: ${sent.error}`;
      } else {
        toOwner = mind.ask;
      }
    }
  }

  // On the screen before it is said: the board, and the orbit with it, is where
  // the owner sees which session waits for him, and only this one does.
  noteRunner(report.slot, { state: "asking", text: toOwner, at: Date.now() });
  const replyable = seam.reply !== undefined;
  const messageId = await bot.send(chatId, questionMessage(report, toOwner, why, replyable));
  if (messageId !== null && replyable) {
    withOwner.set(messageKey(chatId, messageId), { slot: report.slot, ...(report.name ? { name: report.name } : {}) });
  }
}

/**
 * The owner's reply to a runner's question, typed into that runner.
 *
 * False when the message was not a reply to one, so it goes on to the chat
 * like anything else he types.
 */
export async function handleRunnerReply(
  bot: Pick<Sender, "send">,
  reply: ReplySlot | undefined,
  said: { chatId: string; text: string; replyTo?: number },
): Promise<boolean> {
  if (said.replyTo === undefined || reply === undefined) return false;
  const key = messageKey(said.chatId, said.replyTo);
  const held = withOwner.get(key);
  if (held === undefined) return false;

  const name = who(held.slot, held.name);
  const sent = await reply(held.slot, said.text);
  if (sent.ok) {
    withOwner.delete(key);
    await bot.send(said.chatId, `Passed on to ${escapeHtml(name)}.`);
  } else {
    await bot.send(said.chatId, `${escapeHtml(name)} did not take it: ${escapeHtml(sent.error)}`);
  }
  return true;
}

/** How long a delegated runner may stay silent before it is looked in on. */
export const QUIET_MS = 30 * 60_000;

/**
 * How long a screen may stand perfectly still before the owner hears of it.
 *
 * Long enough that no ordinary wait reaches it -- a dependency install, a slow
 * test run, a model thinking about a large diff all keep redrawing -- and short
 * enough that a slot is not held for an evening by a prompt nobody answered.
 */
export const STALL_MS = 2 * 3_600_000;

/** When each slot was last heard from, by its own report or by a look. */
const lastHeard = new Map<number, number>();

/** The screen each slot showed at the last look, so an unchanged one is judged once. */
const lastScreen = new Map<number, string>();

/** When each slot's screen last changed, so a standstill can be timed. */
const stillSince = new Map<number, number>();

/** Slots whose current standstill has already been passed on, so it is said once. */
const toldStalled = new Set<number>();

/** Slots whose runner is out of usage, held until it carries on. */
const limited = new Set<number>();

/** What a runner is told when its limit may have reset. */
export const CARRY_ON = "Your usage limit has reset. Carry on with the job where you left off.";

/** Whether a slot's runner is waiting for the owner's answer to a question. */
function waitingOnOwner(slot: number): boolean {
  for (const held of withOwner.values()) if (held.slot === slot) return true;
  return false;
}

/** One job that is with a runner, as the look needs it. */
export interface Watched {
  /**
   * The dev task this is.
   *
   * Carried rather than looked up by slot afterwards, because a slot can have
   * more than one row that still says "delegated": the newest one is the job
   * that is running, and ending a job by its slot ends that one instead of the
   * one that is actually over.
   */
  id: number;
  slot: number;
  /** The instruction it was handed. */
  task: string;
  /** When it was handed on, in epoch milliseconds. */
  since: number;
  /** The far side's name for it, when the far side names its jobs. */
  job?: string | null;
  /** Its call sign, when it has one. */
  name?: string | null;
}

/**
 * Looks in on runners that have been quiet too long, and lets go of the ones that ended.
 *
 * The runner's own Stop hook is the ordinary way to hear from it; this is for
 * the rest. A runner stuck on a prompt never ends a turn and so never reports,
 * and one whose session died reports nothing at all -- both look, from here,
 * exactly like a runner hard at work. A screen that changed is judged like a
 * report; one that has not changed for `STALL_MS` is `stalled`; a job whose
 * slot is not among the busy `slots` any more is `gone`.
 *
 * `running` names the job each slot holds now, where the far side names them.
 * A slot holding a different job than this one is the one case that needs no
 * waiting at all: the work this row is about is over, whatever its screen
 * shows, because the screen is somebody else's.
 */
export async function lookIn(
  watched: readonly Watched[],
  slots: readonly number[],
  running: ReadonlyMap<number, string>,
  tail: (slot: number, lines: number) => Promise<{ ok: true; text: string } | { ok: false; error: string }>,
  report: (report: RunnerReport) => Promise<unknown>,
  gone: (job: Watched, why: "stopped" | "taken") => Promise<void>,
  stalled: (job: Watched, stillFor: number) => Promise<void>,
  now: number,
  nudge?: (slot: number, text: string) => Promise<unknown>,
): Promise<void> {
  for (const job of watched) {
    if (!slots.includes(job.slot)) {
      forget(job.slot);
      await gone(job, "stopped");
      continue;
    }
    // Only a name that disagrees ends a job here. A slot the far side said
    // nothing about is a slot nobody can speak for, and an unnamed job is one
    // handed over before there were names.
    const inSlot = running.get(job.slot);
    if (job.job && inSlot !== undefined && inSlot !== job.job) {
      forget(job.slot);
      await gone(job, "taken");
      continue;
    }
    const heard = Math.max(lastHeard.get(job.slot) ?? 0, job.since);
    if (now - heard < QUIET_MS) continue;

    // Out of usage is neither stuck nor done. It is told to carry on at every
    // look, which costs nothing while the limit holds and is all it needs once
    // the limit has reset, and its screen is never timed as a standstill.
    if (limited.has(job.slot)) {
      lastHeard.set(job.slot, now);
      if (nudge !== undefined) await nudge(job.slot, CARRY_ON);
      continue;
    }

    const read = await tail(job.slot, 120);
    if (!read.ok) {
      if (/not running/i.test(read.error)) {
        forget(job.slot);
        await gone(job, "stopped");
      }
      continue;
    }
    lastHeard.set(job.slot, now);

    if (lastScreen.get(job.slot) !== read.text) {
      lastScreen.set(job.slot, read.text);
      stillSince.set(job.slot, now);
      toldStalled.delete(job.slot);
      await report({
        slot: job.slot,
        task: job.task,
        tail: read.text,
        ...(job.job ? { job: job.job } : {}),
        ...(job.name ? { name: job.name } : {}),
      });
      continue;
    }

    // The same screen twice. Timed from when it was first seen, not from the
    // job's start: a runner that worked for a day and then stopped has stopped
    // for however long it has stopped, and the day before it is not the news.
    const still = stillSince.get(job.slot) ?? now;
    if (now - still < STALL_MS || toldStalled.has(job.slot)) continue;
    toldStalled.add(job.slot);
    await stalled(job, now - still);
  }
}

/** A span of time as a sentence says it. */
function howLong(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 90) return minutes === 1 ? "a minute" : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "an hour" : `${hours} hours`;
}

/** The message that says a runner's screen has stopped moving. */
export function stalledMessage(
  slot: number,
  task: string,
  stillFor: number,
  replyable = false,
  name?: string | null,
): string {
  return [
    `<b>${escapeHtml(who(slot, name))} has stopped moving</b>`,
    "",
    `Its screen has not changed in ${howLong(stillFor)}. It is waiting for something, or it is gone.`,
    ...(replyable ? ["", "Reply to this message and I will type your answer into it."] : []),
    "",
    `<i>${escapeHtml(firstLine(task))}</i>`,
  ].join("\n");
}

/**
 * Passes a standstill on to the owner, with the two ways out of it.
 *
 * Only for a slot that would not close by itself (`onStalled`): an answer to
 * type in, or another try at giving the slot back, both one tap away.
 */
export async function sayStalled(
  bot: Sender,
  chatId: string,
  job: Watched,
  stillFor: number,
  seam: RunnerSeam = {},
): Promise<void> {
  if (chatId === "") return;
  const replyable = seam.reply !== undefined;
  noteRunner(job.slot, { state: "stalled", text: `no change in ${howLong(stillFor)}`, at: Date.now() });
  const body = stalledMessage(job.slot, job.task, stillFor, replyable, job.name);
  const messageId = await bot.send(chatId, body, buttonsFor(job.slot, job.job));
  if (messageId === null) return;
  offered.set(job.slot, { chatId, messageId, body });
  if (replyable) {
    withOwner.set(messageKey(chatId, messageId), { slot: job.slot, ...(job.name ? { name: job.name } : {}) });
  }
}

/** What a standstill came to. */
export type Standstill = "closed" | "waiting" | "offered";

/**
 * Deals with a runner whose screen has stopped moving.
 *
 * Nobody is at its keyboard, so a pane that stands still is waiting for
 * something it will not get, or its session is dead: either way the slot is the
 * next job's, and it is closed. The one wait that is not hopeless is the owner's
 * answer to a question JARVIS passed on to him, and that is left standing. A
 * slot that will not close falls back to the message with the buttons, so the
 * owner can try.
 */
export async function onStalled(
  bot: Sender,
  chatId: string,
  job: Watched,
  stillFor: number,
  close: CloseSlot,
  seam: RunnerSeam = {},
): Promise<Standstill> {
  if (waitingOnOwner(job.slot)) return "waiting";
  const result = await close(job.slot, job.job ?? undefined);
  if (result.ok) {
    offered.delete(job.slot);
    forget(job.slot);
    if (chatId !== "") await bot.send(chatId, stalledClosedMessage(job.slot, job.task, stillFor, job.name));
    return "closed";
  }
  console.error(`runners: could not close stalled slot ${job.slot}: ${result.error}`);
  await sayStalled(bot, chatId, job, stillFor, seam);
  return "offered";
}

/**
 * Says what a verdict means, and closes the slot when the job is over.
 *
 * Split from `supervise` so what happens after a judgement can be exercised
 * without a model: a job that is over is closed and the message says so, and
 * only a slot that will not close gets the buttons.
 */
export async function actOn(
  bot: Sender,
  chatId: string,
  report: RunnerReport,
  verdict: Verdict,
  close?: CloseSlot,
  seam: RunnerSeam = {},
): Promise<void> {
  if (verdict.state === "asking") {
    await onQuestion(bot, chatId, report, verdict.question, seam);
    return;
  }
  if (verdict.state !== "done") return;

  const body = doneMessage(report, verdict.summary);
  const declared = declaredDone(report.tail);
  if (declared) seam.finished?.(report.slot, verdict.summary);
  if (close !== undefined) {
    const result = await close(report.slot, report.job);
    if (result.ok) {
      if (!declared) seam.closed?.(report.slot, verdict.summary);
      offered.delete(report.slot);
      forget(report.slot);
      await bot.send(
        chatId,
        settled(body, true, declared ? "" : "It ended without saying DONE itself."),
      );
      return;
    }
    console.error(`runners: could not close slot ${report.slot}: ${result.error}`);
  }
  const messageId = await bot.send(chatId, body, buttonsFor(report.slot, report.job));
  if (messageId !== null) offered.set(report.slot, { chatId, messageId, body });
}

/**
 * A runner whose account ran out: its slot is held and the owner told, once.
 *
 * Told once per limit rather than per report, because every "carry on" that
 * meets the same limit ends another turn with the same line.
 */
export async function onLimit(
  bot: Sender,
  chatId: string,
  report: RunnerReport,
  line: string,
): Promise<void> {
  if (limited.has(report.slot)) return;
  limited.add(report.slot);
  noteRunner(report.slot, { state: "stalled", text: "usage limit", at: Date.now() });
  if (chatId !== "") await bot.send(chatId, limitMessage(report, line));
}

/** Slots with a judgement already in flight, so a burst is judged once. */
const judging = new Set<number>();

/** What a delivered offer needs remembered until the button is pressed. */
interface Offer {
  chatId: string;
  messageId: number;
  body: string;
}

const offered = new Map<number, Offer>();

/**
 * Judges one report and says something about it, or nothing.
 *
 * Nothing is the ordinary case: most turns of a long job end with the runner
 * still working, and a message per turn would make the whole feature something
 * to be muted.
 */
export async function supervise(
  store: MemoryStore,
  bot: Sender,
  chatId: string,
  report: RunnerReport,
  close?: CloseSlot,
  seam: RunnerSeam = {},
): Promise<Verdict> {
  if (chatId === "") return { state: "working" };
  lastHeard.set(report.slot, Date.now());

  // Before the model: a pane that ends on the account running out would be read
  // as stuck, and stuck is now closed.
  const limit = hitLimit(report.tail);
  if (limit !== null) {
    await onLimit(bot, chatId, report, limit);
    return { state: "working" };
  }
  limited.delete(report.slot);

  if (judging.has(report.slot)) return { state: "working" };
  judging.add(report.slot);

  try {
    const verdict = await Promise.race([
      judge(store, report),
      new Promise<Verdict>((resolve) =>
        setTimeout(() => resolve({ state: "working" }), JUDGE_TIMEOUT_MS).unref(),
      ),
    ]);

    // On the screen before anything is said about it: the board is where the
    // owner looks to see what a runner is doing. A question is noted where it
    // is decided who answers it (`onQuestion`): one JARVIS answers himself never
    // asks anything of the owner, and must not stand on the screen as if it did.
    if (verdict.state !== "asking") {
      noteRunner(
        report.slot,
        verdict.state === "done"
          ? { state: "done", text: verdict.summary, at: Date.now() }
          : { state: "working", at: Date.now() },
      );
    }
    await actOn(bot, chatId, report, verdict, close, seam);
    return verdict;
  } catch (error) {
    console.error(`runners: could not judge slot ${report.slot}:`, error);
    return { state: "working" };
  } finally {
    judging.delete(report.slot);
  }
}

/**
 * Takes a press and closes the job it was for, or leaves it alone.
 *
 * The slot and the job travel in the button rather than in a table, and the
 * job is what makes a stale button harmless. A slot is reused, so a button
 * that named only the slot closed whatever ran there by the time it was
 * pressed -- once the next job, an hour after the one it was offered for had
 * ended. Now the far side refuses a job that is no longer in the slot, and a
 * button from before buttons named their job closes nothing at all.
 */
export async function handleRunnerPress(
  bot: Sender,
  close: CloseSlot,
  press: Press,
): Promise<boolean> {
  const answer = pressed(press.data);
  if (answer === null) return false;

  // The offer for this very message, not merely for this slot: the slot may
  // have had a newer job, and a newer message, since.
  const held = offered.get(answer.slot);
  const offer = held !== undefined && held.messageId === press.messageId ? held : undefined;
  const body = offer?.body ?? `<b>Runner ${answer.slot}</b>`;

  if (answer.action === "keep") {
    if (offer !== undefined) offered.delete(answer.slot);
    await bot.acknowledge(press.queryId, "Kept open.");
    await bot.settle(press.chatId, press.messageId, settled(body, false));
    return true;
  }

  if (answer.job === undefined) {
    await bot.acknowledge(press.queryId, "Nothing was closed.");
    await bot.settle(
      press.chatId,
      press.messageId,
      noted(body, "Nothing was closed: this button is from before jobs had names, so it cannot tell which job it was for."),
    );
    return true;
  }

  const result = await close(answer.slot, answer.job);
  if (offer !== undefined) offered.delete(answer.slot);
  if (result.ok) forget(answer.slot);
  await bot.acknowledge(press.queryId, result.ok ? "Slot closed." : "That did not work.");
  await bot.settle(
    press.chatId,
    press.messageId,
    settled(body, result.ok, result.ok ? "" : result.error),
  );
  return true;
}
