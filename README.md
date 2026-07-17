# EchoCheck

**Your team's memory speaks up before you make the same mistake twice.**

EchoCheck is a real-time meeting copilot. It listens during planning conversations and interrupts the moment someone proposes something that conflicts with a decision, deadline, owner, or customer commitment the team already made. Not a summary after the call — a voice in the room, during it.

## The idea

Meeting assistants record everything and hand you a summary *after* the call, once the wrong promise has already been made. EchoCheck intervenes at the exact moment context is being lost, while you can still change course.

### Demo scenario

The app preloads a memory bundle:
- **Slack:** launch was moved to August 5
- **Linear:** the launch ticket (ENG-442) is assigned to Sam
- **Calendar:** Maya is out of office until Aug 10
- **Fact:** the security review finishes Aug 3
- **Gmail thread:** a customer (Acme) is waiting on a date

Then someone says: *"Let's promise the customer we'll launch this Friday. Maya can own it."*

EchoCheck speaks up:

> "Hold on — that conflicts with what's locked. Launch is set for August 5, security review doesn't clear until August 3, Sam owns the ticket, and Maya's out until the 10th. Want me to hold the date with Acme and flag the team?"

On **Confirm**, it drafts a real Gmail reply to the customer and posts a real Slack message flagging the conflict — both gated behind one click.

## How it works

1. **Listens** — the browser transcribes speech (Web Speech API), one finished sentence at a time, streamed to the backend over a WebSocket.
2. **Checks memory** — each utterance is compared against the memory bundle by an LLM (via Sauna's LLM routing), which returns structured conflicts + a proposed action.
3. **Speaks up** — the spoken intervention is generated with ElevenLabs TTS and played in the browser.
4. **You confirm** — nothing writes to an external system until you click Confirm. Then the proposed steps execute (Gmail draft, Slack post).

Real Slack messages can be pulled into memory on demand via **Sync Slack**, so EchoCheck checks proposals against your actual conversations, not just seeded data.

## Architecture

Built as a [Sauna App](https://sauna.new) — a long-lived deployed handler with its own URL, SQLite database, and WebSocket support.

```
apps/echocheck/
├── app.md                 # manifest (visibility, description)
├── package.json           # hono, drizzle-orm, react, openai
├── migrations/            # Drizzle migrations (applied at boot)
├── public/index.html      # frontend shell + styles
└── src/
    ├── handler.ts         # Hono routes + WebSocket namespace
    ├── client.tsx         # React frontend (Overview + Live session)
    ├── schema.ts          # Drizzle schema (sessions, memory, transcripts, interventions, action_log)
    ├── db.ts              # sqlite-proxy adapter
    └── lib/
        ├── detector.ts    # conflict-detection LLM call + prompt
        ├── actions.ts     # Gmail draft + Slack post executors
        ├── tts.ts         # ElevenLabs TTS via Sauna proxy
        ├── slack-sync.ts  # pull real Slack messages into memory
        └── seed.ts        # demo memory bundle
```

### Data model

- `sessions` — a planning session
- `memory_items` — the remembered context cards (slack / linear / calendar / fact)
- `transcripts` — what was said
- `interventions` — a detected conflict + proposed action + spoken text
- `action_log` — each executed step with its external id (Gmail draft id, Slack ts)

### Integrations

- **ElevenLabs** — text-to-speech (via Sauna proxy, no key needed)
- **Sauna LLM routing** — the conflict detector (`balanced` tier)
- **Gmail** — real customer-reply drafts
- **Slack** — real internal flag messages + reading channel history into memory

## Running it

This is a Sauna App. Deploy with the Sauna `app_deploy` tool against the `apps/echocheck/` folder, pinning the Gmail and Slack connections. The frontend serves at the app's root URL; the API lives under `/api/*` and `/admin/*`.

## Notes

- Live voice input runs in Chrome/Edge on desktop (Web Speech API). No mic? The **Simulate** button plays the scenario end-to-end.
- Linear updates are currently mocked; swap `mockLinear()` in `src/lib/actions.ts` for a real GraphQL `issueUpdate` once a Linear account is connected.
- The `conn_*` / `apn_*` identifiers in the source are opaque Sauna connection references, not credentials — the platform injects real tokens at runtime.
