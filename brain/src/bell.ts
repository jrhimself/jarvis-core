/**
 * What every doorbell on the brain's server has in common.
 *
 * A doorbell is a route a machine rings rather than a page a person opens: one
 * path, one method, one bearer token, a small JSON body and no reply worth
 * waiting for. The runner report was the first; whatever rings next should not
 * grow its own way of reading a token or a body, because the one place this goes
 * wrong is the place it is copied slightly differently.
 */

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

/** Compares without leaking where two tokens start to differ. */
export function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The bearer token on a request, or the empty string when there is none.
 *
 * Split by hand rather than matched: the header is whatever the caller sent, and
 * a pattern with a run of whitespace before a greedy rest backtracks over a
 * header made of spaces.
 */
export function bearer(req: IncomingMessage): string {
  const header = (req.headers.authorization ?? "").trim();
  const gap = header.search(/\s/);
  if (gap < 0 || header.slice(0, gap).toLowerCase() !== "bearer") return "";
  return header.slice(gap).trim();
}

/** Reads a request body, refusing anything over `maxBytes` rather than buffering it. */
export function readBody(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}
