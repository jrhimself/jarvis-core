/**
 * The model picked on the screen, and the one the agents JARVIS directs run on.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { SettingStore } from "../dist/language.js";
import { AGENT_MODEL, MODEL_SETTING, ModelChoice, OFFERED_MODELS } from "../dist/model-choice.js";

function table(initial: Record<string, string> = {}): SettingStore & { rows: Map<string, string> } {
  const rows = new Map(Object.entries(initial));
  return {
    rows,
    setting: (key) => rows.get(key) ?? null,
    setSetting: (key, value) => {
      rows.set(key, value);
    },
  };
}

test("the agents JARVIS directs run on Opus 5.5", () => {
  assert.equal(AGENT_MODEL, "claude-opus-5-5");
  assert.ok(OFFERED_MODELS.some((option) => option.id === AGENT_MODEL));
});

test("nobody has chosen: the deployment's own model", () => {
  assert.equal(new ModelChoice(table(), "sonnet").current, "sonnet");
});

test("the deployment's own model is always among the options", () => {
  const options = new ModelChoice(table(), "sonnet").options;
  assert.deepEqual(options.at(-1), { id: "sonnet", label: "sonnet" });
  assert.equal(new ModelChoice(table(), "claude-opus-5-5").options.length, OFFERED_MODELS.length);
});

test("a choice is kept, outranks the start, and is heard", () => {
  const store = table();
  const choice = new ModelChoice(store, "sonnet");
  const heard: string[] = [];
  const forget = choice.onChange((model) => heard.push(model));
  assert.equal(choice.set("claude-opus-5-5"), true);
  assert.equal(store.rows.get(MODEL_SETTING), "claude-opus-5-5");
  assert.equal(choice.current, "claude-opus-5-5");
  assert.equal(choice.set("claude-opus-5-5"), false);
  forget();
  choice.set("sonnet");
  assert.deepEqual(heard, ["claude-opus-5-5"]);
});

test("a model the screen does not offer is refused, and a stale row ignored", () => {
  const choice = new ModelChoice(table({ [MODEL_SETTING]: "claude-made-up-1" }), "sonnet");
  assert.equal(choice.current, "sonnet");
  assert.equal(choice.set("claude-made-up-1"), false);
  assert.equal(choice.current, "sonnet");
});
