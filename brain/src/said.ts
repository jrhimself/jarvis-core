/**
 * What a meter already said out loud in its current period.
 *
 * A meter's warning is said once per period, and a restart in the middle of a
 * period must not say it again: so what was said is kept in a small file under
 * the data directory, keyed by the period it belongs to. A new period finds the
 * key changed and starts with nothing said.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** What was said in `period`, from the file at `path`. Empty for no path, no file or another period. */
export function readSaidIn(path: string, period: string): string[] {
  if (path === "") return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return [];
    const record = parsed as Record<string, unknown>;
    if (record["period"] !== period) return [];
    const keys = record["said"];
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** Remembers that `key` was said in `period`. A failure is logged under `who`, never thrown. */
export function noteSaidIn(path: string, period: string, key: string, who: string): void {
  if (path === "") return;
  const said = readSaidIn(path, period);
  if (!said.includes(key)) said.push(key);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ period, said })}\n`, "utf8");
  } catch (error) {
    console.error(`${who}: could not remember the warning:`, error);
  }
}
