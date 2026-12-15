/**
 * The wire protocol between the HUD and the brain.
 *
 * The parser is the only thing standing between a browser page and the rest of
 * the brain, so what it refuses matters as much as what it accepts. `say` in
 * particular carries a language that ends up in a URL: anything other than the
 * two we know must not get through.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseClientMessage } from "@jarvis/shared";

test("a language switch names one of the languages, or is refused", () => {
  assert.deepEqual(parseClientMessage({ kind: "set_lang", lang: "nl" }), { kind: "set_lang", lang: "nl" });
  assert.deepEqual(parseClientMessage({ kind: "set_lang", lang: "en" }), { kind: "set_lang", lang: "en" });
  assert.equal(parseClientMessage({ kind: "set_lang", lang: "de" }), null);
  assert.equal(parseClientMessage({ kind: "set_lang" }), null);
});

test("a page's own language is one of the languages or null, nothing else", () => {
  assert.deepEqual(parseClientMessage({ kind: "session_lang", lang: "en" }), { kind: "session_lang", lang: "en" });
  assert.deepEqual(parseClientMessage({ kind: "session_lang", lang: null }), { kind: "session_lang", lang: null });
  assert.equal(parseClientMessage({ kind: "session_lang", lang: "de" }), null);
  assert.equal(parseClientMessage({ kind: "session_lang" }), null);
});

test("a say without a language leaves it to the brain", () => {
  const parsed = parseClientMessage({ kind: "say", text: "Goedemorgen.", turnId: "t1" });
  assert.deepEqual(parsed, { kind: "say", text: "Goedemorgen.", turnId: "t1" });
});

test("a say carries the language when it names one", () => {
  const parsed = parseClientMessage({
    kind: "say",
    text: "All systems online.",
    turnId: "t2",
    lang: "en",
  });
  assert.deepEqual(parsed, {
    kind: "say",
    text: "All systems online.",
    turnId: "t2",
    lang: "en",
  });
});

test("a say with an unknown language is refused outright", () => {
  // Not silently corrected to Dutch: a language we do not know means the page
  // is not the page we wrote, and guessing on its behalf is how odd things
  // reach the voice API.
  assert.equal(
    parseClientMessage({ kind: "say", text: "Hallo", turnId: "t3", lang: "de" }),
    null,
  );
});

test("a say needs text and a turn", () => {
  assert.equal(parseClientMessage({ kind: "say", text: "   ", turnId: "t4" }), null);
  assert.equal(parseClientMessage({ kind: "say", text: "Hallo", turnId: "" }), null);
  assert.equal(parseClientMessage({ kind: "say", turnId: "t5" }), null);
});

test("a pack action names a pack, an action and one id, and nothing else gets through", () => {
  const ok = { kind: "pack_action", requestId: "r1", pack: "agents", action: "focus", id: "6f1c-22ab" };
  assert.deepEqual(parseClientMessage({ ...ok, extra: "ignored" }), ok);
  assert.equal(parseClientMessage({ ...ok, pack: "Agents" }), null);
  assert.equal(parseClientMessage({ ...ok, action: "rm -rf" }), null);
  assert.equal(parseClientMessage({ ...ok, id: "a/b" }), null);
  assert.equal(parseClientMessage({ ...ok, id: "x".repeat(81) }), null);
  assert.equal(parseClientMessage({ ...ok, requestId: "" }), null);
  assert.equal(parseClientMessage({ ...ok, id: 7 }), null);
});

test("a pack action may carry one typed line, and only a clean one", () => {
  const ok = { kind: "pack_action", requestId: "r2", pack: "agents", action: "rename", id: "6f1c-22ab" };
  assert.deepEqual(parseClientMessage({ ...ok, text: "  HUD:   right-click menu " }), { ...ok, text: "HUD: right-click menu" });
  assert.deepEqual(parseClientMessage({ ...ok, text: "x".repeat(80) }), { ...ok, text: "x".repeat(80) });
  assert.equal(parseClientMessage({ ...ok, text: "x".repeat(81) }), null);
  assert.equal(parseClientMessage({ ...ok, text: "   " }), null);
  assert.equal(parseClientMessage({ ...ok, text: "two\nlines" }), null);
  assert.equal(parseClientMessage({ ...ok, text: "tab\there" }), null);
  assert.equal(parseClientMessage({ ...ok, text: "bidi\u202Eevil" }), null);
  assert.equal(parseClientMessage({ ...ok, text: "sep\u2028x" }), null);
  assert.equal(parseClientMessage({ ...ok, text: 42 }), null);
  assert.equal(parseClientMessage({ ...ok, text: null }), null);
});

test("a model switch carries an id, never free text", () => {
  assert.deepEqual(parseClientMessage({ kind: "set_model", model: "claude-opus-5-5" }), {
    kind: "set_model",
    model: "claude-opus-5-5",
  });
  assert.deepEqual(parseClientMessage({ kind: "set_model", model: "sonnet" }), { kind: "set_model", model: "sonnet" });
  assert.equal(parseClientMessage({ kind: "set_model", model: "" }), null);
  assert.equal(parseClientMessage({ kind: "set_model", model: "opus --dangerously" }), null);
  assert.equal(parseClientMessage({ kind: "set_model", model: 5 }), null);
  assert.equal(parseClientMessage({ kind: "set_model" }), null);
});
