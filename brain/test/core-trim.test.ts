/**
 * The core keeps itself small, and nobody is asked which fact can go.
 *
 * The model's choice is faked here; what is checked is everything around it:
 * that a trim only ever demotes, only what is core right now, never more than
 * was needed, and that a demoted fact is still in memory to be found.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CORE_BUDGET,
  CORE_SOFT_MAX,
  CORE_TARGET,
  coreExcess,
  parseChoice,
  trimCore,
} from "../dist/memory/core-trim.js";
import type { MemoryStore } from "../dist/memory/store.js";
import { tempStore } from "./helpers.ts";

function fill(store: MemoryStore, count: number, body = "iets"): number[] {
  const ids: number[] = [];
  for (let n = 0; n < count; n += 1) {
    ids.push(store.remember({ kind: "feit", subject: `feit ${n}`, body, core: true }).id);
  }
  return ids;
}

test("a core within bounds needs nothing taken out, and is not sent to the model", async () => {
  const store = tempStore();
  try {
    fill(store, CORE_SOFT_MAX);
    assert.equal(coreExcess(store.core()), 0);

    let asked = false;
    const result = await trimCore(store, async () => {
      asked = true;
      return "[]";
    });
    assert.equal(asked, false);
    assert.deepEqual(result, { demoted: [], needed: 0 });
    assert.equal(store.core().length, CORE_SOFT_MAX);
  } finally {
    store.close();
  }
});

test("past the ceiling the core is brought back to the target, below it", async () => {
  const store = tempStore();
  try {
    const ids = fill(store, CORE_SOFT_MAX + 2);
    const needed = CORE_SOFT_MAX + 2 - CORE_TARGET;
    assert.equal(coreExcess(store.core()), needed);

    let prompt = "";
    const result = await trimCore(store, async (_system, question) => {
      prompt = question;
      return JSON.stringify(ids.slice(-needed).map((id) => ({ id, reason: "detail" })));
    });

    assert.ok(prompt.includes(`Haal er ${needed} uit`), "the model is told how many");
    assert.equal(result.needed, needed);
    assert.equal(result.demoted.length, needed);
    assert.equal(store.core().length, CORE_TARGET);
    assert.equal(store.counts().facts, CORE_SOFT_MAX + 2, "demoting removes nothing");
    assert.equal(store.byId(ids.at(-1)!)!.core, false);
  } finally {
    store.close();
  }
});

test("a choice outside the core, repeated or too long is cut down to what was asked", async () => {
  const store = tempStore();
  try {
    const outside = store.remember({ kind: "feit", subject: "los", body: "geen kern" }).id;
    const ids = fill(store, CORE_SOFT_MAX + 1);
    const needed = coreExcess(store.core());

    const result = await trimCore(store, async () =>
      `Hier is mijn keuze:\n${JSON.stringify([outside, 9999, ids[0], ids[0], ...ids.slice(1)])}`,
    );

    assert.equal(result.demoted.length, needed, "never more than needed");
    assert.equal(result.demoted[0]!.id, ids[0], "in the order given, once");
    assert.equal(store.byId(outside)!.core, false);
    assert.equal(store.core().length, CORE_SOFT_MAX + 1 - needed);
  } finally {
    store.close();
  }
});

test("a model that answers nothing useful leaves the core as it was", async () => {
  const store = tempStore();
  try {
    fill(store, CORE_SOFT_MAX + 1);
    const result = await trimCore(store, async () => "Welke mag eruit? Dat beslis ik liever niet.");
    assert.equal(result.demoted.length, 0);
    assert.ok(result.needed > 0, "and says how far short it fell");
    assert.equal(store.core().length, CORE_SOFT_MAX + 1);
  } finally {
    store.close();
  }
});

test("a model that cannot be reached throws, and nothing is demoted", async () => {
  const store = tempStore();
  try {
    fill(store, CORE_SOFT_MAX + 1);
    await assert.rejects(
      trimCore(store, async () => {
        throw new Error("subscription access disabled");
      }),
      /subscription access disabled/,
    );
    assert.equal(store.core().length, CORE_SOFT_MAX + 1);
  } finally {
    store.close();
  }
});

test("a few long facts are too many as well", () => {
  const store = tempStore();
  try {
    fill(store, 12, "x".repeat(Math.ceil(CORE_BUDGET / 10)));
    const excess = coreExcess(store.core());
    assert.ok(excess > 0, "over the character budget with only twelve facts");
    assert.ok(excess < 12, "but not all of them");
  } finally {
    store.close();
  }
});

test("the choice is read from objects or bare numbers, and junk is ignored", () => {
  assert.deepEqual(parseChoice('[{"id":3,"reason":"x"},7,{"id":"8"},null]'), [3, 7]);
  assert.deepEqual(parseChoice("geen json"), []);
  assert.deepEqual(parseChoice("[1, 2"), []);
});
