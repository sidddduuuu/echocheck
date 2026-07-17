// ElevenLabs TTS via Sauna proxy — no account needed, metered to Sauna credits.
// Voice: sauna-main (ys3XeJJA4ArWMhRpcX1D). Model: eleven_v3 (~500 chars/request).
// See skills/global/elevenlabs/text-to-speech/SKILL.md.

const VOICE = "ys3XeJJA4ArWMhRpcX1D";

export async function tts(text: string): Promise<ArrayBuffer> {
  // Keep under eleven_v3 ceiling.
  const trimmed = text.length > 480 ? text.slice(0, 477) + "..." : text;
  const res = await fetch(`https://sauna.local/v1/elevenlabs/v1/text-to-speech/${VOICE}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: trimmed, model_id: "eleven_v3" }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`tts failed ${res.status}: ${body}`);
  }
  return await res.arrayBuffer();
}
