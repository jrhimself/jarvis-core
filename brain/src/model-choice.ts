/**
 * Which model JARVIS answers on, and which model the agents he directs run on.
 *
 * Two different questions, kept apart on purpose. The conversation's model is
 * a matter of taste and of cost -- quick and cheap for the time of day, slower
 * and stronger for an evening of building -- so it is chosen on the screen and
 * kept in the deployment's database, where it survives a restart without
 * anybody editing a file. `JARVIS_MODEL` is where it starts until somebody
 * picks one.
 *
 * The agents JARVIS hands work to are another matter: the self-development
 * worker and the stand-in that looks a question up. They work unwatched, and
 * the work they hand back is acted on, so they always run on the strongest
 * model rather than on whatever the conversation was switched to for speed.
 */

import type { ModelOption } from "@jarvis/shared";

import { loadConfig } from "./config.js";
import type { SettingStore } from "./language.js";
import { memory } from "./memory/store.js";

/** What every agent JARVIS directs runs on, whatever the conversation is on. */
export const AGENT_MODEL = "claude-opus-5-5";

/** Where the screen's choice is kept in the settings table. */
export const MODEL_SETTING = "agent.model";

/** The models the screen offers, strongest first. */
export const OFFERED_MODELS: readonly ModelOption[] = [
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
];

type Listener = (model: string) => void;

/** The conversation's model, where it is kept, and who wants to hear it change. */
export class ModelChoice {
  readonly #listeners = new Set<Listener>();

  constructor(
    private readonly store: SettingStore,
    /** The deployment's own model, for as long as nobody has chosen. */
    private readonly fallback: string,
  ) {}

  /**
   * Everything the screen may pick from.
   *
   * The deployment's own model is always among them, even when it is an alias
   * or a model this list does not name: a choice the screen cannot show is a
   * choice it cannot go back to.
   */
  get options(): ModelOption[] {
    const offered = [...OFFERED_MODELS];
    if (!offered.some((option) => option.id === this.fallback)) {
      offered.push({ id: this.fallback, label: this.fallback });
    }
    return offered;
  }

  /** The model to answer on now; read from the table every time, like the language. */
  get current(): string {
    const stored = this.store.setting(MODEL_SETTING);
    return stored !== null && this.#allowed(stored) ? stored : this.fallback;
  }

  /**
   * Switches, and tells everyone listening. False when nothing changed or the
   * model is not one the screen offers: a page is not a way to put an
   * arbitrary string into the agent's options.
   */
  set(model: string): boolean {
    if (!this.#allowed(model) || model === this.current) return false;
    this.store.setSetting(MODEL_SETTING, model);
    for (const listener of this.#listeners) listener(model);
    return true;
  }

  /** Hears every change. Returns the way to stop hearing. */
  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #allowed(model: string): boolean {
    return this.options.some((option) => option.id === model);
  }
}

let shared: ModelChoice | null = null;

/** The deployment's model choice, kept in its own database. */
export function modelChoice(): ModelChoice {
  if (shared === null) {
    const config = loadConfig();
    shared = new ModelChoice(memory(config.memoryPath), config.model);
  }
  return shared;
}
