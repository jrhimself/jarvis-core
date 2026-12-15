/**
 * Packs that keep running beside the brain.
 *
 * They act while nobody is watching, so what these tests hold to is what core
 * promises on their behalf: a reading that goes to every page is small, named
 * and JSON; a spoken line respects the quiet hours, the hourly cap and the
 * guard against repeats; an action reaches a pack only when it offered it; and
 * one pack that throws takes nothing else down with it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { JarvisPack, PackContext, PackLive, PackLiveContext } from "@jarvis/shared";

import { ANNOUNCE_PER_HOUR, MAX_READING_BYTES, SAME_LINE_MS, startLive } from "../dist/packs/live.js";

const CONTEXT: PackContext = {
  store: null,
  config: {},
  display: () => "",
  home: null,
  turn: () => null,
};

/** A pack that only runs live, handing its context to the test. */
function livePack(
  name: string,
  live: (context: PackLiveContext) => PackLive,
  configured = true,
): JarvisPack {
  return { name, configured: () => configured, create: () => ({ servers: {}, tools: [] }), live };
}

function deps(overrides: { quiet?: boolean; speak?: (text: string) => boolean; now?: () => number } = {}) {
  const said: string[] = [];
  const lines: string[] = [];
  return {
    said,
    lines,
    deps: {
      speak: overrides.speak ?? ((text: string) => {
        said.push(text);
        return true;
      }),
      quiet: () => overrides.quiet ?? false,
      language: () => "nl" as const,
      ...(overrides.now === undefined ? {} : { now: overrides.now }),
      log: (line: string) => lines.push(line),
    },
  };
}

test("a reading reaches every listener, and a page that opens later gets the last one", () => {
  let ctx!: PackLiveContext;
  const { deps: d } = deps();
  const hub = startLive([livePack("agents", (c) => ((ctx = c), {}))], CONTEXT, d);
  const heard: unknown[] = [];
  hub.onReading((reading) => heard.push(reading));

  ctx.publish("agents", { n: 1 });
  ctx.publish("agents", { n: 1 }); // unchanged: nothing new to draw
  ctx.publish("agents", { n: 2 });

  assert.deepEqual(heard, [
    { pack: "agents", topic: "agents", data: { n: 1 } },
    { pack: "agents", topic: "agents", data: { n: 2 } },
  ]);
  assert.deepEqual(hub.readings(), [{ pack: "agents", topic: "agents", data: { n: 2 } }]);
  assert.deepEqual(hub.started(), ["agents"]);
  hub.stop();
});

test("a reading with a strange topic, no JSON or too many bytes is refused", () => {
  let ctx!: PackLiveContext;
  const { deps: d, lines } = deps();
  const hub = startLive([livePack("agents", (c) => ((ctx = c), {}))], CONTEXT, d);

  ctx.publish("Agents!", {});
  const loop: Record<string, unknown> = {};
  loop["self"] = loop;
  ctx.publish("agents", loop);
  ctx.publish("agents", { blob: "x".repeat(MAX_READING_BYTES) });

  assert.deepEqual(hub.readings(), []);
  assert.equal(lines.length, 3);
  hub.stop();
});

test("a line is not said in the quiet hours", () => {
  let ctx!: PackLiveContext;
  const { deps: d, said } = deps({ quiet: true });
  startLive([livePack("agents", (c) => ((ctx = c), {}))], CONTEXT, d);
  assert.equal(ctx.announce("ORION wacht op je."), false);
  assert.deepEqual(said, []);
});

test("the same line twice in a row waits, and a pack has a few lines an hour", () => {
  let ctx!: PackLiveContext;
  let clock = 1_000_000;
  const { deps: d, said } = deps({ now: () => clock });
  startLive([livePack("agents", (c) => ((ctx = c), {}))], CONTEXT, d);

  assert.equal(ctx.announce("ORION wacht op je."), true);
  assert.equal(ctx.announce("ORION  wacht op je. "), false);
  clock += SAME_LINE_MS;
  assert.equal(ctx.announce("ORION wacht op je."), true);

  for (let i = 0; i < ANNOUNCE_PER_HOUR; i++) ctx.announce(`line ${i}`);
  assert.equal(said.length, ANNOUNCE_PER_HOUR);
  clock += 60 * 60_000;
  assert.equal(ctx.announce("VEGA wacht op je."), true);
});

test("a line nobody heard does not count against the pack", () => {
  let ctx!: PackLiveContext;
  let open = false;
  const { deps: d } = deps({ speak: () => open });
  startLive([livePack("agents", (c) => ((ctx = c), {}))], CONTEXT, d);
  assert.equal(ctx.announce("ORION wacht op je."), false);
  open = true;
  assert.equal(ctx.announce("ORION wacht op je."), true);
});

test("an action reaches the pack only when it offered it, and never throws", async () => {
  const asked: string[] = [];
  const { deps: d } = deps();
  const hub = startLive(
    [
      livePack("agents", () => ({
        actions: {
          focus: async (id) => {
            asked.push(id);
            return { ok: true, message: "  Window   in front. " };
          },
          broken: async () => {
            throw new Error("socket closed");
          },
        },
      })),
    ],
    CONTEXT,
    d,
  );

  assert.deepEqual(await hub.act("agents", "focus", "a1"), { ok: true, message: "Window in front." });
  assert.deepEqual(asked, ["a1"]);
  assert.equal((await hub.act("agents", "delete", "a1")).ok, false);
  assert.equal((await hub.act("other", "focus", "a1")).ok, false);
  assert.deepEqual(await hub.act("agents", "broken", "a1"), { ok: false, message: "That did not work." });
});

test("a typed line reaches only an action that said it takes one", async () => {
  const { deps: d } = deps();
  const asked: string[] = [];
  const hub = startLive(
    [
      livePack("agents", () => ({
        actions: {
          focus: async (id) => {
            asked.push(`focus ${id}`);
            return { ok: true };
          },
        },
        textActions: {
          rename: async (id, text) => {
            asked.push(`rename ${id} ${text}`);
            return { ok: true };
          },
        },
      })),
    ],
    CONTEXT,
    d,
  );

  assert.deepEqual(await hub.act("agents", "rename", "a1", "New name"), { ok: true });
  // A line for an action that takes none, or no line for one that needs it, goes nowhere.
  assert.equal((await hub.act("agents", "focus", "a1", "sneaky")).ok, false);
  assert.equal((await hub.act("agents", "rename", "a1")).ok, false);
  assert.deepEqual(asked, ["rename a1 New name"]);
});

test("a pack that is off, or throws, leaves the rest running", () => {
  const { deps: d, lines } = deps();
  const hub = startLive(
    [
      livePack("off", () => ({}), false),
      livePack("thrower", () => {
        throw new Error("no token");
      }),
      { name: "tools-only", configured: () => true, create: () => ({ servers: {}, tools: [] }) },
      livePack("agents", () => ({})),
    ],
    CONTEXT,
    d,
  );
  assert.deepEqual(hub.started(), ["agents"]);
  assert.equal(lines.length, 1);
});

test("stopping aborts the signal and nothing is published or said after", () => {
  let ctx!: PackLiveContext;
  const { deps: d, said } = deps();
  const hub = startLive([livePack("agents", (c) => ((ctx = c), {}))], CONTEXT, d);
  hub.stop();
  assert.equal(ctx.signal.aborted, true);
  ctx.publish("agents", { n: 1 });
  assert.equal(ctx.announce("late"), false);
  assert.deepEqual(hub.readings(), []);
  assert.deepEqual(said, []);
});
