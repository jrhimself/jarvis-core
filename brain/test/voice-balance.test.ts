/**
 * The voice's balance: read, worked out into a pace, and warned about once.
 *
 * Everything here is the arithmetic and the memory around it. The service is
 * never asked; its answer is a fixture.
 */

process.env["JARVIS_TIMEZONE"] = "Europe/Amsterdam";

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import type { VoiceCredits } from "@jarvis/shared";

import { warnIfDue } from "../dist/meters.js";
import { voiceCreditsAnswer } from "../dist/meter-tools.js";
import {
  configureVoiceCreditsStore,
  creditsFrom,
  forgetVoiceCredits,
  noteSaid,
  onVoiceCredits,
  periodStartOf,
  publishVoiceCredits,
  readSaid,
  VOICE_MIN_CREDITS,
  wakingHours,
  warningFor,
} from "../dist/voice/balance.js";
import { readSubscription } from "../dist/voice/elevenlabs.js";

const RESET = new Date("2027-01-18T10:00:00Z");
const LIMIT = 30_000;

afterEach(() => forgetVoiceCredits());

function credits(used: number, now: string): VoiceCredits {
  return creditsFrom({ left: LIMIT - used, limit: LIMIT, resetsAt: RESET }, "credits", new Date(now));
}

test("the subscription's answer is read as credits left, the allowance and the reset", () => {
  const balance = readSubscription({ character_count: 9_840, character_limit: 30_000, next_character_count_reset_unix: 1_800_000_000 });
  assert.deepEqual(balance, { left: 20_160, limit: 30_000, resetsAt: new Date(1_800_000_000 * 1000) });
  assert.equal(readSubscription({ character_count: "9840", character_limit: 30_000 }), null);
  assert.equal(readSubscription(null), null);
  assert.equal(readSubscription({ character_count: 40_000, character_limit: 30_000 })?.left, 0, "never below nothing");
  assert.equal(readSubscription({ character_count: 1, character_limit: 2 })?.resetsAt, null, "no reset said is no reset");
});

test("the period is the month before the reset", () => {
  assert.equal(periodStartOf(RESET).toISOString(), "2026-12-18T10:00:00.000Z");
});

test("a balance that lasts until the reset is ok, with the pace it was spent at", () => {
  // Eleven days in, 9.840 spent: 895 a day, 22 days left at that pace, 20 to the reset.
  const c = credits(9_840, "2026-12-29T10:00:00Z");
  assert.equal(c.level, "ok");
  assert.equal(c.left, 20_160);
  assert.equal(Math.round(c.perDay ?? 0), 895);
  assert.equal(c.runsOutAt, null);
  assert.equal(c.periodStart, "2026-12-18T10:00:00.000Z");
});

test("a pace that runs out before the reset is low, and says when", () => {
  // Nine days in, 16.800 spent: 1.867 a day, gone in seven, three weeks before the reset.
  const c = credits(16_800, "2026-12-27T10:00:00Z");
  assert.equal(c.level, "low");
  assert.equal(c.runsOutAt?.slice(0, 10), "2027-01-03");
});

test("the first days of a period are not judged on their pace", () => {
  // One busy first day looks like the month gone in a fortnight; it is not warned about.
  const c = credits(2_500, "2026-12-19T12:00:00Z");
  assert.notEqual(c.runsOutAt, null);
  assert.equal(c.level, "ok");
});

test("less than a sentence's worth is out, whatever the pace", () => {
  const c = credits(LIMIT - (VOICE_MIN_CREDITS - 1), "2027-01-09T10:00:00Z");
  assert.equal(c.level, "out");
});

test("a silent service is unknown and keeps the last balance it gave", () => {
  const last = { left: 20_160, limit: 30_000, at: "2026-12-29T06:55:00.000Z" };
  const c = creditsFrom(null, "credits", new Date("2026-12-29T07:14:00Z"), last);
  assert.equal(c.level, "unknown");
  assert.equal(c.left, null);
  assert.deepEqual(c.lastKnown, last);
});

test("a voice that counts dollars has no pace and no reset", () => {
  const c = creditsFrom({ left: 3.2, limit: null, resetsAt: null }, "dollars", new Date("2026-12-29T07:14:00Z"));
  assert.equal(c.level, "ok");
  assert.equal(c.perDay, null);
  assert.equal(creditsFrom({ left: 0.001, limit: null, resetsAt: null }, "dollars", new Date()).level, "out");
});

test("the warning is said once for low and once for out, never low after out", () => {
  const low = credits(16_800, "2026-12-27T10:00:00Z");
  const said = warningFor(low, [], "nl");
  assert.equal(said?.key, "low");
  assert.match(said?.text ?? "", /^Ter info: in dit tempo is mijn stem rond 3 januari op, 15 dagen voor de reset\.$/);
  assert.equal(warningFor(low, ["low"], "nl"), null);
  assert.equal(warningFor(low, ["out"], "nl"), null);

  const out = credits(LIMIT, "2027-01-09T10:00:00Z");
  assert.equal(warningFor(out, ["low"], "en")?.text, "My voice credits have run out. Until 18 January you will hear the browser voice.");
  assert.equal(warningFor(out, ["low", "out"], "en"), null);
  assert.equal(warningFor(credits(9_840, "2026-12-29T10:00:00Z"), [], "nl"), null, "nothing to say about a balance that lasts");
});

test("nothing is said at night, nothing is remembered that nobody heard, and nothing twice", () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-warned-"));
  try {
    configureVoiceCreditsStore(dir);
    const low = credits(16_800, "2026-12-27T10:00:00Z");
    const lines: string[] = [];

    // 03:00 in Amsterdam.
    assert.equal(wakingHours(new Date("2026-12-27T02:00:00Z")), false);
    assert.equal(warnIfDue(low, new Date("2026-12-27T02:00:00Z"), "nl", (t) => (lines.push(t), true)), false);

    // An empty room: not said, so not remembered.
    assert.equal(warnIfDue(low, new Date("2026-12-27T10:00:00Z"), "nl", () => false), false);
    assert.deepEqual(readSaid(low.resetsAt), []);

    assert.equal(warnIfDue(low, new Date("2026-12-27T10:00:00Z"), "nl", (t) => (lines.push(t), true)), true);
    assert.equal(warnIfDue(low, new Date("2026-12-27T11:00:00Z"), "nl", (t) => (lines.push(t), true)), false);
    assert.equal(lines.length, 1);
    assert.deepEqual(readSaid(low.resetsAt), ["low"]);

    // A new period starts with nothing said.
    assert.deepEqual(readSaid("2027-02-18T10:00:00.000Z"), []);
    noteSaid("2027-02-18T10:00:00.000Z", "out");
    assert.deepEqual(readSaid("2027-02-18T10:00:00.000Z"), ["out"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("screens hear a new balance, and not the same one again", () => {
  const heard: VoiceCredits[] = [];
  onVoiceCredits((c) => heard.push(c));
  publishVoiceCredits(credits(9_840, "2026-12-29T10:00:00Z"));
  publishVoiceCredits(credits(9_840, "2026-12-29T10:05:00Z"));
  publishVoiceCredits(credits(9_900, "2026-12-29T10:10:00Z"));
  assert.equal(heard.length, 2);
});

test("asked out loud, the answer carries the figures the header shows", () => {
  const said = voiceCreditsAnswer(credits(16_800, "2026-12-27T10:00:00Z"));
  const text = said.content[0]?.text ?? "";
  assert.match(text, /used 16\.800 of its 30\.000 credits \(56%\); 13\.200 are left/);
  assert.match(text, /runs out around 3 januari, 15 days before the reset on 18 januari/);
  assert.deepEqual(
    said.structuredContent?.facts.map((f) => f.label),
    ["Voice used", "Credits used", "Resets"],
  );
  assert.match(voiceCreditsAnswer(null).content[0]?.text ?? "", /Nothing meters this voice/);
});
