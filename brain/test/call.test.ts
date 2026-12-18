/**
 * Keeping quiet during a call, and saying it all afterwards.
 *
 * The hold runs on a watcher's word and two timers, and every way it can go
 * wrong is either a voice in a meeting or a line that is never said. So the
 * timers are driven by hand here, and the tests are about the order of things:
 * what is held, when the pause starts, what a second call does to the first
 * one's backlog, and that the door only opens for the right token.
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";

import { CallHold, LONGEST_CALL_MS, MAX_HELD, readCallState, serveCallState, type CallState } from "../dist/call.js";
import type { Held } from "../dist/catch-up.js";

/** Timers that only run when the test says so. */
function clock() {
  let now = 1_000_000;
  const pending: { at: number; run: () => void; live: boolean }[] = [];
  return {
    now: () => now,
    later: (run: () => void, ms: number) => {
      const entry = { at: now + ms, run, live: true };
      pending.push(entry);
      return () => {
        entry.live = false;
      };
    },
    /** Moves the clock on, running every timer that falls due on the way. */
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = pending
          .filter((entry) => entry.live && entry.at <= until)
          .sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        now = due.at;
        due.live = false;
        due.run();
      }
      now = until;
    },
  };
}

/** Lets the awaited compose and what follows it run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

/** A hold with a hand-driven clock, a recording voice and a compose that shows what it was given. */
function setup(options: { graceMs?: number; compose?: (held: readonly Held[]) => Promise<string>; open?: boolean } = {}) {
  const time = clock();
  const said: string[] = [];
  const composed: string[][] = [];
  const hold = new CallHold({
    speak: (text) => {
      if (options.open === false) return false;
      said.push(text);
      return true;
    },
    compose:
      options.compose ??
      (async (held) => {
        composed.push(held.map((line) => line.text));
        return `Sorry to interrupt, but ${held.map((line) => line.text).join(" and ")}`;
      }),
    graceMs: options.graceMs ?? 10_000,
    now: time.now,
    later: time.later,
    log: () => {},
  });
  return { hold, time, said, composed };
}

test("without a call nothing is held", () => {
  const { hold } = setup();
  assert.equal(hold.holding, false);
  assert.equal(hold.take("the washing is done"), false);
  assert.equal(hold.waiting, 0);
});

test("during a call every line is held, and said as one ten seconds after it ends", async () => {
  const { hold, time, said, composed } = setup();
  hold.set("incall");
  assert.equal(hold.take("the washing is done"), true);
  assert.equal(hold.take("pull request 12 is ready"), true);
  assert.deepEqual(said, []);

  hold.set("idle");
  time.advance(9_999);
  await settle();
  assert.deepEqual(said, [], "nothing before the pause is over");
  assert.equal(hold.holding, true, "still quiet during the pause");

  time.advance(1);
  await settle();
  assert.deepEqual(composed, [["the washing is done", "pull request 12 is ready"]]);
  assert.deepEqual(said, ["Sorry to interrupt, but the washing is done and pull request 12 is ready"]);
  assert.equal(hold.holding, false);
  assert.equal(hold.take("next"), false, "after telling, lines are said as they come again");
});

test("a ringing phone holds as well as a call does", () => {
  const { hold } = setup();
  hold.set("ringing");
  assert.equal(hold.take("someone is at the door"), true);
});

test("a line that comes up during the pause still waits", async () => {
  const { hold, time, said } = setup();
  hold.set("incall");
  hold.set("idle");
  time.advance(5_000);
  assert.equal(hold.take("the dryer is done"), true);
  time.advance(5_000);
  await settle();
  assert.deepEqual(said, ["Sorry to interrupt, but the dryer is done"]);
});

test("a call that ends with nothing held says nothing", async () => {
  const { hold, time, said, composed } = setup();
  hold.set("incall");
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.deepEqual(said, []);
  assert.deepEqual(composed, []);
  assert.equal(hold.holding, false);
});

test("an idle from a watcher that just started holds nothing back", () => {
  const { hold } = setup();
  hold.set("idle");
  assert.equal(hold.holding, false);
  assert.equal(hold.take("anything"), false);
});

test("a call picked up again within the pause keeps everything for the end of that one", async () => {
  const { hold, time, said } = setup();
  hold.set("incall");
  hold.take("first");
  hold.set("idle");
  time.advance(4_000);
  hold.set("incall");
  hold.take("second");
  time.advance(60_000);
  await settle();
  assert.deepEqual(said, [], "the second call is still going");

  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.deepEqual(said, ["Sorry to interrupt, but first and second"]);
});

test("a call that starts while the words are being found puts them back, in order", async () => {
  let finish: (text: string) => void = () => {};
  const asked: string[][] = [];
  const { hold, time, said } = setup({
    compose: (held) => {
      asked.push(held.map((line) => line.text));
      return asked.length === 1
        ? new Promise<string>((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(`All of it: ${held.map((line) => line.text).join(", ")}`);
    },
  });
  hold.set("incall");
  hold.take("one");
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.deepEqual(asked, [["one"]]);

  hold.set("incall");
  hold.take("two");
  finish("too late to say");
  await settle();
  assert.deepEqual(said, [], "nothing is said into the new call");

  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.deepEqual(asked[1], ["one", "two"]);
  assert.deepEqual(said, ["All of it: one, two"]);
});

test("a line that comes up while the words are being found is said in the same breath", async () => {
  let finish: (text: string) => void = () => {};
  const { hold, time, said } = setup({
    compose: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  hold.set("incall");
  hold.take("one");
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.equal(hold.take("late"), true);
  finish("Sorry, but one.");
  await settle();
  assert.deepEqual(said, ["Sorry, but one. late"]);
});

test("the same line twice is held once", () => {
  const { hold } = setup();
  hold.set("incall");
  hold.take("the door is open");
  hold.take("the door is open");
  assert.equal(hold.waiting, 1);
});

test("a flood keeps the newest lines", async () => {
  const { hold, time, composed } = setup();
  hold.set("incall");
  for (let i = 0; i < MAX_HELD + 5; i += 1) hold.take(`line ${i}`);
  assert.equal(hold.waiting, MAX_HELD);
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.equal(composed[0]?.[0], "line 5");
});

test("a watcher that falls silent mid-call does not keep JARVIS quiet for ever", async () => {
  const { hold, time, said } = setup();
  hold.set("incall");
  hold.take("held for a long time");
  time.advance(LONGEST_CALL_MS - 1);
  await settle();
  assert.equal(hold.holding, true);
  time.advance(1 + 10_000);
  await settle();
  assert.deepEqual(said, ["Sorry to interrupt, but held for a long time"]);
});

test("every word from the watcher restarts the longest call", async () => {
  const { hold, time } = setup();
  hold.set("incall");
  time.advance(LONGEST_CALL_MS - 1_000);
  hold.set("incall");
  time.advance(10_000);
  await settle();
  assert.equal(hold.holding, true);
});

test("compose giving nothing back still says the lines", async () => {
  const { hold, time, said } = setup({ compose: async () => "" });
  hold.set("incall");
  hold.take("a");
  hold.take("b");
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.deepEqual(said, ["a b"]);
});

test("a compose that throws still says the lines", async () => {
  const { hold, time, said } = setup({
    compose: async () => {
      throw new Error("no model");
    },
  });
  hold.set("incall");
  hold.take("a");
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.deepEqual(said, ["a"]);
  assert.equal(hold.holding, false);
});

test("with no screen open at the end the hold lets go anyway", async () => {
  const { hold, time } = setup({ open: false });
  hold.set("incall");
  hold.take("a");
  hold.set("idle");
  time.advance(10_000);
  await settle();
  assert.equal(hold.holding, false);
  assert.equal(hold.waiting, 0);
});

test("a pause of nothing speaks as soon as the call ends", async () => {
  const { hold, time, said } = setup({ graceMs: 0 });
  hold.set("incall");
  hold.take("a");
  hold.set("idle");
  time.advance(0);
  await settle();
  assert.equal(said.length, 1);
});

test("only the three words are a call state", () => {
  assert.equal(readCallState({ state: "incall" }), "incall");
  assert.equal(readCallState({ state: "ringing" }), "ringing");
  assert.equal(readCallState({ state: "idle" }), "idle");
  for (const payload of [null, "incall", {}, { state: "busy" }, { state: 1 }, { State: "incall" }]) {
    assert.equal(readCallState(payload), null, `should be refused: ${JSON.stringify(payload)}`);
  }
});

const heard: CallState[] = [];
let server: Server | null = null;

async function door(token: string): Promise<string> {
  server?.close();
  server = createServer((req, res) => {
    if (serveCallState(req, res, token, (state) => heard.push(state))) return;
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/call/state`;
}

after(() => server?.close());

test("the door takes a state with the right token", async () => {
  heard.length = 0;
  const url = await door("secret");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer secret", "content-type": "application/json" },
    body: JSON.stringify({ state: "incall" }),
  });
  assert.equal(response.status, 204);
  assert.deepEqual(heard, ["incall"]);
});

test("the door refuses a wrong token, a wrong method and a wrong word", async () => {
  heard.length = 0;
  const url = await door("secret");
  const post = (headers: Record<string, string>, body: string) => fetch(url, { method: "POST", headers, body });

  assert.equal((await post({ authorization: "Bearer nope" }, '{"state":"incall"}')).status, 401);
  assert.equal((await post({}, '{"state":"incall"}')).status, 401);
  assert.equal((await fetch(url, { headers: { authorization: "Bearer secret" } })).status, 405);
  assert.equal((await post({ authorization: "Bearer secret" }, "incall")).status, 400);
  assert.equal((await post({ authorization: "Bearer secret" }, '{"state":"busy"}')).status, 400);
  assert.deepEqual(heard, []);
});

test("without a token there is no door", async () => {
  heard.length = 0;
  const url = await door("");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer " },
    body: '{"state":"incall"}',
  });
  assert.equal(response.status, 404);
  assert.deepEqual(heard, []);
});

test("a screen hears when a call starts and ends, and only then", async () => {
  const { hold, time } = setup();
  const seen: boolean[] = [];
  const stop = hold.watch((on) => seen.push(on));
  assert.equal(hold.onCall, false);

  hold.set("idle");
  hold.set("ringing");
  hold.set("incall");
  assert.equal(hold.onCall, true);
  hold.set("idle");
  assert.equal(hold.onCall, false, "the pause after a call is no longer a call");
  assert.equal(hold.holding, true, "though JARVIS still holds its tongue");
  time.advance(10_000);
  await settle();
  assert.deepEqual(seen, [true, false], "ringing then picking up is one call");

  stop();
  hold.set("incall");
  assert.deepEqual(seen, [true, false], "nothing after stopping");
});

test("a call that outlasts the watcher ends on the screen as well", async () => {
  const { hold, time } = setup();
  const seen: boolean[] = [];
  hold.watch((on) => seen.push(on));
  hold.set("incall");
  time.advance(LONGEST_CALL_MS);
  await settle();
  assert.deepEqual(seen, [true, false]);
});
