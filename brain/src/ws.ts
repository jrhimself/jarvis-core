/**
 * Websocket endpoint the HUD talks to.
 *
 * The socket is reachable only over the tailnet or the LAN, but a browser on
 * that network will open it for any page that asks, so the upgrade checks the
 * Origin the browser attaches and a deployment can require a shared token on
 * top. The rules live in `ws-guard.ts`. Past that, the brain still refuses
 * anything that is not a well-formed message: the HUD is a browser page, and
 * browser pages get pointed at things.
 */

import type { IncomingMessage } from "node:http";
import type { Server as HttpsServer } from "node:https";

import { parseClientMessage, type ServerMessage, type PipelineStage, type SpeechLang } from "@jarvis/shared";
import type { CallWatch } from "./call.js";
import { looks } from "./look-tools.js";
import { WebSocketServer, type WebSocket } from "ws";

import { packSummary } from "./agent.js";
import { mergeDeskSlots } from "./desk.js";
import { deskClock, type DeskReading } from "./desk-refresh.js";
import { loadConfig } from "./config.js";
import { Conversation } from "./conversation.js";
import { interfaceLanguage, language } from "./language.js";
import { lastHealth, onHealth, publishHealth, runHealthChecks, specsFor } from "./health.js";
import { lastBoard, onBoard, refreshBoard } from "./dev/board.js";
import { screenGone } from "./screens.js";
import { addLiveSession } from "./live.js";
import { packAction, withLiveHub } from "./packs/live.js";
import { memory } from "./memory/store.js";
import { modelChoice } from "./model-choice.js";
import { FocusGate, panelOfDisplay } from "./focus.js";
import { onPlanUsage, planUsage } from "./plan.js";
import { claudeCostNow, onClaudeCost } from "./claude-cost.js";
import { actionsUsageNow, onActionsUsage } from "./github-actions.js";
import { meters } from "./meters.js";
import { onVoiceCredits, voiceCreditsNow } from "./voice/balance.js";
import { METRICS_INTERVAL_MS, readMetrics } from "./metrics.js";
import { tileFeed } from "./tiles.js";
import { brainVersion } from "./version.js";
import { listenConfigured, listenUnavailableReason, openListener, voiceRate, type Listening } from "./voice/index.js";
import { isWebTool } from "./web.js";
import { decideUpgrade, holdForAuth, readAuthFrame, type GuardRequest } from "./ws-guard.js";

/**
 * How often a pack's standing readings are taken.
 *
 * A minute is what the agenda needs: an appointment stops being the next one
 * the moment it starts, and a panel that is a quarter of an hour behind on that
 * is worse than one that says nothing. It is also what the house's own calendar
 * cache holds, so a page open all day costs one request a minute and a second
 * page costs none.
 */
const WATCH_INTERVAL_MS = 60 * 1000;

/** Activity labels that belong to a stage other than the default one. */
function stageFor(label: string): PipelineStage {
  if (label.startsWith("mcp__")) return "tool";
  // The web tools carry no server prefix, being the SDK's own, and a search is
  // the most visible fetch there is -- the pipeline should not file it as thought.
  if (isWebTool(label)) return "tool";
  if (label.startsWith("memory")) return "memory";
  return "llm";
}

export function attachWebsocket(server: HttpsServer, path = "/ws", calls?: CallWatch): WebSocketServer {
  const config = loadConfig();
  const policy = { token: config.wsToken, allowedOrigins: config.wsAllowedOrigins };
  const wss = new WebSocketServer({
    server,
    path,
    verifyClient: (info, done) => {
      const decision = decideUpgrade(asGuardRequest(info.req), policy);
      if (!decision.accept) {
        // The token stays out of the log. The origin does not: a proxy that
        // rewrote Host and forgot X-Forwarded-Host fails here, and the line is
        // the only place that says which page was turned away.
        const which = decision.status === 403 ? `origin ${info.origin || "(none)"}` : "token";
        console.warn(`websocket: refused an upgrade (${which})`);
        done(false, decision.status, decision.reason);
        return;
      }
      done(true);
    },
  });

  wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
    const decision = decideUpgrade(asGuardRequest(request), policy);
    // verifyClient already refused these. A socket that arrives here anyway
    // is closed before the session, which is what would have started talking.
    if (!decision.accept) {
      socket.close(1008, "Unauthorized");
      return;
    }
    if (decision.pendingAuth) {
      holdForAuth(socket, policy.token, () => openConnection(socket));
      return;
    }
    openConnection(socket);
  });

  function openConnection(socket: WebSocket): void {
    const send = (message: ServerMessage): void => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };

    // The context panel, fed by the figures the packs put on their own answers.
    // Nothing is asked of any pack and nothing is asked of the model: the tiles
    // ride along on results this process already sees.
    // Lights the matching standing desk panel when a turn talks about it.
    // Briefing and ordinary answers both raise focus; the gate de-dupes.
    const focus = new FocusGate(send);

    // Whether the owner is on a call, for the figure that sleeps through one.
    // Said once on connecting, so a screen opened mid-call knows at once.
    if (calls !== undefined) send({ kind: "call", on: calls.onCall });
    const forgetCall = calls?.watch((on) => send({ kind: "call", on })) ?? ((): void => {});
    // JARVIS showing itself: the screen changes its look as its own button would.
    const forgetLook = looks().onShow((look) => send({ kind: "look", look }));

    // Declared before the tile sink so the sink can ask whether a turn is open
    // without reading a binding that does not exist yet.
    let conversation!: Conversation;

    // Desk windows the clock keeps current. A new reading that arrives while
    // a turn is being answered waits for the end of it: the window should not
    // change under the sentence that is about it, and a briefing said again
    // puts its own windows up, which the current ones then replace.
    const heldDesk = new Map<string, DeskReading>();
    const deskWindow = (reading: DeskReading): void =>
      send({
        kind: "display",
        id: `desk:${reading.topic}`,
        payload: reading.payload,
        dismiss: { mode: "manual" },
        topic: reading.topic,
      });
    const takeDeskReading = (reading: DeskReading): void => {
      if (conversation.busy) heldDesk.set(reading.topic, reading);
      else deskWindow(reading);
    };
    const releaseDesk = (): void => {
      for (const reading of heldDesk.values()) deskWindow(reading);
      heldDesk.clear();
    };

    const noteFacts = tileFeed((source, topic, tiles) => {
      send({ kind: "tiles", source, topic: topic.id, topicLabel: topic.label, tiles });
      // Standing watchers also flow through here; only light a panel while a
      // turn is actually being answered, not on the once-a-minute refresh.
      if (conversation.busy) focus.focus(topic.id);
    });

    conversation = new Conversation(
      {
        onText: (turnId, text, opening) =>
          send({ kind: "text", turnId, text, ...(opening === true ? { opening: true } : {}) }),
        onActivity: (turnId, label) =>
          send({ kind: "activity", turnId, label, stage: stageFor(label) }),
        onToolResult: noteFacts,
        onDisplay: (turnId, id, payload, dismiss, cue) => {
          send({ kind: "display", turnId, id, payload, dismiss, cue });
          const panel = panelOfDisplay(payload);
          if (panel !== null) focus.focus(panel, cue);
          // What the turn put up is what was asked for: a reading held back
          // during it must not replace it the moment the answer ends.
          if (panel !== null) heldDesk.delete(panel);
          deskClock().shown(panel, payload);
        },
        onVoice: (turnId, available, reason, lang, fx) =>
          send({
            kind: "voice",
            turnId,
            available,
            ...(reason === undefined ? {} : { reason }),
            ...(lang === undefined ? {} : { lang }),
            ...(fx === undefined ? {} : { fx }),
            ...(available ? { rate: voiceRate(config) } : {}),
          }),
        onAudio: (turnId, seq, data, alignment) =>
          send(alignment === undefined
            ? { kind: "audio", turnId, seq, data }
            : { kind: "audio", turnId, seq, data, alignment }),
        onAudioDone: (turnId) => send({ kind: "audio_done", turnId }),
        onSection: (_turnId, topic, chars) => focus.section(topic, chars),
        onDone: (turnId, durationMs, expectsReply, briefing) => {
          send({ kind: "done", turnId, durationMs, expectsReply, ...(briefing === true ? { briefing: true } : {}) });
          focus.unfocus();
          releaseDesk();
          // A turn is what spends the voice and Claude; they are read again once it settles.
          meters()?.afterTurn();
        },
        onError: (turnId, message) => {
          send({ kind: "error", turnId, message });
          focus.unfocus();
          releaseDesk();
        },
      },
      { idleMs: config.sessionIdleMs, maxTurns: config.sessionMaxTurns },
    );

    // One microphone per connection, opened on demand and closed with it.
    let listener: Listening | null = null;

    // What lets the brain speak and show something between questions. Registered
    // for as long as the page is open and forgotten with it, so a line meant for
    // a HUD that closed an hour ago goes nowhere rather than into a dead socket.
    const forgetLiveSession = addLiveSession({
      say: (text) => send({ kind: "announce", text }),
      show: (id, payload, dismiss) => send({ kind: "display", id, payload, dismiss }),
    });

    send({ kind: "ready", sessionId: null, version: brainVersion() });

    // Standing desk windows: core defaults plus whatever started packs declared.
    void packSummary()
      .then((packs) => {
        const slots = mergeDeskSlots(packs.desk);
        send({
          kind: "desk",
          slots: slots.map((slot) => ({
            topic: slot.topic,
            label: slot.label,
            ...(slot.briefing === true ? { briefing: true } : {}),
          })),
        });
      })
      .catch((error: unknown) => console.error("desk slots failed:", error));

    // What the live packs keep on screen: every subject as it stands, and each
    // new reading after. A page that opens before they start gets them then.
    let forgetLive = (): void => {};
    const cancelLiveWait = withLiveHub((hub) => {
      for (const reading of hub.readings()) send({ kind: "live", ...reading });
      forgetLive = hub.onReading((reading) => send({ kind: "live", ...reading }));
    });

    // The desk windows as the clock last read them, and every new reading
    // after. A page that opens after the clock went idle -- no page, no
    // reading -- has the due ones read now rather than at the next minute.
    for (const reading of deskClock().readings()) takeDeskReading(reading);
    const forgetDesk = deskClock().onReading(takeDeskReading);
    void deskClock().tick();

    // The plan's pill: what is known now, and every change after.
    const known = planUsage();
    if (known !== null) send({ kind: "usage", usage: known });
    const forgetPlan = onPlanUsage((usage) => send({ kind: "usage", usage }));

    // The header's meters: what is known now, every change after, and a first
    // reading when this is the first screen to ask.
    const knownCredits = voiceCreditsNow();
    if (knownCredits !== null) send({ kind: "voice_credits", credits: knownCredits });
    const forgetCredits = onVoiceCredits((credits) => send({ kind: "voice_credits", credits }));
    const knownCost = claudeCostNow();
    if (knownCost !== null) send({ kind: "claude_cost", cost: knownCost });
    const forgetCost = onClaudeCost((cost) => send({ kind: "claude_cost", cost }));
    const knownActions = actionsUsageNow();
    if (knownActions !== null) send({ kind: "actions_usage", actions: knownActions });
    const forgetActions = onActionsUsage((actions) => send({ kind: "actions_usage", actions }));
    meters()?.opened();

    // The language switch: where it stands, and every flip after, whichever
    // page flipped it.
    // A page that chose its own language (session_lang) keeps hearing that one.
    let sessionLang: SpeechLang | null = null;
    send({ kind: "lang", lang: language().current });
    const forgetLang = language().onChange((lang) => send({ kind: "lang", lang: sessionLang ?? lang }));
    // The screen's own language, which only changes when somebody asks for it.
    send({ kind: "ui_lang", lang: interfaceLanguage().current });
    const forgetScreenLang = interfaceLanguage().onChange((lang) => send({ kind: "ui_lang", lang }));
    // The model, for the picker in the header. Every page follows a switch made on any of them.
    const models = modelChoice();
    send({ kind: "model", model: models.current, options: models.options });
    const forgetModel = models.onChange((model) => send({ kind: "model", model, options: models.options }));

    // Ask every dependency whether it actually answers, and tell the HUD.
    // "ready" alone only ever proved the websocket; a dead bridge or an
    // expired mail token should be visible before the first question, not
    // during it.
    //
    // The verdicts the clock last found are sent at once, and every set after
    // them as it comes; only a page that arrives before the first round has
    // run makes the probes run for it.
    const forgetHealth = onHealth((checks) => send({ kind: "health", checks }));
    const knownHealth = lastHealth();
    if (knownHealth !== null) {
      send({ kind: "health", checks: knownHealth });
    } else {
      void packSummary()
        .then((packs) =>
          runHealthChecks(
            specsFor(config, memory(config.memoryPath), Object.keys(packs.servers), packs.probes, packs.delegate),
          ),
        )
        .then(publishHealth)
        .catch((error: unknown) => console.error("health checks failed:", error));
    }

    // What each runner is doing: the last board now, a fresh one in a moment,
    // and every one after.
    const forgetBoard = onBoard((board) => send({ kind: "runners", board }), true);
    const knownBoard = lastBoard();
    if (knownBoard !== null) send({ kind: "runners", board: knownBoard });
    refreshBoard();

    // The readings that go stale while they are on screen. They arrive by the
    // same path a tool's own figures do -- same shape, same subject, same
    // de-duplication -- so an unchanged agenda changes nothing on the panel and
    // a new "next up" lands as news, gold and all, without anyone asking.
    const takeReadings = async (): Promise<void> => {
      const packs = await packSummary();
      for (const watcher of packs.watch) {
        try {
          const tiles = await watcher.read();
          if (tiles.length === 0) continue;
          noteFacts(`mcp__${watcher.server}__${watcher.tool}`, JSON.stringify({ facts: tiles }));
        } catch {
          // Nothing new was learned. The panel keeps what it had.
        }
      }
    };
    const watchTimer = setInterval(() => {
      void takeReadings();
    }, WATCH_INTERVAL_MS);
    watchTimer.unref();

    // Real numbers for the HUD's own panel, now and every few seconds after.
    // The panel used to animate invented ones; a page that is open all day is
    // cheap to keep honest, since none of this leaves the process.
    const sendMetrics = (): void =>
      send({ kind: "metrics", metrics: readMetrics(config.memoryPath) });
    sendMetrics();
    const metricsTimer = setInterval(sendMetrics, METRICS_INTERVAL_MS);
    metricsTimer.unref();

    // The page is open long before anyone speaks; start the agent now so the
    // first question does not wait for it.
    conversation.warm();

    socket.on("message", (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        send({ kind: "error", message: "Unreadable message." });
        return;
      }

      // A token frame is the handshake, not a turn. The query string is the
      // other way to present it; a client that did both would otherwise be told
      // its first message was unknown and the HUD would flash an error.
      if (readAuthFrame(parsed) !== null) return;

      const message = parseClientMessage(parsed);
      if (message === null) {
        send({ kind: "error", message: "Unknown message." });
        return;
      }

      if (message.kind === "say") {
        void conversation.say(message.turnId, message.text, message.lang);
        return;
      }

      if (message.kind === "set_lang") {
        // Logged, and the lines for it recorded, by the listener in index.ts.
        language().set(message.lang);
        return;
      }

      if (message.kind === "set_model") {
        // Applied by each conversation at the start of its next turn, not in the middle of one.
        if (modelChoice().set(message.model)) console.log(`ws: model switched to ${message.model} from the screen`);
        else send({ kind: "model", model: modelChoice().current, options: modelChoice().options });
        return;
      }

      if (message.kind === "session_lang") {
        sessionLang = message.lang;
        conversation.setSessionLang(message.lang);
        send({ kind: "lang", lang: conversation.speechLang });
        return;
      }

      if (message.kind === "cancel") {
        conversation.cancel(message.turnId);
        focus.unfocus();
        releaseDesk();
        return;
      }

      if (message.kind === "display_closed") {
        // Nothing is answered: the screen is reporting, not asking. What it buys
        // is that the next question about "that overview" can be answered from
        // the log rather than by fetching it again.
        screenGone(message.id, message.reason);
        return;
      }

      if (message.kind === "pack_action") {
        const { requestId, pack, action, id, text } = message;
        void packAction(pack, action, id, text).then((result) =>
          send({ kind: "pack_action_result", requestId, ...result }),
        );
        return;
      }

      if (message.kind === "listen_start") {
        if (!listenConfigured(config)) {
          send({ kind: "listen", available: false, reason: listenUnavailableReason() });
          return;
        }
        listener?.close();
        let announced = false;
        // Whether any text has reached the browser: after that it cannot take over
        // without losing what was already said.
        let heard = false;
        const announce = () => {
          if (announced) return;
          announced = true;
          send({ kind: "listen", available: true });
        };
        listener = openListener(config, {
          onReady: announce,
          onPartial: (text) => {
            announce();
            heard = true;
            send({ kind: "transcript", text, final: false });
          },
          onFinal: (text) => {
            announce();
            heard = true;
            send({ kind: "transcript", text, final: true });
          },
          onError: (reason) => {
            // Only useful before the first result: once text is arriving the
            // browser cannot take over without losing what was already said.
            if (!heard) send({ kind: "listen", available: false, reason });
            listener?.close();
            listener = null;
          },
        }, conversation.speechLang);
        return;
      }

      if (message.kind === "listen_audio") {
        listener?.push(message.data);
        return;
      }

      if (message.kind === "listen_stop") {
        // Ask for the settled text before hanging up. The listener closes itself
        // once the committed transcript arrives; the timer covers the case where
        // it never does.
        listener?.commit();
        const closing = listener;
        listener = null;
        setTimeout(() => closing?.close(), 4000);
        return;
      }

      void conversation.handleUtterance(message.turnId, message.text);
    });

    const teardown = (): void => {
      clearInterval(metricsTimer);
      clearInterval(watchTimer);
      forgetLiveSession();
      cancelLiveWait();
      forgetLive();
      forgetDesk();
      forgetPlan();
      forgetCredits();
      forgetCost();
      forgetActions();
      forgetHealth();
      forgetBoard();
      forgetLang();
      forgetScreenLang();
      forgetModel();
      forgetCall();
      forgetLook();
      listener?.close();
      conversation.close();
    };

    socket.on("close", teardown);
    socket.on("error", (error) => {
      console.error("websocket error:", error);
      teardown();
    });
  }

  return wss;
}

/** The upgrade request reduced to what the guard reads. */
function asGuardRequest(req: IncomingMessage): GuardRequest {
  return { url: req.url, headers: req.headers, socket: req.socket };
}
