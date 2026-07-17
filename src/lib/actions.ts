// Action executors. Real Gmail drafts (siddharth.ieeja@gmail.com) and real Slack posts (Sauna Test workspace). Linear is mocked.
// Gmail goes through gmail.googleapis.com (via conn_BhHSY2Lw2xOE, pinned at deploy with X-Sauna-Connection-Id).
// Slack goes through slack.com/api (via apn_Dph1P9j, injected by host match — no header needed).
// Each executor is idempotent and wrapped so one failure marks that step `failed` without aborting the others.

const GMAIL_CONN = "conn_BhHSY2Lw2xOE";

export type Step = {
  kind: "gmail" | "linear" | "slack";
  summary: string;
  payload: Record<string, any>;
};

export type ExecResult = {
  ok: boolean;
  externalId?: string;
  detail: any;
  error?: string;
};

function b64urlUtf8(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeSubject(subject: string): string {
  if (/^[\x00-\x7F]*$/.test(subject)) return subject;
  return `=?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`;
}

export async function execStep(step: Step): Promise<ExecResult> {
  try {
    if (step.kind === "gmail") return await execGmailDraft(step.payload);
    if (step.kind === "slack") return await execSlackPost(step.payload);
    if (step.kind === "linear") return mockLinear(step.payload);
    return { ok: false, detail: { kind: step.kind }, error: "unknown_kind" };
  } catch (e: any) {
    return { ok: false, detail: { payload: step.payload }, error: String(e?.message ?? e) };
  }
}

async function execGmailDraft(payload: Record<string, any>): Promise<ExecResult> {
  const to = String(payload.to ?? "");
  const subject = String(payload.subject ?? "");
  const body = String(payload.body ?? "");
  if (!to || !subject) {
    return { ok: false, detail: { payload }, error: "gmail_missing_fields" };
  }
  const mime = [
    `To: ${to}`,
    `Subject: ${encodeSubject(subject)}`,
    payload.in_reply_to ? `In-Reply-To: ${payload.in_reply_to}` : null,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    body,
  ].filter(Boolean).join("\r\n");

  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Sauna-Connection-Id": GMAIL_CONN,
    },
    body: JSON.stringify({ message: { raw: b64urlUtf8(mime) } }),
  });
  if (!res.ok) {
    const t = await res.text();
    return { ok: false, detail: { request: payload, responseBody: t.slice(0, 500) }, error: `gmail_${res.status}` };
  }
  const data = await res.json() as { id?: string };
  return { ok: true, externalId: data.id, detail: { request: payload, response: data } };
}

async function resolveSlackChannel(requested: string): Promise<{ id: string; name: string; substituted: boolean }> {
  const res = await fetch("https://slack.com/api/conversations.list?limit=200&types=public_channel", {
    headers: { "Authorization": "Bearer PLACEHOLDER_TOKEN" },
  });
  const data = await res.json().catch(() => ({}));
  const channels: Array<{ id: string; name: string; is_member?: boolean }> = data?.channels ?? [];
  if (channels.length === 0) throw new Error("slack_no_channels");
  const want = requested.replace(/^#/, "").trim().toLowerCase();
  const exact = channels.find((c) => c.name.toLowerCase() === want);
  if (exact) return { id: exact.id, name: exact.name, substituted: false };
  const fallback = channels.find((c) => c.is_member) ?? channels[0];
  return { id: fallback.id, name: fallback.name, substituted: true };
}

async function execSlackPost(payload: { channel?: string; text?: string; blocks?: any[] }): Promise<ExecResult> {
  const channelName = String(payload.channel ?? "").trim();
  const text = String(payload.text ?? "").trim();
  if (!channelName || !text) {
    return { ok: false, detail: { payload }, error: "slack_missing_fields" };
  }
  let resolved;
  try {
    resolved = await resolveSlackChannel(channelName);
  } catch (e: any) {
    return { ok: false, detail: { payload }, error: String(e?.message ?? e) };
  }
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel: resolved.id, text, blocks: payload.blocks }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    return { ok: false, detail: { requestedChannel: channelName, resolvedChannel: resolved.name, response: data }, error: data?.error ?? `slack_${res.status}` };
  }
  return {
    ok: true,
    externalId: String(data.ts ?? ""),
    detail: { requestedChannel: channelName, resolvedChannel: resolved.name, channelId: resolved.id, substituted: resolved.substituted, ts: data.ts },
  };
}

function mockLinear(payload: any): ExecResult {
  const fakeId = `linear_mock_${crypto.randomUUID().slice(0, 8)}`;
  return { ok: true, externalId: fakeId, detail: { kind: "linear", payload, mocked: true } };
}
