/**
 * Reading a doorbell's token.
 *
 * Every doorbell trusts this one function with a header the caller wrote, so it
 * is tested on what a caller can send: any case, any whitespace, nothing at
 * all, and a header made to be slow.
 */

import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";

import { bearer } from "../dist/bell.js";

function asked(authorization?: string): IncomingMessage {
  return { headers: authorization === undefined ? {} : { authorization } } as IncomingMessage;
}

test("the token is read in any case, around any whitespace", () => {
  assert.equal(bearer(asked("Bearer abc")), "abc");
  assert.equal(bearer(asked("bearer   abc  ")), "abc");
  assert.equal(bearer(asked("  BEARER\tabc")), "abc");
});

test("anything that is not a bearer token reads as none", () => {
  for (const header of [undefined, "", "Bearer", "Bearer   ", "Bearerabc", "Basic abc"]) {
    assert.equal(bearer(asked(header)), "", `should be none: ${JSON.stringify(header)}`);
  }
});

test("a header of nothing but spaces is read at once", () => {
  const started = performance.now();
  assert.equal(bearer(asked(`bearer ${" ".repeat(200_000)}x`)), "x");
  assert.ok(performance.now() - started < 100);
});
