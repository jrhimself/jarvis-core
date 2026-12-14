/**
 * Turning what was held back during a call into one thing to say.
 *
 * The model's part cannot be tested here and is not meant to be: what can is
 * what it is asked, what is done with its answer, and that the lines are still
 * said when it does not answer at all.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  catchUp,
  catchUpInstructions,
  catchUpPrompt,
  plainCatchUp,
  spokenFrom,
  type Held,
} from "../dist/catch-up.js";

const NOW = 10_000_000;
const HELD: Held[] = [
  { text: "Pull request 12 is ready for you to look at.", at: NOW - 25 * 60_000 },
  { text: "De wasmachine is klaar.", at: NOW - 20_000 },
];

test("the prompt lists the held lines oldest first, with how long each waited", () => {
  const prompt = catchUpPrompt(HELD, NOW);
  assert.match(prompt, /- \(25 minutes ago\) Pull request 12 is ready/);
  assert.match(prompt, /- \(just now\) De wasmachine is klaar\./);
  assert.ok(prompt.indexOf("Pull request") < prompt.indexOf("wasmachine"));
});

test("the instructions ask for an apology, one flowing message and the right language", () => {
  const nl = catchUpInstructions("Sam", "nl");
  assert.match(nl, /Sam has just finished a call/);
  assert.match(nl, /apology for interrupting/);
  assert.match(nl, /Sorry dat ik je even moet storen, maar/);
  assert.match(nl, /no list/);
  assert.match(nl, /Speak Dutch/);
  assert.match(catchUpInstructions("Sam", "en"), /Speak English/);
});

test("a spoken answer is kept as it is", () => {
  assert.equal(spokenFrom("Sorry dat ik stoor, maar de wasmachine is klaar."), "Sorry dat ik stoor, maar de wasmachine is klaar.");
});

test("a list or markdown from the model is made sayable", () => {
  assert.equal(spokenFrom("- Sorry, but **one**.\n- And two.\n\n"), "Sorry, but one. And two.");
  assert.equal(spokenFrom("1. First.\n2) Second."), "First. Second.");
  assert.equal(spokenFrom('"Sorry, but the door is open."'), "Sorry, but the door is open.");
});

test("an empty or endless answer is refused", () => {
  assert.equal(spokenFrom(""), "");
  assert.equal(spokenFrom("   \n "), "");
  assert.equal(spokenFrom("word ".repeat(1000)), "");
});

test("the plain version puts an apology of its own before the lines", () => {
  const said = plainCatchUp(HELD, "nl", () => 0);
  assert.equal(said, "Sorry dat ik je even stoor, maar ik heb nog iets voor je. Pull request 12 is ready for you to look at. De wasmachine is klaar.");
  assert.match(plainCatchUp(HELD, "en", () => 0.99), /^Pardon the interruption, but I held this back during your call\. Pull request 12/);
  assert.equal(plainCatchUp([], "en"), "");
});

test("the model's answer is what is said", async () => {
  let system = "";
  let prompt = "";
  const said = await catchUp(HELD, "nl", {
    persona: "You are JARVIS.",
    owner: "Sam",
    now: () => NOW,
    ask: async (s, p) => {
      system = s;
      prompt = p;
      return "Sorry dat ik je even stoor, maar pull request twaalf staat klaar en de wasmachine is net klaar.";
    },
  });
  assert.equal(said, "Sorry dat ik je even stoor, maar pull request twaalf staat klaar en de wasmachine is net klaar.");
  assert.match(system, /^You are JARVIS\.\n\n## Right now/);
  assert.match(prompt, /25 minutes ago/);
});

test("without the model the lines are still said", async () => {
  const failing = await catchUp(HELD, "en", {
    persona: "",
    owner: "Sam",
    ask: async () => {
      throw new Error("offline");
    },
  });
  assert.match(failing, /Pull request 12 is ready for you to look at\. De wasmachine is klaar\.$/);

  const empty = await catchUp(HELD, "en", { persona: "", owner: "Sam", ask: async () => "" });
  assert.match(empty, /De wasmachine is klaar\.$/);
});

test("nothing held is nothing to say", async () => {
  let asked = false;
  const said = await catchUp([], "nl", {
    persona: "",
    owner: "Sam",
    ask: async () => {
      asked = true;
      return "x";
    },
  });
  assert.equal(said, "");
  assert.equal(asked, false);
});
