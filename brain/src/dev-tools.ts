/**
 * Asking JARVIS to build something, and letting him build it.
 *
 * This is the tool surface for the thing that was asked for in so many words: to be
 * able to say "I want you to be able to do X" the way he would say it to a runner,
 * and have it happen -- and, when something turns out to be beyond him, to have him
 * go and fix that rather than only report it.
 *
 * The route is not the model's to pick. `propose_dev_task` and `close_gap` take a
 * description of the *shape* of the job -- which repository, which files, does it
 * need a package, a secret, another machine -- and `dev/guard.ts` decides from that
 * whether it is a small fix JARVIS does himself or a big one that goes to a runner
 * elsewhere. A model that is asked "is this small?" answers with the answer that
 * gets the work started; a model asked "does this need a new dependency?" has to lie
 * about the world instead, and the diff is checked against the same rules afterwards
 * either way.
 *
 * Two doors, with different locks. Something the owner asks for takes two turns,
 * like `ha-control.ts`: one tool call to register the intent, a spoken question,
 * and a later turn to carry it out. Something JARVIS finds he cannot do takes one:
 * `close_gap` starts the work at once, because an assistant that stops to ask
 * permission for every missing ability is an assistant that reports gaps instead of
 * closing them. What keeps that door safe is what it cannot reach -- nothing it
 * starts is merged or deployed without the owner's yes -- and the brakes in
 * `dev/store.ts`: one attempt per gap at a time, two per week, a handful a day.
 *
 * Merging is the one that matters most, and it keeps both turns: merging means
 * JARVIS restarts on code he wrote himself. Which pull request is merged is a
 * separate question from whether it may be -- `propose_merge` takes any open
 * one, named however it was said, because a runner's work and a pack's pull
 * request wait for exactly the same yes as a fix written here.
 */

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import type { Config } from "./config.js";
import { DAILY_LIMIT, MAX_FILES, slugify } from "./dev/guard.js";
import { capitalised, runnerName } from "./dev/callsigns.js";
import { SelfDevelopment } from "./dev/run.js";
import { describePullRequest } from "./dev/pull-requests.js";
import { answerFirst, lookUp } from "./dev/stand-in.js";
import { language } from "./language.js";
import { DAILY_GAPS, GAP_ATTEMPTS, type DevTask } from "./dev/store.js";
import { describeTarget, readTargetKey, targetKey } from "./dev/trial.js";

/** What was proposed, so a later turn can carry out that and nothing else. */
export interface PendingDevAction {
  kind: "task" | "merge";
  /** The instruction for a task; which pull request, as `targetKey` writes it, for a merge. */
  key: string;
  /**
   * The route the guard chose when the job was proposed.
   *
   * Carried rather than recomputed. The shape of a job is described once, by the
   * turn that asked the user about it; deciding again at execution time would mean
   * asking the model a second time and letting the second answer win, which is
   * exactly the loophole the guard exists to close.
   */
  route?: { size: "small" } | { size: "big"; reason: string };
  askedInTurn: string;
}

export interface DevContext {
  turnId: string;
  pending: PendingDevAction | null;
  setPending: (action: PendingDevAction | null) => void;
}

export const DEV_SERVER_NAME = "selfdev";

/** How long a turn waits for the answer to a question whose ability is being learned. */
const ANSWER_WAIT_MS = 40_000;
export const DEV_TOOLS = [`mcp__${DEV_SERVER_NAME}__*`];

function ok(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function refused(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true };
}

/** One task as short facts, for the model to speak from. */
/** A delegated job by its name, with the slot the runner tools take when it has a name. */
function onSlot(task: DevTask): string {
  const name = runnerName(task);
  return task.callsign && task.slot !== null ? `${name} (slot ${task.slot})` : name;
}

export function describeTask(task: DevTask): string {
  const head = `"${task.instruction}"`;
  switch (task.state) {
    case "running":
      return `${head}: working on it now -- ${task.detail}.`;
    case "awaiting":
      return task.prUrl === null
        ? `${head}: done, but without a pull request -- ${task.detail}.`
        : `${head}: done and green, waiting for your approval. ${task.prUrl}`;
    case "merged":
      return `${head}: ${task.detail}.`;
    case "abandoned":
      return `${head}: dropped, ${task.detail}.`;
    case "delegated":
      return `${head}: handed to ${onSlot(task)}, because ${task.detail}.`;
    case "finished":
      return `${head}: ${runnerName(task)} finished it -- ${task.detail}.`;
    default:
      return `${head}: failed, ${task.detail}.`;
  }
}

/**
 * The job a missing ability becomes.
 *
 * The ability first and the request second, and said in so many words, because
 * the first gap handed to a runner came back as an answer: it looked up what was
 * asked, reported it, and left JARVIS exactly as unable as before. An answer is
 * welcome on the way; the ability is the job.
 */
export function abilityInstruction(ability: string, request: string, runner: boolean): string {
  return [
    `Give JARVIS the ability to ${ability.replace(/^to\s+/i, "")}, so that he does it himself from now on.`,
    `What made this come up: ${request}`,
    "Build the general ability, not an answer to this one request: a tool in JARVIS' own code, or " +
      "in a pack, that the next request of this kind reaches without anyone's help.",
    "Build it as generically as you can: the widest ability this request is one case of, with the " +
      "specifics -- a place, a topic, a device, a name -- as parameters rather than written into the code. " +
      "If a wider ability covers this and many other requests, build that one.",
    ...(runner
      ? [
          "If you can answer the request while you build it, put the answer in your DONE line too, " +
            "after what you built, so it reaches the user now.",
        ]
      : []),
  ].join("\n");
}

/**
 * Whether a gap may be worked on now, and if not, what to say instead.
 *
 * Pure, so the brakes can be tested without a database: `recent` is every
 * attempt at this gap in the last week, `today` the number of gaps started
 * today. The order is the order the reasons matter in -- an attempt that is
 * still running is the answer to "why not again", whatever the counts say.
 */
export function gapBrake(recent: readonly DevTask[], today: number): string | null {
  const open = recent.find((task) => ["running", "awaiting", "delegated"].includes(task.state));
  if (open !== undefined) {
    return `This gap is already being worked on: ${describeTask(open)} Say so, and do not start it again.`;
  }
  if (recent.length >= GAP_ATTEMPTS) {
    return (
      `This gap was tried ${recent.length} times this week and is still open. Do not try again: ` +
      "tell the user what you cannot do, what was tried, and ask how he wants it solved."
    );
  }
  if (today >= DAILY_GAPS) {
    return (
      `${today} gaps were started today, which is the most in one day. Say what you cannot do ` +
      "yet and that you will not start more work on it today; ask whether it should wait until tomorrow."
    );
  }
  return null;
}

export function createDevServer(
  config: Config,
  dev: SelfDevelopment,
  context: () => DevContext,
) {
  const propose = tool(
    "propose_dev_task",
    "Register a piece of work the user asked for, before asking him about it: a " +
      "feature, an automation, a change to how you behave. For something you ran into " +
      "yourself -- an ability you turned out not to have, a fact you could not find -- " +
      "use close_gap instead, which does not wait for a yes. Describe the shape of the " +
      "job honestly -- the answer decides whether you do it yourself or hand it to a " +
      "runner, and it is checked against the real diff afterwards. An investigation has " +
      "no file list yet, which routes it to a runner; that is the honest answer, not a " +
      "guess dressed up as one. Call this, then say out loud in one sentence what you " +
      "understood and which route it takes, and stop. Carry it out with start_dev_task " +
      "once the user has said yes.",
    {
      instruction: z.string().min(1)
        .describe("The job, in the user's own words, as literally as you can keep it"),
      repo: z.enum(["jarvis", "other"])
        .describe("'jarvis' only when the change lives in this assistant's own source"),
      files: z.array(z.string()).default([])
        .describe(
          "Repo-relative paths you expect to change, as far as you can tell; empty for an " +
            "investigation, which changes nothing until it has found something",
        ),
      needsNewDependency: z.boolean().default(false)
        .describe("True when a package that is not installed would be needed"),
      needsNewSecret: z.boolean().default(false)
        .describe("True when a new token, key or account would be needed"),
      needsOutsideWork: z.boolean().default(false)
        .describe("True when hardware, another machine or another service is involved"),
    },
    async (args) => {
      const { turnId, setPending } = context();
      const verdict = dev.judge(
        {
          repo: args.repo,
          files: args.files,
          needsNewDependency: args.needsNewDependency,
          needsNewSecret: args.needsNewSecret,
          needsOutsideWork: args.needsOutsideWork,
        },
        new Date(),
      );
      setPending({ kind: "task", key: args.instruction, route: verdict, askedInTurn: turnId });

      if (verdict.size === "small") {
        return ok(
          "A small fix: you do it yourself. Say out loud what you will build and that it " +
            "becomes a pull request he sees first, ask whether you may start, and stop there.",
        );
      }
      if (!dev.canDelegate) {
        return ok(
          `Too big to do here (${verdict.reason}) and there is no runner to hand it to. ` +
            "Say so, and ask whether you should note it down.",
        );
      }
      return ok(
        `A big job, because ${verdict.reason}. Say out loud that you will not do it here and ` +
          "why, that you will hand it to a runner, ask whether that is all right, and stop there.",
      );
    },
    { annotations: { readOnlyHint: false, idempotentHint: true } },
  );

  const start = tool(
    "start_dev_task",
    "Carry out the work registered with propose_dev_task, on the route the guard " +
      "chose: a small fix runs here and ends in a pull request, a big one is handed " +
      "to a runner elsewhere. Needs a spoken yes from an earlier turn. This takes " +
      "minutes -- say that you have started and that you will come back to it, then " +
      "stop; do not wait for it inside this turn.",
    {
      instruction: z.string().min(1).describe("Must match what was passed to propose_dev_task"),
      confirmed: z.boolean().default(false)
        .describe("True only after the user answered yes to a question you asked in an earlier turn"),
    },
    async (args) => {
      const { turnId, pending, setPending } = context();
      const matches =
        pending !== null &&
        pending.kind === "task" &&
        pending.key.trim() === args.instruction.trim();
      if (!matches || pending?.askedInTurn === turnId) {
        return refused(
          "This has to be proposed first. Call propose_dev_task, ask out loud, and try " +
            "again once he has answered in a later turn.",
        );
      }
      if (!args.confirmed) return refused("He has not confirmed anything yet. Ask, then set confirmed to true.");
      setPending(null);

      const now = new Date();
      const route = pending.route ?? { size: "big" as const, reason: "I no longer know how big this was" };
      if (route.size === "big") {
        const handed = await dev.delegateBig(args.instruction, route.reason, now);
        return handed.ok
          ? ok(`${handed.name} has it, in slot ${handed.slot}, because ${route.reason}.`)
          : refused(handed.error);
      }

      const started = dev.startSmall(args.instruction, now);
      return ok(
        `Started (task ${started.id}). Say that you are working on it and that you will ` +
          "report back once a pull request is ready. Ask dev_status later for where it stands; invent nothing.",
      );
    },
    { annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  );

  const gap = tool(
    "close_gap",
    "Give yourself an ability you just found you lack, without asking first: something the " +
      "user asked that you cannot do, or cannot know, with anything you have. Try your other " +
      "tools first -- this is for when none of them gets there. It always builds, as generically " +
      "as possible: name the widest ability this request is one case of -- 'search and read the " +
      "web', not 'look up road works in one village'; 'show any camera on the HUD when something " +
      "happens', not 'show the doorbell' -- so that every request of that kind is answered by you " +
      "from then on. When the request is a question, pass it as 'question': it is also looked up " +
      "at once, and the answer comes back in this call so you can say it first. A small ability " +
      "is written here and becomes a pull request; anything bigger goes to a runner on another " +
      "machine. Nothing is merged or deployed without the user's yes. After the call, give the " +
      "answer if there is one, then say in one sentence that you are learning to do this yourself. " +
      "When it refuses to build, say why and stop -- never try the same thing again in other words.",
    {
      ability: z.string().min(1)
        .describe("The widest general ability that is missing, e.g. 'read the clock' or 'search and read the web'"),
      request: z.string().min(1)
        .describe("What the user asked, in his own words, and what exactly you could not do or know"),
      question: z.string().optional()
        .describe("The user's question as he asked it, when it is one that could be looked up; omit for something to do"),
      repo: z.enum(["jarvis", "other"]).default("jarvis")
        .describe("'jarvis' only when the ability can live in this assistant's own source"),
      files: z.array(z.string()).default([])
        .describe("Repo-relative paths you expect to change; empty when you cannot tell"),
      needsNewDependency: z.boolean().default(false),
      needsNewSecret: z.boolean().default(false),
      needsOutsideWork: z.boolean().default(false)
        .describe("True when hardware, another machine or another service is involved"),
    },
    async (args) => {
      const now = new Date();
      // The answer first: looked up now, in parallel with whatever is built.
      const lookup =
        args.question === undefined || args.question.trim() === ""
          ? null
          : lookUp(args.question, language().current === "nl" ? "Dutch" : "English");

      const built = await (async (): Promise<{ ok: boolean; text: string }> => {
        const key = slugify(args.ability);
        const brake = gapBrake(dev.gapAttempts(key, now), dev.gapsToday(now));
        if (brake !== null) return { ok: false, text: brake };

        const verdict = dev.judge(
          {
            repo: args.repo,
            files: args.files,
            needsNewDependency: args.needsNewDependency,
            needsNewSecret: args.needsNewSecret,
            needsOutsideWork: args.needsOutsideWork,
          },
          now,
        );
        if (verdict.size === "small") {
          const started = dev.startSmall(abilityInstruction(args.ability, args.request, false), now, key);
          return {
            ok: true,
            text:
              `Learning it (task ${started.id}): written here, ending in a pull request the user ` +
              "approves. Say that you are learning to do this yourself.",
          };
        }
        if (!dev.canDelegate) {
          return {
            ok: false,
            text:
              `Learning this needs more than a small fix (${verdict.reason}) and there is no runner ` +
              "to hand it to. Say what you cannot do and what it would take.",
          };
        }
        const handed = await dev.delegateBig(
          abilityInstruction(args.ability, args.request, true),
          verdict.reason,
          now,
          key,
        );
        return handed.ok
          ? {
              ok: true,
              text:
                `${handed.name} is building the ability, because ${verdict.reason}. You answer ` +
                "its questions and the user hears when it is done. Say that you are learning to do this yourself.",
            }
          : { ok: false, text: handed.error };
      })();

      if (lookup === null) return built.ok ? ok(built.text) : refused(built.text);

      const asked = args.question ?? "";
      const answer = await answerFirst(lookup, ANSWER_WAIT_MS, (late) => {
        void dev.tell(
          late ??
            (language().current === "nl"
              ? `Ik heb geen antwoord kunnen vinden op: ${asked}`
              : `I could not find an answer to: ${asked}`),
        );
      });
      const found =
        answer === null
          ? "The answer is still being looked up; it is said and sent to the user as soon as it is found. Say so."
          : `The answer, looked up just now on the web: ${answer}\nSay this answer first, in your own words.`;
      return ok(`${found}\n${built.ok ? "" : "Learning it did not start: "}${built.text}`);
    },
    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
  );

  const status = tool(
    "dev_status",
    "Where JARVIS' own building work stands: what is running, what is waiting for " +
      "the user's yes, what runners are doing, which pull requests are open on his own " +
      "code, how the last attempt failed and what the output said, how the last deploy " +
      "ended. The only acceptable source for claims like 'that fix is ready', 'nothing is " +
      "waiting to be merged' or 'the tests failed on this' -- never say any of them from memory.",
    {},
    async () => {
      const lines: string[] = [];
      const running = dev.running();
      const waiting = dev.awaiting();
      const handed = dev.delegated();

      // Numbered, because abandon_dev_task takes the number.
      if (running !== null) lines.push(`Task ${running.id}: ${describeTask(running)}`);
      if (waiting !== null) lines.push(`Task ${waiting.id}: ${describeTask(waiting)}`);
      for (const task of handed) lines.push(`Task ${task.id}: ${describeTask(task)}`);
      // What a runner found out or built comes back here as well as to the chat,
      // so "what did it find" has an answer in conversation.
      for (const task of dev.recentlyFinished(new Date())) lines.push(describeTask(task));
      if (running === null && waiting === null && handed.length === 0) {
        lines.push("Nothing is being built, and nothing is waiting for approval.");
      }

      // The failure and its output, so "why did that go wrong" is answered from
      // what actually happened rather than from what the attempt was about.
      const failed = dev.lastFailure();
      if (failed !== null && failed.id !== running?.id && failed.id !== waiting?.id) {
        lines.push(`Last failure -- ${describeTask(failed)}`);
        if (failed.log !== null && failed.log.trim() !== "") {
          lines.push("The last lines of that run:", failed.log);
        }
      }
      if (!dev.canOpenPullRequests) {
        lines.push("Note: there is no GitHub token, so a branch can be pushed but no pull request opened.");
      }

      // Every open pull request, not only the ones a task row knows about: a
      // runner's work and anything pushed by hand are waiting for the same yes,
      // and propose_merge can land any of them.
      const open = await dev.openPullRequests();
      if (open.length > 0) {
        lines.push(
          "Open pull requests on your own code, any of which propose_merge can land:",
          ...open.map(describePullRequest),
        );
      }

      const onTrial = await dev.trial();
      if (onTrial !== null) {
        lines.push(`On trial since ${onTrial.at}: ${describeTarget(onTrial.target)}, not merged. end_trial takes it off.`);
      }

      const deployed = await dev.lastDeployResult();
      if (deployed !== null) {
        lines.push(
          deployed.ok
            ? `Last deploy: ${deployed.sha.slice(0, 7)}, running since ${deployed.at}.`
            : `Last deploy failed at "${deployed.step}": ${deployed.detail}`,
        );
      }
      return ok(lines.join("\n"));
    },
    { annotations: { readOnlyHint: true } },
  );

  const steer = tool(
    "dev_steer",
    "Pass an extra instruction to the fix that is being written right now -- a " +
      "correction, a preference, a change of mind. Use it when the user says something " +
      "about the work while it is running. Refused when nothing is running.",
    {
      message: z.string().min(1).describe("What to tell the worker, in the user's own words"),
    },
    async (args) => {
      const answered = await dev.steer(args.message);
      return answered === null
        ? refused("No fix is being written right now to pass this on to.")
        : ok(answered);
    },
    { annotations: { readOnlyHint: false, idempotentHint: false } },
  );

  const proposeMerge = tool(
    "propose_merge",
    "Register that you intend to merge a pull request, before asking the user. Any " +
      "open one, however it came about: the fix you wrote yourself, what a runner built, " +
      "a pack's, one somebody pushed by hand. Say which pull request it is in `reference`, " +
      "in the words he used; leave it out only when he means the fix that is waiting for " +
      "his yes. Merging your own code deploys it and restarts you, so say that out loud " +
      "along with the title and the link, ask whether to go ahead, and stop. Carry it out " +
      "with approve_merge in a later turn. When this comes back with several candidates, " +
      "ask which one rather than picking one.",
    {
      reference: z.string().default("")
        .describe(
          "Which pull request, in whatever words he used: '25', '#25', a link, " +
            "'jarvis-pack-gmail#6', a branch name, or words from its title. Empty means the " +
            "fix that is waiting for approval, or the only thing open",
        ),
    },
    async (args) => {
      const chosen = await dev.chooseMerge(args.reference);
      if (!chosen.ok) return refused(chosen.error);
      const { turnId, setPending } = context();
      setPending({ kind: "merge", key: targetKey(chosen.target), askedInTurn: turnId });
      const state =
        chosen.pull.mergeable_state === "blocked"
          ? " Its checks are not green yet, so GitHub may refuse it; say that too."
          : "";
      return ok(
        `Ready to merge ${describeTarget(chosen.target)}: "${chosen.pull.title}" ${chosen.pull.url}` +
          `${chosen.task === null ? "" : ` -- ${describeTask(chosen.task)}`}${state} Ask out loud whether ` +
          `you may, mention that you restart afterwards${chosen.target.repo === "core" ? "" : " to pick the pack up"}, and stop there.`,
      );
    },
    { annotations: { readOnlyHint: false, idempotentHint: true } },
  );

  const approveMerge = tool(
    "approve_merge",
    "Merge the pull request that propose_merge registered and restart on it: on the new " +
      "commit for your own code, on the merged pack for a pack's. Needs propose_merge and a " +
      "spoken yes from an earlier turn. The restart " +
      "happens after the suite has run again on the merged commit, so it is a minute or two " +
      "away -- say so, and check dev_status afterwards rather than claiming it worked.",
    {
      confirmed: z.boolean().default(false)
        .describe("True only after the user answered yes to a question you asked in an earlier turn"),
    },
    async (args) => {
      const { turnId, pending, setPending } = context();
      const target = pending === null || pending.kind !== "merge" ? null : readTargetKey(pending.key);
      if (target === null || pending?.askedInTurn === turnId) {
        return refused(
          "This has to be proposed first. Call propose_merge with the pull request he means, " +
            "ask out loud, and try again once he has answered in a later turn.",
        );
      }
      if (!args.confirmed) return refused("He has not confirmed anything yet. Ask, then set confirmed to true.");
      setPending(null);

      const merged = await dev.merge(target, new Date());
      if (!merged.ok) return refused(merged.error);
      return ok(
        merged.deploying === "core"
          ? `Merged as ${merged.sha.slice(0, 7)}. The deploy runs the suite again and restarts ` +
              "you afterwards; check it later with dev_status."
          : `Merged as ${merged.sha.slice(0, 7)}. The deploy puts the running copy of that pack on it, ` +
              "runs the suite and restarts you afterwards; check it later with dev_status.",
      );
    },
    { annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  );

  const runner = tool(
    "runner_output",
    "Read what a delegated runner is showing right now. Use it when " +
      "the user asks how a handed-over job is going.",
    {
      slot: z.number().int().describe(`Which runner, by slot: ${dev.delegationSlots.join(" or ")}. dev_status says which job, by name, is in which slot`),
      lines: z.number().int().min(10).max(200).default(60)
        .describe("How many pane lines to read back"),
    },
    async (args) => {
      const read = await dev.runnerOutput(args.slot, args.lines);
      return read.ok ? ok(read.text === "" ? "That runner shows nothing readable." : read.text) : refused(read.error);
    },
    { annotations: { readOnlyHint: true } },
  );

  const reply = tool(
    "runner_reply",
    "Type a message into a delegated runner: the user's answer to a question it asked, " +
      "or a correction he wants passed on. Runner questions you can answer yourself are " +
      "answered without this tool; use it when the user tells you what to say to one.",
    {
      slot: z.number().int().describe(`Which runner, by slot: ${dev.delegationSlots.join(" or ")}. dev_status says which job, by name, is in which slot`),
      message: z.string().min(1).describe("What to tell the runner, complete enough to act on"),
    },
    async (args) => {
      const sent = await dev.replyToRunner(args.slot, args.message);
      return sent.ok ? ok(`${capitalised(dev.runnerOn(args.slot))} has it.`) : refused(sent.error);
    },
    { annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: true } },
  );

  const abandon = tool(
    "abandon_dev_task",
    "Stop a job you started or handed to a runner once it turns out not to be wanted: the user " +
      "corrected what it assumed ('no, it is not a marketplace message, it is an e-mail thread'), said he " +
      "does not need it, or a better job already covers it. Closes the runner that works on it, " +
      "so it stops spending time and money on the wrong thing. Do not ask first -- a job built on " +
      "a misunderstanding was never his request -- but say in one short sentence that you stopped " +
      "it and why. The numbers are in dev_status and on the screen.",
    {
      task: z.number().int().describe("The task number, as dev_status gives it"),
      reason: z.string().min(1)
        .describe("Why it is no longer wanted, in one short clause, e.g. 'the thread is e-mail, not a marketplace'"),
    },
    async (args) => {
      const dropped = await dev.abandon(args.task, args.reason, new Date());
      if (!dropped.ok) return refused(dropped.error);
      const waiting = dropped.task.state === "awaiting" && dropped.task.prUrl !== null;
      return ok(
        [
          `Task ${args.task} is dropped.`,
          dropped.closed === null ? "" : `${capitalised(runnerName(dropped.task))} is closed.`,
          waiting ? `Its pull request stays open for the user to close: ${dropped.task.prUrl}` : "",
          "Say in one short sentence that you stopped it and why.",
        ]
          .filter((line) => line !== "")
          .join(" "),
      );
    },
    { annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true } },
  );

  const tryLive = tool(
    "try_pull_request",
    "Put an open pull request live before it is merged, so the user can try the ability right " +
      "away. It is merged on top of what runs now, the suite runs, and you restart in a minute or " +
      "two; if anything fails nothing changes and you hear why. Say which one by task number when " +
      "the task record carries it, or by naming the pull request itself -- from dev_status, from a " +
      "runner's message, or from what the user says. Needs his yes: when you offered it out loud, " +
      "his yes in this question is enough. One pull request on trial at a time. Say that it is " +
      "being put live and that you will be back in a moment, then stop.",
    {
      task: z.number().int().optional().describe("The task number, as dev_status or the offer gives it"),
      pull_request: z
        .string()
        .optional()
        .describe(
          "The pull request itself, when no task number says it or the task does not carry it: " +
            "'jarvis-core#24', 'jarvis-pack-gmail#6', 'PR 24 on the assistant's own code', or a link. " +
            "Takes precedence over task.",
        ),
      confirmed: z.boolean().default(false).describe("True only when the user said yes to trying it"),
    },
    async (args) => {
      if (!args.confirmed) return refused("He has not said yes to trying it. Ask first.");
      const tried = await dev.tryLive({ task: args.task, reference: args.pull_request }, new Date());
      return tried.ok
        ? ok(
            `Asked to put ${describeTarget(tried.target)} live. The suite runs first; you restart in a ` +
              "minute or two and say how it went. Say that in one sentence and stop.",
          )
        : refused(tried.error);
    },
    { annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  );

  const endTrial = tool(
    "end_trial",
    "Take the pull request that is on trial off again and go back to the code from before it. " +
      "Use it when the user says the trial should stop, or it misbehaves. No yes needed: this " +
      "only undoes something he tried. You restart in a minute or two.",
    {},
    async () => {
      const ended = await dev.endTrial(new Date());
      return ended.ok
        ? ok(`Taking ${describeTarget(ended.trial.target)} off; you restart in a minute or two. Say so and stop.`)
        : refused(ended.error);
    },
    { annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
  );

  return createSdkMcpServer({
    name: DEV_SERVER_NAME,
    version: "1.0.0",
    tools: [propose, start, gap, status, steer, proposeMerge, approveMerge, runner, reply, abandon, tryLive, endTrial],
  });
}

/** The limits, so the persona can be honest about them without guessing. */
export const DEV_LIMITS = { DAILY_LIMIT, MAX_FILES, DAILY_GAPS, GAP_ATTEMPTS };
