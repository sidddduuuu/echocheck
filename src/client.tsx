import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

// ---------- Types ----------
type MemoryItem = { id: string; source: "slack" | "linear" | "calendar" | "fact"; title: string; body: string };
type Transcript = { id: string; speaker: string; text: string; isFinal: number; createdAt: number };
type Intervention = {
  id: string;
  conflicts: string;
  proposedAction: string;
  speechText: string;
  status: "pending" | "confirmed" | "skipped";
};
type ActionLog = { id: string; interventionId: string; kind: string; status: string; detail?: string; externalId?: string };
type VoiceState = "idle" | "listening" | "thinking" | "speaking";

const SOURCE_ICON: Record<string, string> = {
  slack: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 15a2 2 0 1 1-2-2h2zm1 0a2 2 0 0 1 4 0v5a2 2 0 1 1-4 0zM9 6a2 2 0 1 1 2 2H9zm0 1a2 2 0 0 1 0 4H4a2 2 0 1 1 0-4zm9 2a2 2 0 1 1 2 2h-2zm-1 0a2 2 0 1 1-4 0V4a2 2 0 1 1 4 0zm-2 9a2 2 0 1 1-2-2h2zm0-1a2 2 0 0 1 0-4h5a2 2 0 1 1 0 4z"/></svg>`,
  linear: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M2.5 13.3 10.7 21.5a10 10 0 0 1-8.2-8.2zM2.05 10.3 13.7 21.95a10 10 0 0 0 2.5-.66L2.7 7.8a10 10 0 0 0-.65 2.5zM4.2 5.6 18.4 19.8a10 10 0 0 0 1.6-1.3L5.5 4a10 10 0 0 0-1.3 1.6zM7 2.4 21.6 17a10 10 0 0 0-14.6-14.6z"/></svg>`,
  calendar: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/></svg>`,
  fact: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>`,
};

// ---------- Audio unlock + TTS ----------
let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (Ctx) { const c = new Ctx(); c.resume?.(); }
    audioUnlocked = true;
  } catch {}
}

async function playTTS(text: string): Promise<void> {
  const r = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!r.ok) throw new Error(`tts ${r.status}`);
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  return new Promise<void>((resolve) => {
    const audio = new Audio(url);
    audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
    audio.onerror = () => { URL.revokeObjectURL(url); resolve(); };
    audio.play().catch(() => resolve());
  });
}

// ---------- WS ----------
async function mintWsToken(): Promise<string> {
  const r = await fetch("/__sauna/ws-token?scope=user");
  if (!r.ok) throw new Error("ws_token_failed");
  const { token } = await r.json();
  return token;
}
function connectRealtime(path: string, onMessage: (data: string) => void): WebSocket {
  const ws = new WebSocket(location.origin.replace(/^http/, "ws") + path);
  const beat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send("__sauna_ping"); }, 30000);
  ws.addEventListener("message", (e) => { if (e.data !== "__sauna_pong") onMessage(e.data); });
  ws.addEventListener("close", () => clearInterval(beat));
  window.addEventListener("pagehide", () => { clearInterval(beat); try { ws.close(1000); } catch {} });
  return ws;
}

function useSpeechRecognition(onFinal: (t: string) => void, onInterim: (t: string) => void) {
  const recRef = useRef<any>(null);
  const [supported, setSupported] = useState(true);
  const [active, setActive] = useState(false);
  useEffect(() => {
    const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { setSupported(false); return; }
    const rec = new SR();
    rec.continuous = true; rec.interimResults = true; rec.lang = "en-US";
    rec.onresult = (e: any) => {
      let interim = "", final = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript; else interim += r[0].transcript;
      }
      if (interim) onInterim(interim);
      if (final.trim()) onFinal(final.trim());
    };
    rec.onerror = () => setActive(false);
    rec.onend = () => setActive(false);
    recRef.current = rec;
  }, [onFinal, onInterim]);
  return {
    supported, active,
    start: () => { try { recRef.current?.start(); setActive(true); } catch {} },
    stop: () => { try { recRef.current?.stop(); setActive(false); } catch {} },
  };
}

// ---------- Icons ----------
const IconWave = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 12h2M8 6v12M12 3v18M16 8v8M20 11v2"/></svg>
);

// ---------- Overview (landing) ----------
function Overview({ onEnter }: { onEnter: () => void }) {
  return (
    <div className="scrollpage">
      <div className="wrap">
        <div className="hero">
          <span className="eyebrow">Real-time meeting copilot</span>
          <h1>Your team's memory<br /><span className="grad">speaks up</span> before you slip.</h1>
          <p className="lede">
            EchoCheck listens during planning conversations and interrupts the moment someone proposes
            something that conflicts with a decision, deadline, owner, or customer promise the team already made.
            Not a summary after the call. A voice in the room, during it.
          </p>
          <div className="cta">
            <button className="btn big" onClick={onEnter}>Open live session →</button>
            <a className="btn ghost big" href="#how">See how it works</a>
          </div>
        </div>

        <div className="section" id="how">
          <h2>How it works</h2>
          <div className="steps">
            <div className="step-card"><div className="n">1</div><h3>Listens</h3><p>Transcribes the conversation live, one finished sentence at a time.</p></div>
            <div className="step-card"><div className="n">2</div><h3>Checks memory</h3><p>Compares each proposal against the team's remembered decisions, owners, and dates.</p></div>
            <div className="step-card"><div className="n">3</div><h3>Speaks up</h3><p>If it conflicts, EchoCheck says so out loud — citing the exact decision it breaks.</p></div>
            <div className="step-card"><div className="n">4</div><h3>You confirm</h3><p>One click executes the fix: correct the ticket, draft the customer reply, flag the team.</p></div>
          </div>
        </div>

        <div className="section">
          <h2>Why it's different</h2>
          <div className="contrast">
            <div className="box bad">
              <h3>📝 A meeting assistant</h3>
              <p>Records everything and hands you a summary after the call — once the wrong promise has already been made.</p>
            </div>
            <div className="box">
              <h3>🛑 EchoCheck</h3>
              <p>Intervenes at the exact moment context is being lost, while you can still change course. It catches the mistake before it leaves the room.</p>
            </div>
          </div>
        </div>

        <div className="section">
          <h2>The scenario in the live demo</h2>
          <div className="demo">
            <div className="turn"><div className="who">Context</div><div className="bubble">Launch is locked for <b>Aug 5</b>. Security review clears <b>Aug 3</b>. <b>Sam</b> owns the launch ticket. <b>Maya</b> is out of office until Aug 10. A customer, Acme, is waiting on a date.</div></div>
            <div className="turn"><div className="who">You</div><div className="bubble">"Let's promise the customer we'll launch this Friday. Maya can own it."</div></div>
            <div className="turn"><div className="who echo">EchoCheck</div><div className="bubble echo">"Hold on — that conflicts with what's locked. Launch is set for August 5, security review doesn't clear until August 3, Sam owns the ticket, and Maya's out until the 10th. Want me to hold the date with Acme and flag the team?"</div></div>
            <div className="turn"><div className="who">You</div><div className="bubble">"Yes, do that."</div></div>
            <div className="turn"><div className="who echo">Result</div><div className="bubble echo">A real Gmail draft to Acme holding the date, and a real Slack message flagging the conflict to the team — both gated behind your one click.</div></div>
          </div>
        </div>

        <div className="footer-note">
          Live voice input runs in Chrome or Edge on desktop. No mic handy? Use the <b>Simulate</b> button in the live session to play the scenario end-to-end.
        </div>
      </div>
    </div>
  );
}

// ---------- Memory tab ----------
function MemoryTab({ memory, highlightIds, onSync, syncing }: { memory: MemoryItem[]; highlightIds: string[]; onSync: () => void; syncing: boolean }) {
  const slackCount = memory.filter((m) => m.source === "slack").length;
  return (
    <div className="panel" style={{ flex: 1 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <h2 style={{ margin: 0 }}>Remembered context · {memory.length} items</h2>
        <button className="btn ghost" onClick={onSync} disabled={syncing} style={{ padding: "7px 13px" }}>
          {syncing ? "Syncing…" : "↓ Sync Slack"}
        </button>
      </div>
      <div className="empty" style={{ marginBottom: 12, fontSize: 12.5 }}>
        Demo facts plus your real Slack messages ({slackCount} synced). Post in a channel EchoCheck is in, then hit Sync Slack to pull it into memory.
      </div>
      <div className="scroll">
        {memory.length === 0 && <div className="empty">No memory items loaded yet.</div>}
        {memory.map((m) => (
          <div key={m.id} className={`card ${highlightIds.includes(m.id) ? "highlight" : ""}`}>
            <div className="src"><span className="badge" dangerouslySetInnerHTML={{ __html: SOURCE_ICON[m.source] ?? SOURCE_ICON.fact }} />{m.source}</div>
            <div className="title">{m.title}</div>
            <div className="body">{m.body}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- App ----------
function App() {
  const [view, setView] = useState<"overview" | "live">("overview");
  const [liveTab, setLiveTab] = useState<"conversation" | "memory">("conversation");

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [memory, setMemory] = useState<MemoryItem[]>([]);
  const [transcripts, setTranscripts] = useState<Transcript[]>([]);
  const [interventions, setInterventions] = useState<Intervention[]>([]);
  const [actionLog, setActionLog] = useState<ActionLog[]>([]);
  const [voice, setVoice] = useState<VoiceState>("idle");
  const [interim, setInterim] = useState("");
  const [highlightIds, setHighlightIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const refresh = async (sid: string) => {
    const r = await fetch(`/api/session/${sid}`);
    if (!r.ok) return;
    const d = await r.json();
    setMemory(d.memoryItems ?? []);
    setTranscripts(d.transcripts ?? []);
    setInterventions(d.interventions ?? []);
    setActionLog(d.actionLog ?? []);
  };

  const handleIntervention = async (msg: any) => {
    setActiveId(msg.interventionId);
    setHighlightIds((msg.conflicts ?? []).map((c: any) => c.evidenceId || c.evidence_id).filter(Boolean));
    setVoice("speaking");
    try { await playTTS(msg.speech); } catch {}
    setVoice("listening");
    if (sessionId) refresh(sessionId);
  };

  const connectWs = async (sid: string) => {
    try {
      const token = await mintWsToken();
      wsRef.current = connectRealtime(`/realtime?token=${token}&session=${sid}`, (raw) => {
        try {
          const msg = JSON.parse(raw);
          if (msg.type === "transcript") {
            setTranscripts((prev) => [...prev, { id: `l_${Date.now()}_${Math.random()}`, speaker: msg.speaker, text: msg.text, isFinal: msg.isFinal ? 1 : 0, createdAt: Date.now() / 1000 }]);
          } else if (msg.type === "intervention") {
            handleIntervention(msg);
          } else if (msg.type === "no_intervention") {
            setVoice("listening");
          } else if (msg.type === "action_progress") {
            setActionLog((prev) => {
              const idx = prev.findIndex((a) => a.interventionId === msg.interventionId && a.kind === msg.kind);
              if (idx >= 0) { const next = [...prev]; next[idx] = { ...next[idx], status: msg.status, externalId: msg.externalId }; return next; }
              return [...prev, { id: `l_${Date.now()}`, interventionId: msg.interventionId, kind: msg.kind, status: msg.status, externalId: msg.externalId }];
            });
          }
        } catch {}
      });
    } catch (e: any) { setError(`Realtime connection failed: ${e?.message ?? e}`); }
  };

  const boot = async () => {
    if (booted) return;
    setBooted(true);
    try {
      const seedRes = await fetch("/admin/seed", { method: "POST" });
      if (!seedRes.ok) { setError("Could not load the demo session."); return; }
      const { sessionId: sid } = await seedRes.json();
      setSessionId(sid);
      await refresh(sid);
      await connectWs(sid);
    } catch (e: any) { setError(`Startup failed: ${e?.message ?? e}`); }
  };

  const enterLive = () => { unlockAudio(); setView("live"); boot(); };

  const sr = useSpeechRecognition(
    (finalText) => {
      setInterim("");
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      setVoice("thinking");
      ws.send(JSON.stringify({ type: "utterance", text: finalText }));
    },
    (t) => setInterim(t),
  );

  const toggleMic = () => {
    unlockAudio();
    if (sr.active) { sr.stop(); setVoice("idle"); }
    else { sr.start(); setVoice("listening"); }
  };

  const simulate = async () => {
    unlockAudio();
    if (!sessionId) return;
    setVoice("thinking");
    setToast(null);
    try {
      const r = await fetch("/admin/simulate", { method: "POST" });
      const d = await r.json();
      await refresh(sessionId);
      const iv = d.intervention;
      if (iv?.id) {
        setActiveId(iv.id);
        setHighlightIds((iv.conflicts ?? []).map((c: any) => c.evidenceId || c.evidence_id).filter(Boolean));
        setVoice("speaking");
        try { await playTTS(iv.speech); } catch {}
        setVoice("idle");
      } else {
        setVoice("idle");
        setToast({ kind: "err", msg: iv?.reason === "ai_unavailable" ? "AI is temporarily unavailable." : "No conflict detected." });
      }
    } catch (e: any) { setVoice("idle"); setToast({ kind: "err", msg: String(e?.message ?? e) }); }
  };

  const confirm = async (id: string) => {
    const r = await fetch(`/api/actions/${id}/confirm`, { method: "POST" });
    const d = await r.json();
    if (sessionId) await refresh(sessionId);
    setActiveId(null);
    setHighlightIds([]);
    const done = (d.results ?? []).filter((x: any) => x.ok).map((x: any) => x.kind);
    const failed = (d.results ?? []).filter((x: any) => !x.ok).map((x: any) => x.kind);
    if (done.length) {
      setToast({ kind: failed.length ? "err" : "ok", msg: `Executed ${done.join(" + ")}${failed.length ? ` · ${failed.join(", ")} failed` : ""}.` });
      setTimeout(() => setToast(null), 6000);
    } else if (failed.length) {
      setToast({ kind: "err", msg: `${failed.join(", ")} failed.` });
    }
  };

  const skip = async (id: string) => {
    await fetch(`/api/actions/${id}/skip`, { method: "POST" });
    if (sessionId) refresh(sessionId);
    setActiveId(null);
    setHighlightIds([]);
  };

  const syncSlack = async () => {
    setSyncing(true);
    setToast(null);
    try {
      const r = await fetch("/admin/sync-slack", { method: "POST" });
      const d = await r.json();
      if (sessionId) await refresh(sessionId);
      if (!d.ok) { setToast({ kind: "err", msg: `Slack sync failed: ${d.error ?? "unknown"}` }); }
      else {
        const rl = d.channelsRateLimited ? ` (${d.channelsRateLimited} channel${d.channelsRateLimited > 1 ? "s" : ""} rate-limited — click again to fill)` : "";
        setToast({ kind: "ok", msg: d.added > 0 ? `Pulled ${d.added} new Slack message${d.added > 1 ? "s" : ""} into memory${rl}.` : `Memory already up to date${rl}.` });
      }
      setTimeout(() => setToast(null), 7000);
    } catch (e: any) { setToast({ kind: "err", msg: String(e?.message ?? e) }); }
    finally { setSyncing(false); }
  };

  // autoscroll transcript
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [transcripts, interim]);

  const active = interventions.find((i) => i.id === activeId && i.status === "pending");
  const activeActions = active ? actionLog.filter((a) => a.interventionId === active.id) : [];
  const past = interventions.filter((i) => i.status !== "pending").slice(-4).reverse();

  return (
    <div className="app">
      <div className="nav">
        <div className="brand">
          <span className="logo"><IconWave /></span>
          EchoCheck <span className="sub">meeting copilot</span>
        </div>
        <div className="tabs">
          <button className={`tab ${view === "overview" ? "active" : ""}`} onClick={() => setView("overview")}>Overview</button>
          <button className={`tab ${view === "live" ? "active" : ""}`} onClick={enterLive}>Live session</button>
        </div>
        <div className="right">
          {view === "live" && <span className="pill"><span className={`dot ${voice === "idle" ? "" : voice}`}></span>{voice}</span>}
        </div>
      </div>

      {view === "overview" && <Overview onEnter={enterLive} />}

      {view === "live" && (
        <div className="live">
          <div className="live-bar">
            <div className="subtabs">
              <button className={`subtab ${liveTab === "conversation" ? "active" : ""}`} onClick={() => setLiveTab("conversation")}>Conversation</button>
              <button className={`subtab ${liveTab === "memory" ? "active" : ""}`} onClick={() => setLiveTab("memory")}>
                Memory {memory.length > 0 && <span className="count">{memory.length}</span>}
              </button>
            </div>
            <div className="live-controls">
              <button className="btn ghost" onClick={simulate} disabled={!sessionId}>Simulate</button>
              <button className="btn" onClick={toggleMic} disabled={!sr.supported} title={sr.supported ? "" : "Chrome/Edge desktop only"}>
                {sr.active ? "Stop listening" : "Start listening"}
              </button>
            </div>
          </div>

          {!sr.supported && <div className="banner warn">Live mic needs Chrome or Edge on desktop. Use <b>Simulate</b> to run the demo without a mic.</div>}
          {error && <div className="banner err">{error}</div>}
          {toast && <div className={`banner ${toast.kind}`}>{toast.msg}</div>}

          {liveTab === "memory" ? (
            <div className="live-body">
              <MemoryTab memory={memory} highlightIds={highlightIds} onSync={syncSlack} syncing={syncing} />
            </div>
          ) : (
            <div className="live-body">
              <div className="panel col-action">
                <h2>Action</h2>
                <div className="scroll">
                  {!active && past.length === 0 && (
                    <div className="empty">
                      EchoCheck is listening for a proposal that conflicts with the team's memory.<br /><br />
                      Hit <b>Simulate</b>, or click <b>Start listening</b> and say:<br />
                      <em>"Let's promise the customer we'll launch this Friday. Maya can own it."</em>
                    </div>
                  )}
                  {active && (
                    <div className="intervention">
                      <div className="head"><IconWave /> EchoCheck intervenes</div>
                      <div className="speech">{active.speechText}</div>
                      <div className="conflicts">
                        {(() => { try { return JSON.parse(active.conflicts).map((c: any, i: number) => <div key={i}>{c.reason}</div>); } catch { return null; } })()}
                      </div>
                      <div className="actions">
                        <button className="btn" onClick={() => confirm(active.id)}>Confirm & execute</button>
                        <button className="btn ghost" onClick={() => skip(active.id)}>Skip</button>
                      </div>
                      {activeActions.length > 0 && (
                        <div style={{ marginTop: 15 }}>
                          {activeActions.map((a) => (
                            <div key={a.id} className="step">
                              <div className="label">
                                <span className="k">{a.kind}</span>
                                <span className="s">{(() => { try { const p = JSON.parse(a.detail ?? "{}"); return p.subject ?? p.text ?? p.summary ?? ""; } catch { return ""; } })()}</span>
                              </div>
                              <span className={`status ${a.status}`}>{a.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {past.map((i) => {
                    const reason = (() => { try { return JSON.parse(i.conflicts).map((c: any) => c.reason).join(" · "); } catch { return ""; } })();
                    return (
                      <div key={i.id} className="card" style={{ opacity: 0.7 }}>
                        <div className="src">{i.status === "confirmed" ? "✓ confirmed" : "skipped"}</div>
                        <div className="body">{i.speechText}</div>
                        {reason && <div className="body" style={{ marginTop: 6, fontSize: 12 }}>{reason}</div>}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="panel col-transcript">
                <h2>Transcript</h2>
                <div className="scroll" ref={scrollRef}>
                  {transcripts.length === 0 && !interim && <div className="empty">Speak or hit Simulate to begin.</div>}
                  {transcripts.slice(-40).map((t) => (
                    <div key={t.id} className={`line ${t.isFinal ? "" : "interim"}`}>
                      <span className={`who ${t.speaker === "echocheck" ? "echo" : ""}`}>{t.speaker === "echocheck" ? "echo" : "speaker"}</span>
                      {t.text}
                    </div>
                  ))}
                  {interim && <div className="line interim"><span className="who">you</span>{interim}</div>}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
