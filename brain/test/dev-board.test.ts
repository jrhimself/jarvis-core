/**
 * The runner board: what each slot shows, and how the health row follows it.
 * Built from plain rows, so nothing here needs a runner or a database.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { composeBoard, jobLine, slotReports, topicOf, withBoard, withoutSlotCount, type RunnerNote } from "../dist/dev/board.js";
import { healthWithBoard } from "../dist/health.js";

type Task = Parameters<typeof composeBoard>[1][number];

/** What a far side reports: the busy slots, and the free ones it offers. */
function listed(busy: number[], free: number[] = []): { slot: number; busy: boolean }[] {
  return [...busy.map((slot) => ({ slot, busy: true })), ...free.map((slot) => ({ slot, busy: false }))];
}

function task(id: number, slot: number | null, extra: Partial<Task> = {}): Task {
  return {
    id,
    createdAt: "2026-09-28T08:10:00.000Z",
    updatedAt: "2026-09-28T08:10:00.000Z",
    instruction: "Give JARVIS the ability to search the full mail history, so that he does it himself from now on.",
    size: "big",
    state: "delegated",
    branch: null,
    worktree: null,
    prUrl: null,
    prNumber: null,
    slot,
    detail: "",
    log: null,
    gap: null,
    ...extra,
  };
}

test("a gap reads as its ability, a request as its first line", () => {
  assert.equal(topicOf({ gap: "search-the-full-mail-history", instruction: "x" }), "Search the full mail history");
  assert.equal(
    topicOf({
      gap: null,
      instruction: "Give JARVIS the ability to read the clock, so that he does it himself from now on.\nWhat made this come up: q",
    }),
    "Read the clock",
  );
  assert.equal(topicOf({ gap: null, instruction: "make the lights dim at night" }), "Make the lights dim at night");
  assert.ok(topicOf({ gap: null, instruction: "a".repeat(200) }).length <= 80);
});

test("the check is shown why a job came up, since that is what a correction contradicts", () => {
  const line = jobLine({
    gap: "read-messages-from-a-marketplace",
    instruction: "Give JARVIS the ability to ...\nWhat made this come up: a reply about a desk\nBuild it.",
  });
  assert.equal(line, "Read messages from a marketplace -- because: a reply about a desk");
  assert.equal(jobLine({ gap: "read-the-clock", instruction: "no reason given" }), "Read the clock");
});

test("every reported slot gets a row: its job, whether it is busy, and its last judged screen", () => {
  const notes = new Map<number, RunnerNote>([
    [12, { state: "asking", text: "Which label?", at: Date.parse("2026-09-28T08:20:00Z") }],
  ]);
  const board = composeBoard(
    listed([12], [11, 13]),
    [task(16, 12, { gap: "search-the-full-mail-history" })],
    notes,
  );
  assert.equal(board.reachable, true);
  assert.deepEqual(board.runners[0], { slot: 11, busy: false });
  assert.deepEqual(board.runners[1], {
    slot: 12,
    busy: true,
    job: { id: 16, topic: "Search the full mail history", since: "2026-09-28T08:10:00.000Z", learning: true },
    note: { state: "asking", text: "Which label?", at: "2026-09-28T08:20:00.000Z" },
  });
  assert.deepEqual(board.runners[2], { slot: 13, busy: false });
});

test("a reused slot shows its newest job, and a note never outlives the job it was about", () => {
  const notes = new Map<number, RunnerNote>([[11, { state: "working", at: 0 }]]);
  const board = composeBoard(listed([11]), [task(3, 11), task(9, 11)], notes);
  assert.equal(board.runners[0]?.job?.id, 9);
  const empty = composeBoard(listed([], [11]), [], notes);
  assert.equal(empty.runners[0]?.note, undefined);
});

test("an unreachable delegate says so instead of calling every slot idle", () => {
  const board = composeBoard(null, [task(1, 11)], new Map());
  assert.equal(board.reachable, false);
  assert.equal(board.runners[0]?.busy, null);
  assert.equal(board.runners[0]?.job?.id, 1);
});

test("the delegate's health row says what is running, from a newer board, and nothing else", () => {
  const board = composeBoard(listed([11, 12], [13]), [], new Map());
  assert.equal(withBoard("3 of 3 slots free on somewhere", board), "2 running on somewhere");
  assert.equal(withBoard("nothing running on somewhere", board), "2 running on somewhere");
  const quiet = composeBoard(listed([], [11]), [], new Map());
  assert.equal(withBoard("2 running on somewhere", quiet), "nothing running on somewhere");
  const checks = healthWithBoard(
    [
      { server: "delegate", state: "ok", detail: "nothing running on somewhere", ms: 80 },
      { server: "mail", state: "ok", detail: "3 of 3 slots free" },
    ],
    board,
  );
  assert.equal(checks[0]?.detail, "2 running on somewhere");
  assert.equal(checks[1]?.detail, "3 of 3 slots free");
  const down = healthWithBoard([{ server: "delegate", state: "down", detail: "unreachable" }], board);
  assert.equal(down[0]?.detail, "unreachable");
});

test("a probe that still counts free slots is told as what is running", () => {
  assert.equal(withoutSlotCount("3 of 3 slots free on somewhere"), "nothing running on somewhere");
  assert.equal(withoutSlotCount("1 of 3 slots free"), "2 running");
  assert.equal(withoutSlotCount("answers in 40 ms"), "answers in 40 ms");
});

test("there is no fixed set of slots: a new slot number is a row like any other", () => {
  const board = composeBoard(listed([11, 12, 13, 14, 27], [15]), [task(5, 27, { callsign: "ceres" })], new Map());
  assert.deepEqual(
    board.runners.map((row) => [row.slot, row.busy]),
    [[11, true], [12, true], [13, true], [14, true], [15, false], [27, true]],
  );
  assert.equal(board.runners[5]?.job?.name, "ceres");
});

test("a job whose slot the far side no longer lists is on the board as not running", () => {
  const board = composeBoard(listed([11], [12]), [task(8, 19)], new Map());
  const row = board.runners.find((r) => r.slot === 19);
  assert.equal(row?.busy, false);
  assert.equal(row?.job?.id, 8);
});

test("a delegate is asked for its occupancy, and one without it for its fixed set", async () => {
  const elastic = {
    available: true,
    free: async () => [15],
    occupancy: async () => listed([11, 14], [15]),
  } as never;
  assert.deepEqual(await slotReports(elastic), listed([11, 14], [15]));
  const fixed = { available: true, slots: [4, 5], free: async () => [5] } as never;
  assert.deepEqual(await slotReports(fixed), [{ slot: 4, busy: true }, { slot: 5, busy: false }]);
  const gone = { available: true, slots: [4, 5], free: async () => null } as never;
  assert.equal(await slotReports(gone), null);
});
