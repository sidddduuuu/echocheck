---
name: echocheck
description: Real-time meeting copilot that speaks up when a proposal conflicts with prior decisions, deadlines, owners, or customer commitments.
manifest_version: 1
enabled: true
visibility: private
---

# EchoCheck

Voice agent that listens during planning conversations and intervenes **at the moment context is being lost**.

- **Input:** Browser SpeechRecognition (Chrome/Edge desktop) — per-utterance final chunks sent over a WebSocket.
- **Brain:** Sauna LLM (`balanced`) compares the latest utterance against a memory bundle (Slack / Linear / Calendar / customer commits) and returns structured conflicts + a proposed action.
- **Output:** ElevenLabs TTS plays the spoken intervention; the UI highlights the evidence cards, shows the intervention, and gates the action behind a Confirm click.
- **Writes:** On Confirm, drafts a real Gmail reply to the customer and posts a real Slack message in the internal launch-coordination channel. Linear updates are still mocked.

## How to demo (Chrome/Edge desktop only)

1. Open the deployed URL.
2. Click **Start listening** (browser mic permission).
3. Read the seeded memory cards on the left (Slack "launch moved to Aug 5", Linear "Sam is owner", Calendar "Maya away", "Security review finishes Aug 3").
4. Say: *"Let's promise the customer we'll launch this Friday. Maya can own it."*
5. EchoCheck speaks up, the cards highlight, and an intervention appears. Click **Confirm** to see the action progress.
6. Or hit the **Simulate** button (top right) to inject the same utterance via the test hook without using the mic.

## Connections pinned at deploy

- `siddharth.ieeja@gmail.com` (Gmail, `conn_BhHSY2Lw2xOE`) — used to draft the real customer reply.
- Sauna Test workspace (Slack, `apn_Dph1P9j`) — used to post the real internal flag in the launch-coordination channel.

## Deferred

- ElevenLabs Conversational AI (duplex / barge-in): requires the user's own ElevenLabs account for agent CRUD + signed-URL direct-connect from the browser. The current architecture uses browser SpeechRecognition + Sauna ElevenLabs TTS, which works with no account and metered to Sauna credits.
- Real Linear actions: connect Linear via Pipedream OAuth and swap `mockLinear()` in `src/lib/actions.ts` for a real GraphQL `issueUpdate` to `https://api.linear.app/graphql`.
