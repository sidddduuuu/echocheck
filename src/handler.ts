import type { AppCtx, AppHandler } from "@sauna/apps-runtime";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { makeDb, now, rid } from "./db";
import {
  sessions,
  memoryItems,
  transcripts,
  interventions,
  actionLog,
} from "./db";
import { tts } from "./lib/tts";
import { detectConflict } from "./lib/detector";
import { execStep } from "./lib/actions";
import { DEMO_MEMORY, DEMO_UTTERANCE, DEMO_SESSION_ID } from "./lib/seed";
import { fetchSlackMessages } from "./lib/slack-sync";

type Env = { sql: any; websocket: any; ctx: AppCtx };
const app = new Hono<{ Bindings: Env }>();

// ---------- llms.txt ----------
app.get("/llms.txt", (c) =>
  c.text(`# EchoCheck agent-facing API

POST /admin/seed              — owner-only. Idempotent. Ensures the demo session (id "demo") + its memory bundle exist. Never wipes synced Slack messages.
POST /admin/sync-slack        — owner-only. Pulls recent messages from the connected Slack channels into memory (source="slack"). Idempotent; safe to re-run.
POST /admin/simulate          — owner-only. Injects the demo utterance through the detector path used by the live mic. Returns the resulting intervention (or null).
GET  /api/sessions            — list sessions.
GET  /api/session/:id         — session + memory_items + transcripts + interventions + action_log in one fetch.
POST /api/tts                 — {text}. Returns audio/mpeg (ElevenLabs TTS via Sauna proxy).
POST /api/actions/:id/confirm — confirm an intervention; executes its proposed steps, broadcasting progress over WS.
POST /api/actions/:id/skip    — mark intervention skipped.
`));

// ---------- Reads ----------
app.get("/api/sessions", async (c) => {
  const db = makeDb(c.env);
  return c.json({ sessions: await db.select().from(sessions).all() });
});

app.get("/api/session/:id", async (c) => {
  const id = c.req.param("id");
  const db = makeDb(c.env);
  const session = await db.select().from(sessions).where(eq(sessions.id, id)).get();
  if (!session) return c.json({ error: "not_found" }, 404);
  const [mem, tr, ints, acts] = await Promise.all([
    db.select().from(memoryItems).where(eq(memoryItems.sessionId, id)).all(),
    db.select().from(transcripts).where(eq(transcripts.sessionId, id)).all(),
    db.select().from(interventions).where(eq(interventions.sessionId, id)).all(),
    db.select().from(actionLog).all(),
  ]);
  return c.json({ session, memoryItems: mem, transcripts: tr, interventions: ints, actionLog: acts });
});

app.post("/api/tts", async (c) => {
  const { text } = await c.req.json<{ text: string }>();
  if (!text?.trim()) return c.json({ error: "text required" }, 400);
  try {
    const buf = await tts(text);
    return new Response(buf, { headers: { "Content-Type": "audio/mpeg" } });
  } catch (e: any) {
    return c.json({ error: String(e?.message ?? e) }, 500);
  }
});

// ---------- Confirm / skip ----------
app.post("/api/actions/:id/confirm", async (c) => {
  const id = c.req.param("id");
  const db = makeDb(c.env);
  const intervention = await db.select().from(interventions).where(eq(interventions.id, id)).get();
  if (!intervention) return c.json({ error: "not_found" }, 404);
  if (intervention.status !== "pending") {
    return c.json({ ok: true, status: intervention.status, note: "already_handled" });
  }
  await db.update(interventions).set({ status: "confirmed" }).where(eq(interventions.id, id)).run();

  const steps = JSON.parse(intervention.proposedAction).steps as Array<{ kind: string; summary: string; payload: any }>;
  const results: any[] = [];

  for (const step of steps) {
    broadcast(c.env, { type: "action_progress", interventionId: id, kind: step.kind, summary: step.summary, status: "running" });
    const actionId = rid("act");
    await db.insert(actionLog).values({
      id: actionId, interventionId: id, kind: step.kind, status: "running",
      detail: JSON.stringify(step.payload), createdAt: now(),
    }).run();
    const result = await execStep(step as any);
    const finalStatus = result.ok ? "done" : "failed";
    await db.update(actionLog).set({ status: finalStatus, externalId: result.externalId ?? null, detail: JSON.stringify(result.detail) }).where(eq(actionLog.id, actionId)).run();
    results.push({ kind: step.kind, ok: result.ok, externalId: result.externalId, error: result.error });
    broadcast(c.env, { type: "action_progress", interventionId: id, kind: step.kind, summary: step.summary, status: finalStatus, externalId: result.externalId, error: result.error });
  }
  return c.json({ ok: true, results });
});

app.post("/api/actions/:id/skip", async (c) => {
  const id = c.req.param("id");
  const db = makeDb(c.env);
  await db.update(interventions).set({ status: "skipped" }).where(eq(interventions.id, id)).run();
  return c.json({ ok: true });
});

// ---------- Admin: seed (idempotent, fixed session id) ----------
app.post("/admin/seed", async (c) => {
  const db = makeDb(c.env);
  const SID = DEMO_SESSION_ID;
  const existing = await db.select().from(sessions).where(eq(sessions.id, SID)).get();
  if (!existing) {
    await db.insert(sessions).values({ id: SID, title: "EchoCheck demo · launch planning", status: "live", createdAt: now() }).run();
  }
  const have = new Set((await db.select().from(memoryItems).where(eq(memoryItems.sessionId, SID)).all()).map((m: any) => m.id));
  for (const m of DEMO_MEMORY) {
    if (have.has(m.id)) continue;
    await db.insert(memoryItems).values({
      id: m.id, sessionId: SID, source: m.source, title: m.title, body: m.body,
      meta: JSON.stringify(m.meta ?? {}), createdAt: now(),
    }).run();
  }
  return c.json({ ok: true, sessionId: SID });
});

// ---------- Admin: sync real Slack messages into memory ----------
app.post("/admin/sync-slack", async (c) => {
  const db = makeDb(c.env);
  const SID = DEMO_SESSION_ID;
  // Ensure the session exists.
  const session = await db.select().from(sessions).where(eq(sessions.id, SID)).get();
  if (!session) {
    await db.insert(sessions).values({ id: SID, title: "EchoCheck demo · launch planning", status: "live", createdAt: now() }).run();
  }

  const result = await fetchSlackMessages(15);
  if (result.error) return c.json({ ok: false, error: result.error }, 502);

  const have = new Set((await db.select().from(memoryItems).where(eq(memoryItems.sessionId, SID)).all()).map((m: any) => m.id));
  let added = 0;
  for (const msg of result.messages) {
    if (have.has(msg.id)) continue;
    await db.insert(memoryItems).values({
      id: msg.id,
      sessionId: SID,
      source: "slack",
      title: `${msg.channel} · ${msg.author}`,
      body: `${msg.author} in ${msg.channel}: "${msg.text}"`,
      meta: JSON.stringify({ channel: msg.channel, channelId: msg.channelId, author: msg.author, ts: msg.ts, live: true }),
      createdAt: now(),
    }).run();
    have.add(msg.id);
    added++;
  }
  return c.json({
    ok: true,
    added,
    scanned: result.messages.length,
    channelsScanned: result.channelsScanned,
    channelsRateLimited: result.channelsRateLimited,
  });
});

// ---------- Admin: simulate the demo utterance ----------
app.post("/admin/simulate", async (c) => {
  const db = makeDb(c.env);
  const session = await db.select().from(sessions).where(eq(sessions.id, DEMO_SESSION_ID)).get();
  if (!session) return c.json({ error: "run_admin_seed_first" }, 400);
  const result = await runDetector(db, DEMO_SESSION_ID, DEMO_UTTERANCE);
  return c.json({ ok: true, utterance: DEMO_UTTERANCE, intervention: result });
});

// ---------- Detector pipeline (shared by WS utterance + /admin/simulate) ----------
async function runDetector(db: any, sessionId: string, utterance: string) {
  const trId = rid("tr");
  await db.insert(transcripts).values({
    id: trId, sessionId, speaker: "participant", text: utterance, isFinal: 1, createdAt: now(),
  }).run();

  const mem = (await db.select().from(memoryItems).where(eq(memoryItems.sessionId, sessionId)).all()).map((m: any) => ({
    id: m.id, source: m.source, title: m.title, body: m.body, meta: m.meta ? JSON.parse(m.meta) : undefined,
  }));
  const recent = (await db.select().from(transcripts).where(eq(transcripts.sessionId, sessionId)).all())
    .slice(-6).map((t: any) => ({ speaker: t.speaker, text: t.text }));

  const det = await detectConflict(mem, recent, utterance);
  if (!det.conflict) return { id: null, reason: det.unavailable ? "ai_unavailable" : (det.error ?? "no_conflict") };

  const intId = rid("int");
  await db.insert(interventions).values({
    id: intId, sessionId, transcriptId: trId,
    conflicts: JSON.stringify(det.conflicts),
    proposedAction: JSON.stringify(det.proposedAction),
    speechText: det.speech, status: "pending", createdAt: now(),
  }).run();
  for (const step of det.proposedAction.steps) {
    await db.insert(actionLog).values({
      id: rid("act"), interventionId: intId, kind: step.kind, status: "pending",
      detail: JSON.stringify(step.payload), createdAt: now(),
    }).run();
  }
  return { id: intId, speech: det.speech, conflicts: det.conflicts, proposedAction: det.proposedAction };
}

function broadcast(env: Env, msg: any) {
  try { env.websocket.broadcast(JSON.stringify(msg)); } catch {}
}

// ---------- WebSocket ----------
export default {
  fetch: (request, env, ctx) => app.fetch(request, { ...env, ctx }),

  websocket: {
    async onConnect(connection, env) {
      const url = new URL(connection.url);
      const sessionId = url.searchParams.get("session");
      if (!sessionId) { connection.close(1008, "session_required"); return; }
      const db = makeDb(env as any);
      const session = await db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
      if (!session) { connection.close(1008, "unknown_session"); return; }
      (connection as any).__sessionId = sessionId;
      connection.send(JSON.stringify({ type: "ready", sessionId }));
    },

    async onMessage(connection, message, env) {
      let data: any;
      try { data = JSON.parse(message as string); } catch { return; }
      const sessionId = (connection as any).__sessionId as string | undefined;
      if (!sessionId) return;
      const db = makeDb(env as any);

      if (data?.type === "utterance" && typeof data.text === "string") {
        const text = data.text.slice(0, 2000);
        env.websocket.broadcast(JSON.stringify({ type: "transcript", speaker: "participant", text }), { exclude: [connection.id] });
        const result = await runDetector(db, sessionId, text);
        if (result.id) {
          env.websocket.broadcast(JSON.stringify({ type: "intervention", interventionId: result.id, speech: result.speech, conflicts: result.conflicts, proposedAction: result.proposedAction }));
        } else {
          env.websocket.broadcast(JSON.stringify({ type: "no_intervention", reason: result.reason }));
        }
        return;
      }
    },

    async onClose() {},
  },
} satisfies AppHandler;
