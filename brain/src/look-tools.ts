/**
 * Showing itself when asked.
 *
 * The desk can draw JARVIS two ways: the swarm, a cloud of points, or the
 * figure, a faceless bust of grains of light. A person picks one from the menu
 * in the footer. "Show yourself" or "what do you look like" is the same choice
 * asked of JARVIS instead, and a question about how it looks is best answered
 * by looking like it -- so the tool changes the screen and the answer says it
 * in a sentence, rather than describing a picture nobody can see. What that
 * sentence says is the owner's: JARVIS can take several forms, and this is the
 * most human one it has.
 *
 * Every open screen hears the change and takes it as if it had been picked
 * from its own menu, so the figure goes back to the swarm after a minute there
 * as well. A screen that cannot draw the figure (the wall tablet) leaves it.
 */

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import type { OrbLook } from "@jarvis/shared";

export const LOOK_SERVER_NAME = "look";
export const LOOK_TOOLS = [`mcp__${LOOK_SERVER_NAME}__*`];

const LOOK = z.enum(["figure", "swarm"]);

type Listener = (look: OrbLook) => void;

/** Where a change of look is announced: the screens listen, the tool rings. */
export class Looks {
  readonly #listeners = new Set<Listener>();

  /** Tells every screen to show this look. */
  show(look: OrbLook): void {
    for (const listener of this.#listeners) listener(look);
  }

  /** How many screens are listening: one per open page. */
  get screens(): number {
    return this.#listeners.size;
  }

  /** Hears every change; hands back the way to stop. */
  onShow(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

let shared: Looks | null = null;

/** The deployment's one bell, shared by the tool and every open screen. */
export function looks(): Looks {
  shared ??= new Looks();
  return shared;
}

/** What the model is told after the screens were asked to change. Pure. */
export function lookShown(look: OrbLook, screens: number): string {
  if (screens === 0) {
    return (
      "No screen is open, so there is nothing to show yourself on. Say so in a sentence; " +
      "the next screen to open keeps its own look."
    );
  }
  if (look === "figure") {
    return (
      "The desk now shows you as the figure: a faceless bust of grains of light that takes the " +
      "desk's colour, listens with rings from its ears, thinks with bands of light round its " +
      "head and speaks with a quiet mouth. The person is looking at it. Answer in your own " +
      "words, in a sentence or two, that you can take several forms, but that this is the " +
      "most human form you have. It goes back to the swarm by itself after a minute; mention " +
      "that only if asked. The wall tablet keeps the swarm."
    );
  }
  return "The desk shows the swarm again. Say so in a sentence.";
}

export function createLookServer(bell: Looks) {
  const showYourself = tool(
    "show_yourself",
    "Change how you appear on the desk screen. Call it with figure when someone asks to see " +
      "you, asks you to show yourself, or asks what you look like -- 'laat jezelf zien', 'hoe " +
      "zie je eruit', 'show yourself', 'what do you look like'. Call it with swarm when they " +
      "ask for the swarm, the orb or the cloud back. Not for a question about anything else on " +
      "screen. The screen changes at once; then answer briefly in your own words.",
    { look: LOOK.describe("figure for the particle figure, swarm for the cloud of points") },
    async ({ look }) => {
      const open = bell.screens;
      if (open > 0) bell.show(look);
      return { content: [{ type: "text" as const, text: lookShown(look, open) }] };
    },
    { annotations: { readOnlyHint: false, openWorldHint: false } },
  );

  return createSdkMcpServer({
    name: LOOK_SERVER_NAME,
    version: "1.0.0",
    tools: [showYourself],
  });
}
