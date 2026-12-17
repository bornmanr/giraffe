# Giraffe

A private meeting assistant for a small group of friends and family. Giraffe records a meeting from the browser, transcribes it in near-live chunks, translates between English and Afrikaans, and rewrites the meeting notes (summary, decisions, action items) while the meeting is still running.

Built as one Cloudflare Worker with static assets: D1 for data, R2 for audio replay, Workers AI for transcription/translation/notes, and a scheduled cleanup job.

## What's included

- **Accounts** — email + password logins, invite-code signups, per-user private meetings, admin invite management
- **Recorder** — browser microphone capture plus optional computer-audio capture for online calls (desktop Chrome), live waveform, pause/resume, animated mascot states (listening, transcribing, thinking, done)
- **Live transcript + translation** — 6-second WAV chunks sent to the Worker for transcription and EN↔AF translation
- **Live notes** — rewritten on the first chunk and every 5 chunks (~30 s), plus a final polish when the meeting ends
- **History** — saved meetings with audio player, notes, transcript, `.txt` download, delete
- **Sharing** — revocable read-only link with notes and transcript (no audio, no login needed)
- **Retention** — meetings, audio, transcripts, notes and share links auto-delete 7 days after the meeting ends; abandoned recordings are removed after 24 hours
- **Free-tier alerts** — email alert at 80% and 100% of daily AI neurons, R2 storage and estimated D1 storage (once per resource per day)

## Local development

Requires Node.js 20+.

```bash
npm install
cp .dev.vars.example .dev.vars      # MOCK_AI=true, invite code giraffe-dev
npm run db:migrate:local
npm run dev                         # http://localhost:8787
```

With `MOCK_AI=true`, transcription/translation/notes return deterministic sample data so the full flow works without Cloudflare credentials. Sign in at `/login.html` and create the first account (default `.dev.vars` invite code: `giraffe-dev`).

Run the scheduled cleanup/alert job locally:

```bash
curl -X POST "http://127.0.0.1:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=giraffe" \
  -H 'Content-Type: application/json' -d '{"cron":"0 * * * *"}'
```

## Deploying to Cloudflare

Run these from the repository root once the Cloudflare account is ready:

```bash
npx wrangler login

# 1. Create resources and put the D1 database id into wrangler.jsonc
npx wrangler d1 create giraffe-db
npx wrangler r2 bucket create giraffe-audio
npx wrangler r2 bucket lifecycle add giraffe-audio expire-audio audio/ --expire-days 8

# 2. Apply the schema remotely
npm run db:migrate

# 3. Configure secrets / vars (see below), then deploy
npm run deploy
```

### Auto-deploy

Merging to `main` triggers `.github/workflows/deploy.yml`, which applies any pending D1 migrations and runs `wrangler deploy`. The workflow uses the `production` GitHub environment, which needs two secrets (Settings → Environments → production → Secrets):

- `CLOUDFLARE_API_TOKEN` — API token with Workers Scripts: Edit, D1: Edit, Workers R2 Storage: Edit and Workers AI: Edit
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account id

Update these in `wrangler.jsonc` before deploying:

| Name | Purpose |
| --- | --- |
| `database_id` | The id returned by `wrangler d1 create giraffe-db` |
| `ADMIN_EMAIL` | Your email; becomes admin on signup and receives alerts if `ALERT_EMAIL` is empty |

Secrets (via `wrangler secret put <NAME>`):

| Name | Purpose |
| --- | --- |
| `INVITE_CODES` | Optional comma-separated invite codes. If empty, admin-generated codes from the Invites page are used; the very first signup can bootstrap when no codes exist at all |
| `RESEND_API_KEY` | Resend API key for alert emails |
| `GROQ_API_KEY` | Optional but recommended for Afrikaans accuracy: switches speech-to-text to Groq Whisper large-v3 (free tier). Uses `GROQ_STT_MODEL` (default `whisper-large-v3`). If unset, Workers AI Whisper turbo is used |
| `ALERT_EMAIL` | Where alerts go (defaults to `ADMIN_EMAIL`, then the first admin account) |

Optional vars in `wrangler.jsonc`:

| Var | Default | Purpose |
| --- | --- | --- |
| `ALERT_FROM` | `Giraffe <onboarding@resend.dev>` | Sender for alert emails. With Resend's test sender, alerts can only go to your Resend account email; verify a domain for any recipient |
| `ALERT_WEBHOOK_URL` | empty | Alternative to Resend: POST alert JSON to a webhook (e.g. Discord/Slack/ntfy) |
| `WHISPER_MODEL` | `@cf/openai/whisper-large-v3-turbo` | Speech-to-text model |
| `TEXT_MODEL` | `@cf/meta/llama-4-scout-17b-16e-instruct` | Translation/notes model |
| `NOTES_EVERY_CHUNKS` | `5` | Rewrite notes every N chunks (first chunk always rewrites) |
| `NEURON_DAILY_LIMIT` | `10000` | Daily Workers AI free neuron limit used for alert thresholds |
| `R2_LIMIT_BYTES` | `10737418240` | R2 free storage limit (10 GB) |
| `D1_LIMIT_BYTES` | `524288000` | D1 per-database free storage limit (500 MB) |
| `ALERT_THRESHOLD` | `0.8` | Alert threshold (80%) |

Without `RESEND_API_KEY` (or `ALERT_WEBHOOK_URL`), alerts are logged and recorded in `alert_log` but no email is sent.

### Free-tier estimate

- **Workers AI**: 10,000 neurons/day. Usage is tracked from the neuron counts Workers AI reports for each call (with a pricing-based fallback estimate). Whisper is roughly 41 neurons per audio minute; translations and notes use Llama 4 Scout. At default ~5-chunk note rewrites, expect roughly an hour of recorded speech per day within the free allowance. If the allowance is hit, transcription pauses until 00:00 UTC and the app shows a friendly error; existing notes are kept.
- **R2**: 10 GB; 16 kHz WAV chunks are not stored — only the compressed browser recording (WebM/Opus) is kept, about 30–60 MB/hour.
- **D1**: 5 GB total / 500 MB per database; plenty for text transcripts and notes.

### Notes

- Computer audio capture uses `getDisplayMedia({ audio: true })`, available on desktop Chrome/Edge; on other browsers the option is disabled and microphone-only recording still works.
- Without computer audio, speakers are labelled `Speaker`; with it, microphone chunks are labelled `Me` and shared tab/system audio `Them`.
- Audio replay is uploaded once when the meeting ends (60 MB cap). If the upload fails, transcript and notes are still saved.
- Share links are read-only and include notes, transcript and translations; they never expose audio.
- Choosing the same source and target language (e.g. English → English) gives transcript-only notes with no translation calls.
