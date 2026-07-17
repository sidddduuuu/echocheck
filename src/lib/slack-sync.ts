// Pull real Slack messages from the channels the connected account is in and
// turn them into memory items (source="slack"). Idempotent: each message gets a
// stable id (slack_<channelId>_<ts-digits>), so re-syncing only fills gaps.
//
// Handler runtime forbids setTimeout, so we cannot sleep-backoff. conversations.history
// is tightly rate-limited for new apps, so we tolerate a `ratelimited` channel, skip it,
// and report the count — the client can re-trigger to fill the rest.

async function slack(path: string): Promise<any> {
  const res = await fetch(`https://slack.com/api/${path}`, {
    headers: { "Authorization": "Bearer PLACEHOLDER_TOKEN" },
  });
  return await res.json().catch(() => ({ ok: false, error: "bad_json" }));
}

export type SlackMessage = {
  id: string;
  channel: string;
  channelId: string;
  author: string;
  text: string;
  ts: string;
};

export type SlackSyncResult = {
  messages: SlackMessage[];
  channelsScanned: number;
  channelsRateLimited: number;
  error?: string;
};

export async function fetchSlackMessages(perChannel = 15): Promise<SlackSyncResult> {
  const list = await slack("conversations.list?limit=200&types=public_channel");
  if (!list.ok) return { messages: [], channelsScanned: 0, channelsRateLimited: 0, error: list.error ?? "list_failed" };
  const channels: Array<{ id: string; name: string; is_member?: boolean }> = (list.channels ?? []).filter((c: any) => c.is_member);

  // One users.list call (higher rate limit) to resolve display names.
  const userMap: Record<string, string> = {};
  try {
    const ul = await slack("users.list?limit=200");
    for (const u of (ul.members ?? [])) userMap[u.id] = u.profile?.real_name || u.real_name || u.name || u.id;
  } catch {}

  const messages: SlackMessage[] = [];
  let channelsRateLimited = 0;
  let channelsScanned = 0;

  for (const c of channels) {
    const hist = await slack(`conversations.history?channel=${c.id}&limit=${perChannel}`);
    if (!hist.ok) {
      if (hist.error === "ratelimited") channelsRateLimited++;
      continue;
    }
    channelsScanned++;
    for (const m of (hist.messages ?? [])) {
      if (m.subtype) continue; // skip joins / system / bot events
      const text = String(m.text ?? "").trim();
      if (!text || !m.ts) continue;
      if (/has joined the channel|has left the channel/.test(text)) continue;
      const author = userMap[m.user] ?? m.user ?? "someone";
      messages.push({
        id: `slack_${c.id}_${String(m.ts).replace(/\D/g, "")}`,
        channel: `#${c.name}`,
        channelId: c.id,
        author,
        text,
        ts: m.ts,
      });
    }
  }

  return { messages, channelsScanned, channelsRateLimited };
}
