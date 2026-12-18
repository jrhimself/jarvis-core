/**
 * The desk clock: which windows it reads, when, and what it hands on.
 *
 * The properties that matter are the ones the person in front of the screen
 * would notice: a window that is not on the desk never appears, an unchanged
 * window is not redrawn, nothing is read while no page is open, and a briefing
 * said again with this morning's windows is put right again after a while,
 * while a window somebody asked for is left as they asked for it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { DisplayPayload, PackRefresh } from "@jarvis/shared";

import { DeskClock, HOLD_MS, type DeskReading } from "../dist/desk-refresh.js";

const MINUTE = 60 * 1000;

function agenda(...rows: string[]): DisplayPayload {
  return { type: "panel", title: "Agenda", rows: rows.map((value, i) => ({ label: `${9 + i}:00`, value })) };
}

/** A clock on a hand-turned time, with a page open unless said otherwise. */
function rig(open = true) {
  const state = { now: 1_000_000, open };
  const clock = new DeskClock(() => state.open, () => state.now);
  const seen: DeskReading[] = [];
  clock.onReading((reading) => seen.push(reading));
  return { state, clock, seen };
}

/** A refresh whose answers are queued by the test, counting the reads. */
function source(topic: string, every: number, answers: Array<DisplayPayload | null | Error>) {
  const calls = { n: 0 };
  const refresh: PackRefresh = {
    topic,
    every,
    read: async () => {
      calls.n += 1;
      const next = answers.shift() ?? null;
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { refresh, calls };
}

test("a window is read at once, and again only when its minutes are up", async () => {
  const { state, clock, seen } = rig();
  const { refresh, calls } = source("agenda", 5, [agenda("Standup"), agenda("Review")]);
  clock.use([refresh], ["agenda"]);

  await clock.tick();
  assert.equal(calls.n, 1);
  assert.deepEqual(seen.map((r) => r.topic), ["agenda"]);

  state.now += 4 * MINUTE;
  await clock.tick();
  assert.equal(calls.n, 1, "four minutes into a five-minute pace is not yet");

  state.now += MINUTE;
  await clock.tick();
  assert.equal(calls.n, 2);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1]!.payload, agenda("Review"));
});

test("an unchanged window is not sent again", async () => {
  const { state, clock, seen } = rig();
  const { refresh } = source("agenda", 1, [agenda("Standup"), agenda("Standup")]);
  clock.use([refresh], ["agenda"]);

  await clock.tick();
  state.now += MINUTE;
  await clock.tick();
  assert.equal(seen.length, 1);
});

test("nothing is read while no page is open", async () => {
  const { state, clock, seen } = rig(false);
  const { refresh, calls } = source("weather", 60, [agenda("x")]);
  clock.use([refresh], ["weather"]);

  await clock.tick();
  assert.equal(calls.n, 0);

  state.open = true;
  await clock.tick();
  assert.equal(calls.n, 1, "a page that opens after a quiet spell gets the window at once");
  assert.equal(seen.length, 1);
});

test("a topic that is not on the desk is never read", async () => {
  const { clock, seen } = rig();
  const { refresh, calls } = source("status", 1, [agenda("Outage")]);
  const quiet = console.warn;
  console.warn = () => {};
  try {
    clock.use([refresh], ["weather", "agenda"]);
  } finally {
    console.warn = quiet;
  }

  await clock.tick();
  assert.equal(calls.n, 0);
  assert.equal(seen.length, 0);
  assert.deepEqual(clock.topics(), []);
});

test("the first pack to offer a window keeps it", async () => {
  const { clock } = rig();
  const first = source("agenda", 5, [agenda("first")]);
  const second = source("agenda", 5, [agenda("second")]);
  const quiet = console.warn;
  console.warn = () => {};
  try {
    clock.use([first.refresh, second.refresh], ["agenda"]);
  } finally {
    console.warn = quiet;
  }

  await clock.tick();
  assert.equal(first.calls.n, 1);
  assert.equal(second.calls.n, 0);
});

test("null and a failed read both leave the window alone", async () => {
  const { state, clock, seen } = rig();
  const { refresh, calls } = source("mail", 1, [null, new Error("token expired"), agenda("New mail")]);
  clock.use([refresh], ["mail"]);

  await clock.tick();
  state.now += MINUTE;
  await clock.tick();
  assert.equal(seen.length, 0);

  state.now += MINUTE;
  await clock.tick();
  assert.equal(calls.n, 3, "a failure is tried again on the next turn of its pace");
  assert.equal(seen.length, 1);
});

test("a window a turn put up out of date is put right after the hold, not after the hour", async () => {
  const { state, clock, seen } = rig();
  const { refresh, calls } = source("weather", 60, [agenda("now"), agenda("now")]);
  clock.use([refresh], ["weather"]);

  await clock.tick();
  assert.equal(seen.length, 1);

  // "Brief me again" puts this morning's window back.
  clock.shown("weather", agenda("this morning"));

  state.now += HOLD_MS;
  await clock.tick();
  assert.equal(calls.n, 2, "read again after the hold, not after the hour");
  assert.equal(seen.length, 2, "and the current one goes back up, though it did not change");
  assert.deepEqual(seen[1]!.payload, agenda("now"));
});

test("a window somebody asked for is left alone for the hold", async () => {
  const { state, clock, seen } = rig();
  const { refresh, calls } = source("agenda", 5, [agenda("today"), agenda("today")]);
  clock.use([refresh], ["agenda"]);

  await clock.tick();
  // "What is on this week?" puts the week up.
  clock.shown("agenda", agenda("today", "tomorrow", "Friday"));

  state.now += 5 * MINUTE;
  await clock.tick();
  assert.equal(calls.n, 1, "its own pace does not cut the hold short");

  state.now += HOLD_MS - 5 * MINUTE;
  await clock.tick();
  assert.equal(calls.n, 2);
  assert.deepEqual(seen.at(-1)!.payload, agenda("today"), "then the standing view comes back");
});

test("a reading that was out when a turn put the window up is dropped", async () => {
  const { state, clock, seen } = rig();
  let release: (value: DisplayPayload) => void = () => {};
  clock.use(
    [{
      topic: "agenda",
      every: 5,
      read: () => new Promise<DisplayPayload>((resolve) => {
        release = resolve;
      }),
    }],
    ["agenda"],
  );

  const out = clock.tick();
  clock.shown("agenda", agenda("the week"));
  state.now += 1000;
  release(agenda("today"));
  await out;
  assert.equal(seen.length, 0);
});

test("a window a turn put up that matches the reading changes nothing", async () => {
  const { state, clock } = rig();
  const { refresh, calls } = source("agenda", 30, [agenda("Standup")]);
  clock.use([refresh], ["agenda"]);

  await clock.tick();
  clock.shown("agenda", agenda("Standup"));
  state.now += HOLD_MS;
  await clock.tick();
  assert.equal(calls.n, 1, "the same contents do not move the next read");
});

test("a page that opens later gets the last reading of every window", async () => {
  const { clock } = rig();
  const weather = source("weather", 60, [agenda("sun")]);
  const work = source("work", 5, [agenda("PR 12")]);
  clock.use([weather.refresh, work.refresh], ["weather", "work"]);

  await clock.tick();
  assert.deepEqual(
    clock.readings().map((r) => r.topic).sort(),
    ["weather", "work"],
  );
});

test("a read still out is not started a second time", async () => {
  const { state, clock } = rig();
  let release: (value: DisplayPayload) => void = () => {};
  let calls = 0;
  clock.use(
    [{
      topic: "work",
      every: 1,
      read: () => {
        calls += 1;
        return new Promise<DisplayPayload>((resolve) => {
          release = resolve;
        });
      },
    }],
    ["work"],
  );

  const first = clock.tick();
  state.now += 2 * MINUTE;
  await clock.tick();
  assert.equal(calls, 1);
  release(agenda("done"));
  await first;
});
