/**
 * The names delegated jobs go by: never one still in use or just given, and
 * from the other end of the list than the radar's, so the two stay apart.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CALLSIGNS, capitalised, pickCallsign, RECENT_NAMES, runnerName } from "../dist/dev/callsigns.js";
import { createDevTask, takenCallsigns, updateDevTask } from "../dist/dev/store.js";
import { devDb } from "./helpers.ts";

test("names come from the back of the list, skipping the ones taken", () => {
  assert.equal(pickCallsign([]), "CYGNUS");
  assert.equal(pickCallsign(["CYGNUS"]), "PERSEUS");
  assert.equal(pickCallsign(["cygnus", "PERSEUS "]), "HYDRA", "case and spaces do not hide a name");
});

test("with every star taken the last one is numbered", () => {
  assert.equal(pickCallsign(CALLSIGNS), "CYGNUS-2");
  assert.equal(pickCallsign([...CALLSIGNS, "CYGNUS-2"]), "CYGNUS-3");
});

test("a job without a call sign is named by its slot", () => {
  assert.equal(runnerName({ callsign: "VEGA", slot: 11 }), "VEGA");
  assert.equal(runnerName({ callsign: null, slot: 11 }), "runner 11");
  assert.equal(capitalised(runnerName({ slot: 12 })), "Runner 12");
});

test("open jobs and the latest few keep their names out of the next pick", () => {
  const db = devDb();
  const now = new Date("2026-12-14T12:00:00Z");
  const names: string[] = [];
  for (let i = 0; i < RECENT_NAMES + 2; i += 1) {
    const name = pickCallsign(takenCallsigns(db, RECENT_NAMES));
    names.push(name);
    const id = createDevTask(db, { instruction: `job ${i}`, size: "big", state: "delegated" }, now);
    // Only the first stays open; the rest end at once.
    updateDevTask(db, id, { slot: 11, callsign: name, ...(i === 0 ? {} : { state: "finished" }) }, now);
  }
  assert.equal(new Set(names).size, names.length, "no name given twice while it is recent or open");
  const taken = takenCallsigns(db, RECENT_NAMES);
  assert.ok(taken.includes(names[0] ?? ""), "the open job's name stays taken however old it is");
});
