# Notes for coding agents

- Read `../README.md` and `README.md` first. The Sully docs this app follows are in `docs-sully/`.
- Every Sully request is billable. Never retry one automatically. A transcript is one Transcription call; a re-run in another language is a second one, only when the reviewer clicks it.
- The Sully key never reaches the browser. Uploads go from the browser to this server, then to Sully Transcription, and the job is deleted from Sully when the words come back. Live text uses a short-lived Streaming token from `/api/stream/token`.
- The recording is kept in `data/audio/` so the reviewer can listen while checking. The reviewer can delete it from the transcript page; deleting the transcript deletes it too.
- Who is who (`lib/roles.ts`) and every check (`lib/flags.ts`) are plain code. Medicine names are checked against `config/medicines.txt` and RxNorm (RxNav `spellingsuggestions`, free, no key). Never let a model decide what was said.
- Settings for the checks are in `config/check-rules.json`. The missing-speech check compares the loudness envelope (`lib/envelope.ts`, measured in the browser) with the word times.
- What Sully heard is never thrown away: a fix keeps the original in the word's `o` field and in the edit log, and the JSON export includes it as `heard_by_sully`.
- A transcript can be marked reviewed only when every flag is fixed, kept or moved. Any later change clears it.
- Sully Transcription failed on AAC (.m4a, .mp4) in our tests. Send WAV, MP3, WebM or FLAC.
- `.env.local` and `data/` hold keys, accounts, transcripts and audio. Never commit them.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
