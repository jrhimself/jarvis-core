/**
 * What a quiet runner is taken to mean, and what may be done about it.
 *
 * The two properties worth defending are both about restraint. A screen that
 * does not clearly say it is finished must never be read as finished -- the
 * slot on the other side holds work in progress, and closing it throws that
 * away. And a press must only ever close the slot its button named, however
 * stale or malformed the data coming back from Telegram is.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  actOn,
  buttonsFor,
  CARRY_ON,
  declaredDone,
  doneMessage,
  forget,
  goneMessage,
  handleRunnerPress,
  handleRunnerReply,
  hitLimit,
  lookIn,
  onQuestion,
  onStalled,
  OWN_ANSWERS_PER_JOB,
  pressed,
  questionMessage,
  QUIET_MS,
  readConsideration,
  readVerdict,
  sayStalled,
  settled,
  STALL_MS,
  stalledMessage,
  supervise,
} from "../dist/dev/runners.js";
import { readReport } from "../dist/dev/report-endpoint.js";
import type { Press } from "../dist/telegram.js";

test("a finished runner is recognised, with what it left behind", () => {
  const verdict = readVerdict("DONE: the branch is ready with green tests");
  assert.equal(verdict.state, "done");
  assert.equal(
    verdict.state === "done" ? verdict.summary : "",
    "the branch is ready with green tests",
  );
});

test("a question is recognised and carries what is being asked", () => {
  const verdict = readVerdict("QUESTION: should the button go left or right?");
  assert.equal(verdict.state, "asking");
  assert.equal(
    verdict.state === "asking" ? verdict.question : "",
    "should the button go left or right?",
  );
});

test("anything unrecognised leaves the runner alone", () => {
  for (const answer of ["BEZIG", "", "hij is denk ik wel klaar", "KLAAR", "VRAAG:"]) {
    assert.equal(readVerdict(answer).state, "working", `should not act on: ${answer}`);
  }
});

test("the verdict is read from the first line, not from a stray word later", () => {
  assert.equal(readVerdict("BEZIG\nKLAAR: toch niet").state, "working");
});

test("a press names the slot it belongs to", () => {
  assert.deepEqual(pressed("runner:close:4"), { action: "close", slot: 4 });
  assert.deepEqual(pressed("runner:keep:5"), { action: "keep", slot: 5 });
});

test("a press from another feature or an older version is not ours", () => {
  for (const data of ["suggest:right:12", "runner:close:", "runner:sluit:4", "runner", ""]) {
    assert.equal(pressed(data), null, `should not be claimed: ${data}`);
  }
});

test("the buttons offer closing and leaving open, in that order", () => {
  const [close, keep] = buttonsFor(4);
  assert.equal(close?.data, "runner:close:4");
  assert.equal(keep?.data, "runner:keep:4");
});

test("Close names the job it is for, and a press brings the name back", () => {
  const [close] = buttonsFor(11, "slot-11-20261214-125235");
  assert.equal(close?.data, "runner:close:11:slot-11-20261214-125235");
  assert.deepEqual(pressed(close?.data ?? ""), { action: "close", slot: 11, job: "slot-11-20261214-125235" });
  // A name Telegram could not carry back whole is left out rather than cut.
  assert.equal(buttonsFor(11, "x".repeat(80))[0]?.data, "runner:close:11");
  assert.equal(buttonsFor(11, "a:b")[0]?.data, "runner:close:11");
});

test("a runner is named by its call sign wherever it is spoken of", () => {
  const report = { slot: 11, task: "add a tool", tail: "", name: "CYGNUS" };
  assert.match(doneMessage(report, "PR open"), /<b>CYGNUS is done<\/b>/);
  assert.match(questionMessage(report, "which name?"), /<b>CYGNUS is waiting for you<\/b>/);
  assert.match(goneMessage(11, "x", "PERSEUS"), /<b>PERSEUS stopped<\/b>/);
  assert.match(stalledMessage(11, "x", STALL_MS, false, "HYDRA"), /<b>HYDRA has stopped moving<\/b>/);
  // A job from before call signs still says which slot it was in.
  assert.match(doneMessage({ slot: 11, task: "x", tail: "" }, "PR open"), /<b>Runner 11 is done<\/b>/);
});

test("what a runner reports is escaped before it becomes a message", () => {
  const report = { slot: 4, task: "gevraagd: fix <b>x</b>", tail: "" };
  assert.match(doneMessage(report, "klaar met <script>"), /&lt;script&gt;/);
  assert.match(questionMessage(report, "welke <kleur>?"), /&lt;kleur&gt;/);
});

test("a message says afterwards what the press did", () => {
  assert.match(settled("<b>Runner 4</b>", true), /Slot closed/);
  assert.match(settled("<b>Runner 4</b>", false), /Kept open/);
  assert.match(settled("<b>Runner 4</b>", false, "ssh gaf niets terug"), /ssh gaf niets terug/);
});

/** A bot that writes down what it was asked to do instead of doing it. */
function recorder(): {
  bot: {
    send: (chatId: string, html: string) => Promise<number | null>;
    acknowledge: (queryId: string, text: string) => Promise<void>;
    settle: (chatId: string, messageId: number, html: string) => Promise<void>;
  };
  acknowledged: string[];
  settledWith: string[];
} {
  const acknowledged: string[] = [];
  const settledWith: string[] = [];
  return {
    bot: {
      send: async () => 1,
      acknowledge: async (_queryId: string, text: string) => {
        acknowledged.push(text);
      },
      settle: async (_chatId: string, _messageId: number, html: string) => {
        settledWith.push(html);
      },
    },
    acknowledged,
    settledWith,
  };
}

const press = (data: string): Press => ({
  queryId: "q",
  data,
  messageId: 7,
  chatId: "chat",
});

test("pressing close asks the delegate to close that slot", async () => {
  const { bot, acknowledged } = recorder();
  const closedSlots: Array<[number, string | undefined]> = [];

  const handled = await handleRunnerPress(
    bot,
    async (slot, job) => {
      closedSlots.push([slot, job]);
      return { ok: true };
    },
    press("runner:close:5:slot-5-20261214-120000"),
  );

  assert.equal(handled, true);
  assert.deepEqual(closedSlots, [[5, "slot-5-20261214-120000"]]);
  assert.deepEqual(acknowledged, ["Slot closed."]);
});

test("a Close button that does not name its job closes nothing", async () => {
  const { bot, acknowledged, settledWith } = recorder();
  await handleRunnerPress(
    bot,
    async () => assert.fail("a button from before names cannot tell which job it was for"),
    press("runner:close:11"),
  );
  assert.deepEqual(acknowledged, ["Nothing was closed."]);
  assert.match(settledWith[0] ?? "", /before jobs had names/);
});

test("pressing leave open closes nothing", async () => {
  const { bot, settledWith } = recorder();
  let asked = false;

  await handleRunnerPress(
    bot,
    async () => {
      asked = true;
      return { ok: true };
    },
    press("runner:keep:4"),
  );

  assert.equal(asked, false);
  assert.match(settledWith[0] ?? "", /Kept open/);
});

test("a slot that refuses to close says so rather than pretending", async () => {
  const { bot, acknowledged, settledWith } = recorder();

  await handleRunnerPress(
    bot,
    async () => ({ ok: false, error: "slot 4 holds another job now; slot-4-20261214-120000 is already over" }),
    press("runner:close:4:slot-4-20261214-120000"),
  );

  assert.deepEqual(acknowledged, ["That did not work."]);
  assert.match(settledWith[0] ?? "", /holds another job now/);
});

test("a press that is not ours is left for whoever it belongs to", async () => {
  const { bot } = recorder();
  const handled = await handleRunnerPress(
    bot,
    async () => ({ ok: true }),
    press("suggest:right:3"),
  );
  assert.equal(handled, false);
});

test("a report needs a slot, a brief and something on the screen", () => {
  assert.deepEqual(readReport({ slot: 4, task: "t", tail: "output" }), {
    slot: 4,
    task: "t",
    tail: "output",
  });

  for (const payload of [
    null,
    "nope",
    { slot: "4", task: "t", tail: "output" },
    { slot: 4.5, task: "t", tail: "output" },
    { slot: 4, task: "t", tail: "   " },
    { slot: 4, tail: "output" },
  ]) {
    assert.equal(readReport(payload), null, `should be refused: ${JSON.stringify(payload)}`);
  }
});

test("a report keeps the job's name when it is one a button can carry, and drops it otherwise", () => {
  const job = "slot-11-20261214-125235";
  assert.equal(readReport({ slot: 11, job, task: "t", tail: "x" })?.job, job);
  for (const bad of ["a b", "a:b", "x".repeat(60), 7, ""]) {
    const read = readReport({ slot: 11, job: bad, task: "t", tail: "x" });
    assert.notEqual(read, null, "a bad name does not lose the report");
    assert.equal(read?.job, undefined, `should be dropped: ${JSON.stringify(bad)}`);
  }
});

test("only the runner's own KLAAR line counts as declaring the job done", () => {
  assert.equal(declaredDone("werk werk\n● KLAAR: PR #14 staat open, suite groen\n❯ "), true);
  assert.equal(declaredDone("KLAAR: klaar\nnog even\n● VRAAG: welke naam wil je?"), false);
  assert.equal(declaredDone("● VRAAG: welke naam?\n● KLAAR: naam gekozen, PR open"), true);
  // The brief quotes both words with a placeholder; it is not the runner speaking.
  assert.equal(
    declaredDone("Sluit elke beurt af met één regel: 'KLAAR: <wat er ligt>' als je klaar bent,"),
    false,
  );
  assert.equal(declaredDone("● KLAAR: <wat er ligt>"), false);
  assert.equal(declaredDone("alles gedaan, denk ik"), false);
});

const REPORT = { slot: 11, task: "Bouw iets", tail: "● KLAAR: PR #14 staat open" };

function sender() {
  const sent: { html: string; buttons: boolean }[] = [];
  return {
    sent,
    bot: {
      send: async (_chat: string, html: string, buttons?: unknown[]) => {
        sent.push({ html, buttons: buttons !== undefined && buttons.length > 0 });
        return 1;
      },
      acknowledge: async () => {},
      settle: async () => {},
    } as never,
  };
}

test("a job the runner declared done closes its slot without asking", async () => {
  const { bot, sent } = sender();
  const closed: number[] = [];
  await actOn(bot, "chat", REPORT, { state: "done", summary: "PR staat open" }, async (slot) => {
    closed.push(slot);
    return { ok: true };
  });
  assert.deepEqual(closed, [11]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.buttons, false);
  assert.match(sent[0]?.html ?? "", /Slot closed/);
});

test("an ending the runner did not declare closes too, and its record ends without fanfare", async () => {
  const { bot, sent } = sender();
  const closed: number[] = [];
  const ended: string[] = [];
  const finished: string[] = [];
  await actOn(
    bot,
    "chat",
    { ...REPORT, tail: "ik kom hier niet verder" },
    { state: "done", summary: "gestrand" },
    async (slot) => {
      closed.push(slot);
      return { ok: true };
    },
    {
      closed: (_slot, summary) => ended.push(summary),
      finished: (_slot, summary) => finished.push(summary),
    },
  );
  assert.deepEqual(closed, [11]);
  assert.deepEqual(ended, ["gestrand"]);
  assert.deepEqual(finished, [], "only a declared ending is announced as finished work");
  assert.equal(sent[0]?.buttons, false);
  assert.match(sent[0]?.html ?? "", /Slot closed\. It ended without saying DONE itself\./);
});

test("a slot that will not close falls back to the buttons", async () => {
  const { bot, sent } = sender();
  await actOn(bot, "chat", REPORT, { state: "done", summary: "klaar" }, async () => ({
    ok: false,
    error: "slot 11 is not running",
  }));
  assert.equal(sent[0]?.buttons, true);
});

test("a question never closes anything", async () => {
  const { bot, sent } = sender();
  let asked = false;
  await actOn(
    bot,
    "chat",
    { ...REPORT, tail: "● VRAAG: welke kleur?" },
    { state: "asking", question: "welke kleur?" },
    async () => {
      asked = true;
      return { ok: true };
    },
  );
  assert.equal(asked, false);
  assert.match(sent[0]?.html ?? "", /waiting for you/);
});

test("the older Dutch words still end a turn, for runners started on an older brief", () => {
  assert.equal(readVerdict("KLAAR: PR is open").state, "done");
  assert.equal(readVerdict("VRAAG: which name?").state, "asking");
  assert.equal(declaredDone("● DONE: PR open\n❯ "), true);
  assert.equal(declaredDone("● DONE: PR open\n● QUESTION: merge it?"), false);
});

test("JARVIS' answer is read with everything after the word, lines and all", () => {
  assert.deepEqual(readConsideration("ANSWER: use the second one.\nKeep the test.", "q"), {
    answer: "use the second one.\nKeep the test.",
  });
  assert.deepEqual(readConsideration("Thinking...\nASK: which colour do you want?", "q"), {
    ask: "which colour do you want?",
  });
});

test("anything that is not a clear answer goes to the owner with the runner's question", () => {
  for (const text of ["", "I think maybe the left one", "ANSWER:", "ASK:"]) {
    assert.deepEqual(readConsideration(text, "left or right?"), { ask: "left or right?" }, text);
  }
});

/** A bot that remembers what it sent, and numbers its messages. */
function messages() {
  const sent: string[] = [];
  return {
    sent,
    bot: {
      send: async (_chat: string, html: string) => {
        sent.push(html);
        return 100 + sent.length;
      },
      acknowledge: async () => {},
      settle: async () => {},
    } as never,
  };
}

test("a question JARVIS can answer is typed into the runner, and the owner is told", async () => {
  const { bot, sent } = messages();
  const typed: string[] = [];
  await onQuestion(bot, "chat", { ...REPORT, slot: 21 }, "tabs or spaces?", {
    consider: async () => ({ answer: "Spaces, like the rest of the file." }),
    reply: async (_slot, text) => {
      typed.push(text);
      return { ok: true };
    },
  });
  assert.deepEqual(typed, ["Spaces, like the rest of the file."]);
  assert.equal(sent.length, 1);
  assert.match(sent[0] ?? "", /asked, and I answered/);
});

test("a question that is the owner's goes to him, and his reply goes to the runner", async () => {
  const { bot, sent } = messages();
  const typed: Array<[number, string]> = [];
  const reply = async (slot: number, text: string) => {
    typed.push([slot, text]);
    return { ok: true as const };
  };
  await onQuestion(bot, "chat", { ...REPORT, slot: 22 }, "delete the old branch?", {
    consider: async () => ({ ask: "May the runner delete the old branch?" }),
    reply,
  });
  assert.equal(typed.length, 0);
  assert.match(sent[0] ?? "", /May the runner delete the old branch\?/);
  assert.match(sent[0] ?? "", /Reply to this message/);

  // Message 101 was the question; a reply to it reaches runner 22.
  assert.equal(await handleRunnerReply(bot, reply, { chatId: "chat", text: "yes", replyTo: 101 }), true);
  assert.deepEqual(typed, [[22, "yes"]]);
  assert.match(sent[1] ?? "", /Passed on to Runner 22/);

  // A reply to anything else is ordinary chat.
  assert.equal(await handleRunnerReply(bot, reply, { chatId: "chat", text: "hi", replyTo: 5 }), false);
  assert.equal(await handleRunnerReply(bot, reply, { chatId: "chat", text: "hi" }), false);
});

test("the same question twice is not answered by JARVIS a second time", async () => {
  const { bot, sent } = messages();
  let considered = 0;
  const seam = {
    consider: async () => {
      considered += 1;
      return { answer: "Run the tests." };
    },
    reply: async () => ({ ok: true as const }),
  };
  await onQuestion(bot, "chat", { ...REPORT, slot: 23 }, "What next?", seam);
  await onQuestion(bot, "chat", { ...REPORT, slot: 23 }, "what  next?", seam);
  assert.equal(considered, 1);
  assert.match(sent[1] ?? "", /did not settle it/);
});

test("after a handful of answers, the next question is the owner's", async () => {
  const { bot, sent } = messages();
  const seam = {
    consider: async () => ({ answer: "Go on." }),
    reply: async () => ({ ok: true as const }),
  };
  for (let i = 0; i < OWN_ANSWERS_PER_JOB; i += 1) {
    await onQuestion(bot, "chat", { ...REPORT, slot: 24 }, `question ${i}`, seam);
  }
  await onQuestion(bot, "chat", { ...REPORT, slot: 24 }, "one more", seam);
  assert.match(sent.at(-1) ?? "", /this one is yours/);
});

test("without a way to reach back, every question goes to the owner as before", async () => {
  const { bot, sent } = messages();
  await onQuestion(bot, "chat", { ...REPORT, slot: 25 }, "left or right?");
  assert.match(sent[0] ?? "", /is waiting for you/);
  assert.doesNotMatch(sent[0] ?? "", /Reply to this message/);
});

test("a job the runner declared done is marked finished", async () => {
  const { bot } = messages();
  const finished: Array<[number, string]> = [];
  await actOn(
    bot,
    "chat",
    REPORT,
    { state: "done", summary: "PR open" },
    async () => ({ ok: true }),
    { finished: (slot, summary) => finished.push([slot, summary]) },
  );
  assert.deepEqual(finished, [[REPORT.slot, "PR open"]]);
});

test("a quiet runner is looked in on, and an unchanged screen is judged once", async () => {
  const reports: number[] = [];
  const job = { id: 1, slot: 31, task: "build it", since: 0 };
  const tail = async () => ({ ok: true as const, text: "same screen" });
  const report = async (r: { slot: number }) => reports.push(r.slot);
  const gone = async () => assert.fail("not gone");
  const stalled = async () => {};
  const nobody = new Map<number, string>();

  await lookIn([job], [31], nobody, tail, report, gone, stalled, QUIET_MS - 1);
  assert.deepEqual(reports, [], "too soon to look");
  await lookIn([job], [31], nobody, tail, report, gone, stalled, QUIET_MS);
  await lookIn([job], [31], nobody, tail, report, gone, stalled, 3 * QUIET_MS);
  assert.deepEqual(reports, [31]);
});

test("a runner that is not running any more, or not a slot any more, is gone", async () => {
  const gone: Array<[number, string]> = [];
  const onGone = async (job: { slot: number }, why: string) => {
    gone.push([job.slot, why]);
  };
  const stalled = async () => {};
  const nobody = new Map<number, string>();
  const dead = async () => ({ ok: false as const, error: "jarvis-delegate: slot 32 is not running" });
  await lookIn([{ id: 1, slot: 32, task: "x", since: 0 }], [32], nobody, dead, async () => {}, onGone, stalled, QUIET_MS);
  await lookIn([{ id: 2, slot: 4, task: "x", since: 0 }], [11, 12, 13], nobody, dead, async () => {}, onGone, stalled, QUIET_MS);
  assert.deepEqual(gone, [
    [32, "stopped"],
    [4, "stopped"],
  ]);
});

test("a job whose slot now holds another job is over at once, and its screen is never read", async () => {
  const gone: Array<[number, string]> = [];
  const onGone = async (job: { id: number }, why: string) => {
    gone.push([job.id, why]);
  };
  const mine = { id: 26, slot: 12, task: "x", since: 0, job: "slot-12-20260930-202401" };
  const theirs = new Map([[12, "slot-12-20260930-204116"]]);
  const tail = async () => assert.fail("the screen belongs to the other job");

  // Not after QUIET_MS, but on the first look: nothing about that screen can
  // say anything about this job any more.
  await lookIn([mine], [12], theirs, tail, async () => {}, onGone, async () => {}, 0);
  assert.deepEqual(gone, [[26, "taken"]]);
});

test("a job is left alone while its own name is in the slot, or while nobody is named", async () => {
  const mine = { id: 27, slot: 12, task: "x", since: 0, job: "slot-12-20260930-204116" };
  const screen = async () => ({ ok: true as const, text: "working" });
  const notGone = async () => assert.fail("not gone");

  await lookIn([mine], [12], new Map([[12, mine.job]]), screen, async () => {}, notGone, async () => {}, QUIET_MS);
  // A far side that names no jobs, and a job handed over before there were
  // names, both leave the old way of noticing in place.
  await lookIn([mine], [12], new Map(), screen, async () => {}, notGone, async () => {}, 2 * QUIET_MS);
  await lookIn(
    [{ id: 28, slot: 13, task: "x", since: 0 }],
    [13],
    new Map([[13, "slot-13-20261001-090000"]]),
    screen,
    async () => {},
    notGone,
    async () => {},
    3 * QUIET_MS,
  );
});

test("a screen that stops moving is passed on once, and timed from when it stopped", async () => {
  const stalls: Array<[number, number]> = [];
  const job = { id: 3, slot: 33, task: "build it", since: 0 };
  const tail = async () => ({ ok: true as const, text: "a prompt nobody answered" });
  const report = async () => {};
  const gone = async () => assert.fail("not gone");
  const stalled = async (j: { slot: number }, stillFor: number) => {
    stalls.push([j.slot, stillFor]);
  };

  // A look only reads the screen once the runner has been quiet for QUIET_MS,
  // so every one of these is that far apart or further.
  const look = (now: number) =>
    lookIn([job], [33], new Map<number, string>(), tail, report, gone, stalled, now);
  const stopped = QUIET_MS;
  await look(stopped);
  await look(stopped + STALL_MS - QUIET_MS);
  assert.deepEqual(stalls, [], "a screen is allowed to stand still for a while");

  await look(stopped + STALL_MS);
  await look(stopped + 4 * STALL_MS);
  assert.deepEqual(stalls, [[33, STALL_MS]], "said once, and not from the job's start");
});

test("a screen that moves again starts its standstill over", async () => {
  const stalls: number[] = [];
  const job = { id: 4, slot: 34, task: "build it", since: 0 };
  let screen = "working on it";
  const tail = async () => ({ ok: true as const, text: screen });
  const stalled = async (_j: { slot: number }, stillFor: number) => {
    stalls.push(stillFor);
  };
  const look = (now: number) =>
    lookIn(
      [job],
      [34],
      new Map<number, string>(),
      tail,
      async () => {},
      async () => assert.fail("not gone"),
      stalled,
      now,
    );

  await look(QUIET_MS);
  await look(QUIET_MS + STALL_MS);
  assert.deepEqual(stalls, [STALL_MS]);

  screen = "moved on";
  const moved = 2 * QUIET_MS + STALL_MS;
  await look(moved);
  await look(moved + STALL_MS - QUIET_MS);
  assert.deepEqual(stalls, [STALL_MS], "the new screen has not stood still long enough");
  await look(moved + STALL_MS);
  assert.deepEqual(stalls, [STALL_MS, STALL_MS], "a second standstill is news again");
});

test("a standstill offers the buttons, and a reply when one can be typed in", async () => {
  const { bot, sent } = messages();
  const job = { id: 5, slot: 35, task: "build it\nmore detail", since: 0 };

  await sayStalled(bot, "chat", job, STALL_MS);
  assert.match(sent[0] ?? "", /has stopped moving/);
  assert.match(sent[0] ?? "", /2 hours/);
  assert.doesNotMatch(sent[0] ?? "", /Reply to this message/);

  await sayStalled(bot, "chat", job, STALL_MS, { reply: async () => ({ ok: true }) });
  assert.match(sent[1] ?? "", /Reply to this message/);
});

test("a standstill closes the slot and says so, without buttons", async () => {
  const { bot, sent } = messages();
  const closed: number[] = [];
  const came = await onStalled(
    bot,
    "chat",
    { id: 7, slot: 37, task: "build it", since: 0 },
    STALL_MS,
    async (slot) => {
      closed.push(slot);
      return { ok: true };
    },
  );
  assert.equal(came, "closed");
  assert.deepEqual(closed, [37]);
  assert.match(sent[0] ?? "", /stopped moving, so I closed it/);
  assert.match(sent[0] ?? "", /2 hours/);
});

test("a runner waiting for the owner's answer is left standing however long it waits", async () => {
  const { bot, sent } = messages();
  await onQuestion(bot, "chat", { ...REPORT, slot: 38 }, "which licence?", {
    consider: async () => ({ ask: "Which licence should the new package carry?" }),
    reply: async () => ({ ok: true }),
  });
  const came = await onStalled(
    bot,
    "chat",
    { id: 8, slot: 38, task: "build it", since: 0 },
    STALL_MS,
    async () => assert.fail("a question with the owner is not closed"),
  );
  assert.equal(came, "waiting");
  assert.equal(sent.length, 1, "only the question itself was sent");
  forget(38);
});

test("a standstill that will not close falls back to the buttons", async () => {
  const { bot, sent } = messages();
  const came = await onStalled(
    bot,
    "chat",
    { id: 9, slot: 39, task: "build it", since: 0 },
    STALL_MS,
    async () => ({ ok: false, error: "ssh timed out" }),
  );
  assert.equal(came, "offered");
  assert.match(sent[0] ?? "", /has stopped moving/);
});

test("the account running out is recognised at the bottom of a pane, and only there", () => {
  for (const tail of [
    "● working\n  ⎿  You've hit your limit · resets 5pm (Europe/Amsterdam)\n❯ ",
    "You’ve hit your session limit ∙ resets 4:30pm",
    "● Usage limit reached. Your limit will reset at 17:00.",
  ]) {
    assert.notEqual(hitLimit(tail), null, `should be a limit: ${tail}`);
  }
  assert.equal(hitLimit("● Context limit reached, compacting\n❯ "), null);
  assert.equal(hitLimit("● DONE: PR open\n❯ "), null);
  const old = ["You've hit your limit · resets 5pm", ...Array.from({ length: 20 }, (_, i) => `line ${i}`)];
  assert.equal(hitLimit(old.join("\n")), null, "a limit far up the screen is history");
});

test("a runner out of usage is told once, never judged, and nudged at every look", async () => {
  const { bot, sent } = messages();
  const report = { slot: 40, task: "build it\nmore", tail: "⎿  You've hit your limit · resets 5pm" };
  const store = {} as never;
  const close = async () => assert.fail("out of usage is not over");

  assert.equal((await supervise(store, bot, "chat", report, close)).state, "working");
  assert.equal((await supervise(store, bot, "chat", report, close)).state, "working");
  assert.equal(sent.length, 1);
  assert.match(sent[0] ?? "", /has hit its usage limit/);
  assert.match(sent[0] ?? "", /<i>build it<\/i>/);

  // A look after QUIET_MS types the nudge instead of reading or timing the screen.
  const nudged: Array<[number, string]> = [];
  const job = { id: 10, slot: 40, task: "build it", since: 0 };
  const look = (now: number) =>
    lookIn(
      [job],
      [40],
      new Map<number, string>(),
      async () => assert.fail("a limited screen is not read"),
      async () => {},
      async () => assert.fail("not gone"),
      async () => assert.fail("never a standstill"),
      now,
      async (slot, text) => nudged.push([slot, text]),
    );
  const later = Date.now() + QUIET_MS;
  await look(later);
  await look(later + STALL_MS + QUIET_MS);
  assert.deepEqual(nudged, [
    [40, CARRY_ON],
    [40, CARRY_ON],
  ]);
  forget(40);
});

test("a standstill in an unconfigured chat is not sent anywhere", async () => {
  const { bot, sent } = messages();
  await sayStalled(bot, "", { id: 6, slot: 36, task: "x", since: 0 }, STALL_MS);
  assert.deepEqual(sent, []);
});

test("the brief of a stalled runner is escaped before it becomes a message", () => {
  assert.match(stalledMessage(4, "fix <b>x</b>", STALL_MS), /&lt;b&gt;/);
});
