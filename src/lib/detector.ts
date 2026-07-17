// Conflict detector: Sauna LLM (balanced) decides if the latest utterance
// conflicts with the memory bundle. Returns strict JSON.
//
// On parse failure → { conflict: false } (never block the demo on model noise).
// On 402 (owner out of credits) → { conflict: false, unavailable: true } so the UI
// can show "AI temporarily unavailable" without retry-looping or 500-ing.

import OpenAI from "openai";

export type MemoryItem = {
  id: string;
  source: "slack" | "linear" | "calendar" | "fact";
  title: string;
  body: string;
  meta?: any;
};

export type ConflictReason = { evidenceId: string; reason: string };

export type ProposedStep = {
  kind: "gmail" | "linear" | "slack";
  summary: string;
  payload: Record<string, any>;
};

export type DetectorResult =
  | { conflict: false; unavailable?: boolean; error?: string }
  | {
      conflict: true;
      conflicts: ConflictReason[];
      proposedAction: { steps: ProposedStep[] };
      speech: string;
    };

const SYSTEM = `You are EchoCheck, a meeting guardian. Your job is to speak up the INSTANT a participant proposes something that conflicts with prior decisions, deadlines, owners, or customer commitments that the team has already locked in.

You receive a memory bundle (the team's remembered facts) and the recent transcript window (what people have just said).

DECIDE:
- Does the LATEST utterance contain a proposal (a commitment, deadline, owner assignment, or customer-facing promise) that contradicts any item in the memory bundle?
- If yes, return structured conflicts and a concrete proposed action.
- If no, return {"conflict": false}.

RULES:
- Conflicts must be SPECIFIC: cite one evidence item per conflict with a short reason.
- proposedAction.steps: each step has kind in {"gmail","linear","slack"}, a human-readable summary, and a payload that can be executed verbatim by EchoCheck (e.g. for kind="gmail" payload = {to, subject, body, in_reply_to}).
- When the memory bundle contains a customer email thread (a memory item whose title or meta mentions "Gmail thread" / "email thread" / an explicit customer email), the proposedAction MUST include a gmail step replying to that customer — be polite, hold the date, and DO NOT commit a wrong date. Use the customer's email from meta.email if present, otherwise infer it from the company name in the title (e.g. acmecorp.com).
- A slack step (posting in the relevant internal channel to flag the conflict to the team) is almost always appropriate too. Pick the channel from a memory item's meta.channel if named there, otherwise "#launch-coordination".
- speech: ≤60 words. Plain prose for TTS — no markdown, no URLs, no bullet points. Speak AS EchoCheck, addressing the team. Be specific: cite the conflicting date / name / decision.
- Output STRICT JSON only. No prose outside the JSON.`;

export async function detectConflict(
  memory: MemoryItem[],
  recentTranscript: { speaker: string; text: string }[],
  latestUtterance: string,
): Promise<DetectorResult> {
  const client = new OpenAI({ baseURL: "https://sauna.local/v1/llms", apiKey: "sauna" });

  const userMsg = JSON.stringify({
    memory_bundle: memory.map((m) => ({ id: m.id, source: m.source, title: m.title, body: m.body })),
    recent_transcript: recentTranscript,
    latest_utterance: latestUtterance,
  });

  let raw: string;
  try {
    const res = await client.responses.create({
      model: "balanced",
      instructions: SYSTEM,
      input: userMsg,
    });
    raw = res.output_text;
  } catch (e: any) {
    const status = e?.status ?? e?.response?.status;
    if (status === 402) return { conflict: false, unavailable: true };
    return { conflict: false, error: String(e?.message ?? e) };
  }

  // Parse defensively.
  const parsed = safeParse(raw);
  if (!parsed) return { conflict: false, error: "parse_failed" };
  if (parsed.conflict !== true) return { conflict: false };
  if (!Array.isArray(parsed.conflicts) || typeof parsed.speech !== "string") {
    return { conflict: false, error: "schema_invalid" };
  }
  return {
    conflict: true,
    conflicts: parsed.conflicts,
    proposedAction: parsed.proposedAction ?? { steps: [] },
    speech: parsed.speech,
  };
}

function safeParse(s: string): any {
  try {
    // Strip code fences if the model wrapped output.
    const cleaned = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
    return JSON.parse(cleaned);
  } catch {
    // Try to find the first {...} block.
    const m = s.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch {}
    }
    return null;
  }
}
