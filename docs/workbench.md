# The workbench: hands for the assistant

Status: proposal. Written 2026-12-11, revised 2026-12-12. Replaces an earlier draft ("bridge
mode") that relayed speech to a coding session verbatim. Step 1 of the build order is done: the far
side lives in the delegate pack's repository and runs on the new machine (2026-12-14).

## The problem

The owner wants to ask the assistant for anything he would ask Claude Code in a terminal: check
something in a repository, fix a script, look into why a container is slow, draft and push a
change. Today the assistant cannot, and on purpose. The brain runs beside the house's credentials,
so it gets two built-in tools (`WebSearch`, `WebFetch`, [agent.ts](../brain/src/agent.ts) at
`tools:`), reads nothing from `~/.claude` (`settingSources: []`), and the only way out to a real
machine is self-development: `propose_dev_task`, a spoken yes, `start_dev_task`, a runner, a pull
request against the assistant's own code. Everything else ends in "I cannot", which the gap hook
turns into something to build.

The earlier draft fixed that with a mode: say "talk to Claude", and from then on every word went
into a Claude Code session and every answer came back as it was. That gets the capability and loses
the assistant. A terminal answer is written for a screen, with paths, code and markdown, and sounds
wrong read aloud; the persona, the memory and the house all drop out of the conversation while the
mode is on; and the owner has to manage a mode.

## The shape

The brain keeps talking. A Claude Code session on a separate machine does the work. The owner never
addresses the session: he talks to the assistant, and the assistant decides when to use its hands.

```mermaid
flowchart LR
    you((owner)) -- speech --> conv[Conversation<br/>brain, persona, memory]
    conv -- "workbench tool:<br/>task in its own words<br/>+ the owner's words" --> pack[delegate pack]
    pack -- "ssh, forced command" --> far["far-side script"]
    far -- tmux --> cc["Claude Code CLI<br/>owner's plugins, skills, repos"]
    cc -- "Stop / Notification hook" --> report["POST /runner/report<br/>kind + message"]
    report -- "event in the conversation" --> conv
    conv -- "speech in its own voice,<br/>details on screen" --> you
```

What that buys, turn by turn:

- **No mode.** "Is the backup of last night there?" and "turn the hall light off" go to the same
  assistant. The brain answers what it can with its own tools, puts what needs a machine on the
  workbench, and keeps the house to itself.
- **Its own voice.** The session's final reply comes back as material, not as the answer. The brain
  says the gist the way it says everything else, in a sentence or two, and the reply in full goes to
  the screen as a card.
- **Context both ways.** The brain writes the task: what it understood, what it knows from memory
  that matters (which repository "the app" means), and the owner's own words quoted
  verbatim, so nothing is lost in the retelling.
- **Continuity.** A workbench session stays open after it answers. "And make that button blue too"
  goes to the same session, which still knows which button. The brain keeps track of which session
  belongs to the topic at hand; a new topic gets a new one.
- **Short things feel short.** One session is kept warm and idle, so a quick question does not pay
  for a cold start. The tool waits for the answer for up to about twenty seconds, so a quick job is
  answered in the same turn. Past that, the brain says it is on it and comes back by itself when the
  report arrives: spoken on an open HUD, otherwise on Telegram.
- **Questions in its own words.** When the session asks for permission or for a choice, the brain
  asks the owner in a sentence ("it wants to run the migration on the live database; go ahead?") and
  turns the answer into what the session needs: a menu key, or a typed reply.
- **Looking over its shoulder.** "What is it doing?" reads the pane and says it in a sentence.
- **Verbatim when asked.** "Tell Claude literally: ..." sends exactly that. No mode is needed for
  it.

The cost of this over the verbatim draft is one or two brain calls per workbench turn: writing the
task and saying the result. On a small model those are cents, and the latency is a second or two,
which a fixed "on it" line covers.

## The far side

The script that is the forced command for the brain's key exists today and does jobs: `list`,
`spawn`, `tail`, `reply`, `kill`, with a job directory per slot, a memory scope per runner inside a
capped slice, and unpushed work saved as patches before a slot is cleared. It moves into the
delegate pack's repository, versioned, and grows:

| subcommand | what it does |
| --- | --- |
| `open <slot> [project]` | starts `claude` in a workbench slot, in the named checkout, and leaves it open after it answers |
| `send <slot>` | text on stdin, pasted with `tmux load-buffer` and `paste-buffer`, then Enter, so quotes, newlines and a leading slash arrive as typed |
| `key <slot> <name>` | one of `Enter`, `Escape`, `1`, `2`, `3`, for a permission menu |
| `close <slot>` | `kill` for a workbench slot: the same clean-up, the same rescue of unpushed work |

Workbench slots are their own range, beside the job slots, and an idle limit closes a workbench
session nobody has used for a few hours. The existing `spawn` stays for self-development, which keeps
its own route, guard and supervision.

Two hooks ring the existing doorbell:

- **Stop** posts `kind: "answer"` with `message` set to the hook input's `last_assistant_message`,
  plus the tail as today for a turn that ended without one.
- **Notification** posts `kind: "asking"` with the notification's `message`.

An output style on that machine tells every session that a listener is waiting: begin the final
reply with a short paragraph a non-programmer can follow, then the details.

## The seam

`shared/src/delegate.ts` grows optionally, so a delegate without the new methods keeps working:

- `open?(project?: string): Promise<Delegated>`, `send` through the existing `reply(slot, text)`,
  `key?(slot, name)`, `close?(slot)`.
- `RunnerReport` gains `kind` (`"answer" | "asking" | "quiet"`) and `message`. `readReport` keeps
  accepting the old shape, which reads as `quiet`.

## In core

- **A workbench registry.** A slot opened by the workbench belongs to a topic and a conversation. Its
  reports go to the conversation as an event; reports for job slots still go to `supervise`. A
  workbench report does not need Telegram to be configured, which a job report does today.
- **The tools.** `workbench(task, project?, topic?)` sends to the topic's session or opens one, and
  waits briefly for the answer. `workbench_status(topic?)`, `workbench_answer(topic, answer)` and
  `workbench_close(topic)` cover the rest. The persona paragraph says when to use them: anything that
  needs files, a shell, a repository or the owner's own tools, and never anything physical in the
  house.
- **The gap hook** offers the workbench before self-development: something the assistant cannot do
  in a turn is usually something the workbench can do now, and only a capability it will need again
  and again is worth building into itself.
- **Coming back unprompted.** A report that arrives after the turn ended becomes one spoken line on
  the newest open HUD (`speakUnprompted`), or a Telegram message when none is open.

## Security

- The workbench machine holds the owner's Claude Code login and his GitHub access, and no house
  credentials. Home automation MCP servers stay off it: a session that can switch things in the house
  would skip the spoken two-turn confirmation the house pack enforces. Physical actions stay with the
  brain's own tools.
- The brain reaches it with a key whose only command is the far-side script: no shell, no port
  forwarding, no PTY. That is rule 1 of [operations.md](operations.md), section 2.
- The doorbell keeps its bearer token, and a report only reaches a conversation for a slot the brain
  opened itself.
- The permission mode of the sessions is set on that machine, not by the brain. Anything the session
  asks permission for reaches the owner as a question.

## Build order

1. **Move the far side to the new machine**, versioned in the delegate pack's repository, and point
   the delegate at it. Self-development keeps working as it does now. No change in core.
2. **The seam and the report kinds**, optional, with tests. No change in behaviour.
3. **The workbench**: registry, tools, waiting, coming back unprompted, questions, the persona
   paragraph and the gap hook. A minor version.
4. **The HUD**: a card for what is on the workbench and its last result. Starts with a mockup.

## Open questions

- The permission mode the sessions start in: `acceptEdits` with everything else asked, or looser on
  a machine that holds nothing else.
- How long a workbench session stays open when idle, and how many may be open at once on the
  machine's memory.

## Backlog

- **Watch a session from the HUD.** The owner wants to look into a running session, a delegated job or
  a workbench slot, from the JARVIS front end: what it is doing now, not only its last result. How is
  open: a read-only view of the pane through the far side's `tail`, or a live stream. Decided
  2026-12-14; design later, and it starts with a mockup.
