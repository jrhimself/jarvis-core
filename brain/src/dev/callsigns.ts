/**
 * The names delegated jobs go by.
 *
 * The coding sessions on a workstation have names on the screen already -- ORION,
 * VEGA, LYRA -- given by the radar that watches them, and those are the names the
 * owner knows his sessions by. A job handed to a runner went by its slot instead:
 * "runner 11" was a different job every afternoon, and looked like nothing else
 * round the orb. So a delegated job gets a call sign in the same style, chosen
 * when it is handed on and kept with it.
 *
 * The same stars, taken from the other end of the list. The radar hands its names
 * out from the front, so starting at the back keeps the two apart until both have
 * a dozen sessions at once; and a name is not given again while it is still in
 * use or was among the last few given, so the next job is not mistaken for the
 * one before it.
 */

export const CALLSIGNS = [
  "ORION", "VEGA", "LYRA", "ATLAS", "NOVA", "DELTA", "SIRIUS", "RIGEL", "ALTAIR", "DENEB", "CASTOR", "POLLUX",
  "SPICA", "CAPELLA", "ANTARES", "MIRA", "ELARA", "TITAN", "ARIEL", "JUNO", "CERES", "HYDRA", "PERSEUS", "CYGNUS",
] as const;

/** How many of the latest names stay out of the next pick. */
export const RECENT_NAMES = 6;

/**
 * The next call sign, given the ones that are taken.
 *
 * Only when every star is taken does a number appear, and then on the last one,
 * the way the radar numbers its first.
 */
export function pickCallsign(taken: Iterable<string>): string {
  const used = new Set([...taken].map((name) => name.trim().toUpperCase()));
  for (let i = CALLSIGNS.length - 1; i >= 0; i -= 1) {
    const name = CALLSIGNS[i];
    if (name !== undefined && !used.has(name)) return name;
  }
  const last = CALLSIGNS[CALLSIGNS.length - 1];
  let n = 2;
  while (used.has(`${last}-${n}`)) n += 1;
  return `${last}-${n}`;
}

/**
 * How a job is named in a sentence: by its call sign, or by its slot for a job
 * handed on before there were call signs.
 */
export function runnerName(job: { callsign?: string | null; slot?: number | null }): string {
  const sign = job.callsign?.trim();
  if (sign) return sign;
  return `runner ${job.slot ?? "?"}`;
}

/** A name at the start of a sentence. */
export function capitalised(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}
