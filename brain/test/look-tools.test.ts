/**
 * Showing itself when asked.
 *
 * The tool is a bell: it changes nothing in the brain, it tells the open
 * screens. So what is worth holding is that every screen hears it, that a
 * screen gone stops hearing it, and that with no screen open the model is not
 * told it showed itself to nobody.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createLookServer, lookShown, Looks } from "../dist/look-tools.js";

async function call(bell: Looks, look: string): Promise<string> {
  const server = createLookServer(bell);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.instance.connect(serverSide), client.connect(clientSide)]);
  try {
    const result = (await client.callTool({ name: "show_yourself", arguments: { look } })) as {
      content: Array<{ text?: string }>;
    };
    return result.content[0]?.text ?? "";
  } finally {
    await client.close();
  }
}

test("every open screen hears JARVIS show itself", async () => {
  const bell = new Looks();
  const desk: string[] = [];
  const tablet: string[] = [];
  bell.onShow((look) => desk.push(look));
  bell.onShow((look) => tablet.push(look));

  const said = await call(bell, "figure");
  assert.deepEqual(desk, ["figure"]);
  assert.deepEqual(tablet, ["figure"]);
  assert.match(said, /figure/);
  assert.match(said, /own words/, "the model answers in a sentence, it does not read this out");
  assert.match(said, /several forms/, "it says it can take more than one form");
  assert.match(said, /most human/, "and that this one is the most human");

  await call(bell, "swarm");
  assert.deepEqual(desk, ["figure", "swarm"]);
});

test("a screen that closed hears nothing more", async () => {
  const bell = new Looks();
  const heard: string[] = [];
  const stop = bell.onShow((look) => heard.push(look));
  assert.equal(bell.screens, 1);
  stop();
  assert.equal(bell.screens, 0);
  await call(bell, "figure");
  assert.deepEqual(heard, []);
});

test("with no screen open the model is told there was nothing to show", async () => {
  const said = await call(new Looks(), "figure");
  assert.match(said, /No screen is open/);
  assert.equal(lookShown("figure", 0), said);
  assert.doesNotMatch(lookShown("swarm", 2), /No screen/);
});

test("a look that is not one is refused before any screen hears it", async () => {
  const bell = new Looks();
  const heard: string[] = [];
  bell.onShow((look) => heard.push(look));
  const said = await call(bell, "hologram");
  assert.deepEqual(heard, []);
  assert.notEqual(said, lookShown("figure", 1));
});
