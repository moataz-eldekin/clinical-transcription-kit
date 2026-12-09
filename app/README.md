# Clinical transcription app

The Next.js app for the [Clinical Transcription Kit](../README.md).

## Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Without a Sully key the app runs in **demo mode**: the 8 sample recordings open a saved run (the words Sully Transcription returned, with speakers, times and confidence), the interpreter visit can be "transcribed again" in Spanish from a saved run too, and no Sully request is sent. Recording and uploads need a key.

| Variable | What it does |
|---|---|
| `SULLY_ACCOUNT_ID`, `SULLY_API_KEY` | Your Sully API credentials from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). Leave the key empty for demo mode. |
| `SULLY_API_BASE_URL` | `https://api.sully.ai` |
| `SESSION_SECRET` | Signs the login cookie. Use `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created on first run. |
| `MAX_RECORD_SECONDS` | Longest recording in the browser (default 1800, 30 minutes). |

The check settings (confidence thresholds, the loudness check, medicine endings, Spanish endings, words that look like medicines but are not) are in [`config/check-rules.json`](config/check-rules.json). The medicine names are in [`config/medicines.txt`](config/medicines.txt), and the practice name on the printed transcript is in [`config/clinic.json`](config/clinic.json).

## Logins

| Role | Default login | Can do |
|---|---|---|
| Admin | `admin@example.com` / `change-me` | Manage clinician accounts, view every transcript read only |
| Clinician | `dr.hale@example.com` / `change-me` | Record or upload, review, fix, mark reviewed, export, print |

Change both passwords before anyone else can reach the app.

## Where things are

| Path | What it is |
|---|---|
| `components/transcript/NewTranscript.tsx` | Step 1: a sample, an upload or a recording (live text from Sully Streaming, a 16 kHz WAV kept for Transcription), the language, consent, the loudness envelope |
| `app/api/transcripts/route.ts` | Sends the audio to Sully Transcription, deletes the job, keeps the audio for playback, runs the checks |
| `app/api/stream/token/route.ts` | A short-lived Streaming token, so the API key never reaches the browser |
| `lib/roles.ts` | Who is who: clinician, patient, family, interpreter, from what each voice says |
| `lib/envelope.ts` | Loudness every 100 ms, speech with no words, pauses |
| `lib/medicines.ts`, `lib/rxnav.ts` | Medicine names from the list, Spanish forms, RxNorm suggestions |
| `lib/flags.ts` | Every check, each pointing at a time in the recording |
| `lib/edits.ts` | Fix, keep, move, roles, mark reviewed, with the edit log |
| `lib/export.ts` | Text, WebVTT captions, JSON |
| `components/transcript/TranscriptView.tsx` | The review screen: player and timeline, clickable words, flags, speakers, medicines, changes, the API calls panel |
| `app/(print)/print/[id]` | The printable transcript |
| `test-data/recordings/` | 8 synthetic recordings: the script with times, the audio, the answer key, and a saved run for demo mode |
| `scripts/make-samples.py` | Makes the sample audio with ElevenLabs voices (phone line and noisy room effects with ffmpeg) |
| `scripts/unit.ts` | Offline tests (`npm run test:unit`, no keys, $0) |
| `scripts/eval.ts` | The live eval: each sample through Sully Transcription, graded against its answer key |
| `docs-sully/` | The Sully docs pages this app was built from |

## Eval

```bash
npm run eval                     # all 8, about $0.05; --only 01,05 for some; --saved to reuse saved results
npm run eval -- --record-demo    # also save transcript.json and envelope.json for demo mode
```

It needs your keys in `.env.local`. Results go to `eval/RESULTS.md`.
