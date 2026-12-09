# Build your own clinical transcription tool with one prompt

Copy the prompt below into an AI coding agent (Claude Code, Cursor, Codex or similar), started in an empty folder. It builds the same app that lives in [`app/`](app/): record a visit in the browser or upload a recording, get a transcript with every word's time, speaker and confidence from [Sully Transcription](https://docs.sully.ai/transcription-v2.md) (with live text from [Sully Streaming](https://docs.sully.ai/streaming-transcription.md) while recording), and review it next to the audio. Plain code works out who is who and flags what to listen to.

**Before you start**

- Node.js 20 or newer, `ffmpeg` and Python 3 (for the sample audio), and git
- A Sully API account ID and API key from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). You can skip this; the app runs in demo mode without keys.
- An ElevenLabs API key for the sample recordings (or any text-to-speech voices you have, including one that speaks Spanish)
- About 90 minutes of agent time

After the build, follow [Part 2](#part-2-after-the-build) to log in, review your first transcript and get it ready for real use.

---

## Part 1: the prompt

````text
Build a production-quality clinical transcription web app on the Sully API (seed organization: "Riverside Family Medicine", 48 Riverside Avenue, Suite 200, Springfield, IL 62701, phone (555) 204-6100). A clinician records a visit in the browser or uploads a recording, picks the language, and gets a transcript to review next to the audio. The app works in six steps: (1) the audio from a recording (with live text from Sully Streaming), an upload or a sample goes to Sully Transcription, (2) every word comes back with its time, speaker number and confidence, (3) plain code groups the words into turns and names each voice (Clinician, Patient, Family, Interpreter, Other); the reviewer can change any role, (4) plain-code checks flag what to listen to: speech with no words, one voice only, speaker changes in the wrong place, medicine names that are not real (checked against RxNorm), numbers that read two ways and unsure doses, other unsure words, (5) the reviewer clicks a word to hear it, fixes it, keeps it or gives it to another speaker, with an edit log, and marks it reviewed when every flag is settled, (6) export TXT, WebVTT and JSON, and print. Work step by step, run the code as you go, and do not stop until every check in "Verify" passes.

## 1. Read first

Read the Sully docs before writing API code: https://docs.sully.ai/llms.txt, then https://docs.sully.ai/transcription-v2.md and https://docs.sully.ai/streaming-transcription.md. Follow them exactly for endpoints, headers and errors.
- Transcription v2: POST {SULLY_API_BASE_URL}/v2/audio/transcriptions (multipart: audio, language, dictation=false; headers X-Account-Id and X-Api-Key), poll GET /v2/audio/transcriptions/{id} every 2 seconds until completed or failed, then DELETE it. Words are in data.result.channels[0].words[{word, punctuated_word, start, end, confidence, speaker, speaker_confidence}]. $0.30 per audio hour.
- Streaming: the server gets a token from POST /v1/audio/transcriptions/stream/token; the browser opens wss://api.sully.ai/v1/audio/transcriptions/stream?account_id=...&api_token=...&sample_rate=16000&encoding=linear16&language=... and sends {"audio": base64 of 100 ms of 16-bit PCM}. Messages: {type:"status", status:"connected"}, {type:"transcript", text, is_final}, {type:"error"}. $0.39 per audio hour.
- Never auto-retry a Sully request: every one is billable. Record x-request-id.
- Facts we found on a real account (check them yourself before you build on them):
  - Sent with the wrong language, Sully drops the other language's speech with no error. Sent as "en", an interpreted visit lost all its Spanish and came back as one voice.
  - Sent as "es", mixed English and Spanish both came through, but the interpreter's Spanish lines went under the patient's speaker number.
  - A Spanish-only visit came back as one voice with "es" and two with "es-419". Offer es-419 as "Spanish" and es as "English and Spanish".
  - Numbers often come back as words ("two twelve" for 212). Speaker changes land a word or two late.
  - AAC (.m4a, .mp4) failed in an earlier test; refuse it with a message to convert to MP3 or WAV.
- RxNav: GET https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json?name=<word> is free with no key; it maps Spanish forms (metformina, omeprazol, glipicida) and misspellings to RxNorm names. Cache results in data/rxnav-cache.json, time out after 8 s, and treat no answer as "RxNav could not be reached".

## 2. Stack

Next.js (App Router, TypeScript), Tailwind CSS v4, lucide-react (strokeWidth 1.5), tsx for scripts. Plain fetch for Sully (no SDK) so every request maps 1:1 to a curl. Local storage in JSON files under ./data (gitignored) behind one store module (accounts.json, transcripts/<id>.json, audio/<id>.<ext>), with a process-wide write lock and atomic writes. The Sully key stays on the server. Config in .env.local with a committed .env.example: SULLY_ACCOUNT_ID, SULLY_API_KEY, SULLY_API_BASE_URL=https://api.sully.ai, SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, MAX_RECORD_SECONDS (default 1800). Organization in config/clinic.json; check settings in config/check-rules.json; about 250 generic medicine names in config/medicines.txt. In next.config add test-data and config to outputFileTracingIncludes.

## 3. Accounts

- Two roles: admin and clinician (provider). Every page and API route except /login and /api/auth/login requires login, enforced in middleware (proxy) AND inside each route; reload the account on every request.
- Passwords hashed with node:crypto scrypt and a per-user salt; compare with timingSafeEqual. Login = httpOnly, SameSite=Lax, Secure-in-production cookie, HMAC-signed with SESSION_SECRET, 12-hour expiry.
- First run seeds the admin from ADMIN_EMAIL / ADMIN_PASSWORD (default admin@example.com / change-me, with a loud console warning) and one clinician dr.hale@example.com / change-me (Maya Hale, MD, Family medicine).
- Admin (/admin): add, edit, reset password and remove clinicians (name, unique email, password min 8, credentials MD, DO, NP, PA, RN, Scribe, Other, specialty, NPI optional). The admin sees every transcript read only (403 on any change).
- Clinicians see only their own transcripts; anyone else's returns 404 from pages and APIs.

## 4. Step 1: the recording

- A transcript = {id, createdAt, updatedAt, demo, provider, title, language, consent {by, at}, source "sample"|"upload"|"record"|"saved", sourceName, sample?, audio? {file, mime, bytes}, seconds, words[{w, c, start, end, s, lang?, o?}], speakers[{n, role, name?, how, sure, words}], flags[], medicines[], envelope?, live?, edits[], reviewed? {by, at, flags, edits}, calls[]}. `o` is what Sully heard before a fix.
- /transcripts/new: "Sample" (the 8 samples with what each tests and an audio player), "Upload" (WAV, MP3, WebM, FLAC, OGG up to 50 MB; refuse AAC), "Record". Fields: title, language (en English, es-419 Spanish, es English and Spanish, fr, de, pt-BR, zh, hi, vi, ko, ru, it). A required consent checkbox: "Everyone in this recording agreed to it being recorded and sent to Sully for transcription." The server refuses a transcript without it.
- Record: getUserMedia, an AudioWorklet that downsamples to 16 kHz 16-bit PCM. Start recording at once; fetch a Streaming token, open the WebSocket, and send the backlog when it says connected, then every 100 ms chunk. Show finals and the current partial as "Live text (Sully Streaming)". If Streaming fails, keep recording and say so. "Stop and transcribe": send 2 s of silence, close after 2 s with no new message (never wait over 10 s), build a WAV from the PCM, and upload it with the loudness envelope, the live text stats and the token call.
- Upload: measure the loudness envelope in the browser (decodeAudioData, OfflineAudioContext at 16 kHz) and send it with the file.
- POST /api/transcripts (clinicians only): multipart (audio + fields) or JSON {source: "sample"|"saved", sample, language?, consent}. Send the audio to Transcription, wait up to 240 s, delete the job, keep the audio in data/audio for playback. Cost = seconds x $0.30 / 3600 on the create call; the stream call costs seconds x $0.39 / 3600.
- GET /api/transcripts/[id]/audio with Range support. POST /api/transcripts/[id]/rerun {language}: transcribe the same audio again and rebuild everything (log it; earlier fixes are dropped). PATCH /api/transcripts/[id] with one action. DELETE removes the transcript and its audio; "Delete the recording" removes only the audio.
- Map Sully errors to plain messages (400, 401, 402 insufficient credits, 404, 409, 429, 5xx, network errors, timeouts), with the request ID.

## 5. Step 2 and 3: words, turns and who is who (plain code, pure functions)

- Turns: consecutive words with the same speaker number, with the word index range.
- Roles from what each voice says. Clinician: the highest (clinician cues minus patient cues) / sqrt(words): question marks, "what brings you", "how are you", "any fever / pain / allergies", "I'd like to", "I'll start / order / send", "let's", "your blood pressure", "once / twice a day", "see you", "let me look", "the dose is", "I'm Dr.", Spanish "vamos a", "le voy a". Interpreter: at least 2 third-person relays ("she says", "he asks", "dice que", "pregunta"). Family: talks about the patient ("my mother", "mom", "I'm her daughter", "we found her"). Patient: the remaining voice with most words. Anything left is Other. With one voice, call it Clinician, unsure. "sure" when the clinician's lead is over 0.15. Each role shows the phrases that matched.

## 6. Step 4: checks (plain code, lib/flags.ts, settings in config/check-rules.json)

Every flag = {id, kind, at, until?, from?, to?, heard, message, suggestion?, move? {from, to, speaker}, language?, resolved?}.
- missing_speech: loudness every 100 ms in dBFS. Floor = 15th percentile; speech threshold = min(floor + 12 dB, halfway between the floor and the 95th percentile); bridge dips up to 0.3 s; each word covers its time plus 0.35 s on each side. Every uncovered speech run of 1 s or more is a flag. If uncovered speech is 15% or more of all speech, add a whole-recording flag; when the language was English, suggest re-running as "es" (English and Spanish).
- one_speaker: one voice for 20 s or more; with "es", suggest "es-419".
- speaker_switch: (a) with an Interpreter: a Patient, Family or Other turn right after a Clinician turn is probably the interpreter relaying; suggest moving it to the interpreter up to the longest pause (0.4 s or more) at a full stop, or the whole turn. (b) A turn that starts lowercase after a turn with no full stop, or a turn of 1 to 2 words between two turns of the same speaker: look for a better boundary near it (a full stop or a pause of 0.35 s, preferring earlier boundaries because Sully's switches lag) and suggest the move.
- medicine: words on the list (Spanish endings mapped: -ina to -in, -ol to -ole, -ida to -ide...) are medicines; two list words in a row are one (insulin glargine), with the dose after it. A word with a drug ending (pril, sartan, olol, statin, dipine, gliflozin, xaban, prazole, mab, cycline, cillin, ...) that is not on the list, or the words before a dose with no medicine, are candidates: ask RxNav and the local list (edit distance) for the closest names. If RxNorm spells it the same, it is a real medicine; otherwise flag it with up to 3 suggestions.
- number: a ones word followed by a teens word ("two twelve") suggests 212; a dose whose lowest confidence is under 0.85 is a flag.
- low_confidence: runs of words under 0.6 confidence that no other flag covers.

## 7. Step 5: review

- /transcripts/[id]: title, badges (language, length, voices, cost, "N to check" or "Reviewed by", Demo), TXT / VTT / JSON / Print, "Mark reviewed" (disabled until no flag is open).
- A sticky player with a timeline: each turn as a colored bar per speaker, flags as dark marks you can click, the playhead.
- Transcript: one line per turn with its time (click to play), the speaker chip, "Give line to..." menu, and each word clickable (plays from 0.15 s before it; the current word is highlighted while playing). Flagged words are highlighted; double-click opens an inline fix box (Enter saves, Escape cancels). A fixed word shows a dotted underline with "Sully heard: ..." as its title.
- "To check": each flag with its label, time (plays from 0.6 s before to 0.6 s after), message, and actions: Use "<suggestion>", Give to <role>, Transcribe as <language>, Fix, Keep as heard (or Checked). Settled flags move below with who settled them and how.
- Speakers: role select and name per speaker, with how it decided; "Wrong language? Transcribe again".
- Medicines heard: name, the English name if it differs, the dose, the time (click to play). Live text (collapsed), the changes log, the API calls panel.
- Actions (PATCH): fix {from, to, text} keeps `o`, puts the text on the first word, empties the rest, keeps trailing punctuation, settles overlapping flags; move {from, to, speaker} (may add a new speaker as Other); role {speaker, role, name}; keep {flagId}; reviewed (409 if a flag is open). Any change clears "reviewed".

## 8. Step 6: export and print

- TXT: header with title, language, length, reviewed by, then "[m:ss] Role: text" lines. VTT: a cue per turn, split at a full stop after 5 or more words or at 14 words, with <v Role>. JSON: speakers, and every word with start, end, speaker, confidence and heard_by_sully when fixed.
- /print/[id]: the practice, "Transcript: <title>", recorded date, length and language, speakers, the lines with times and roles, a "Not reviewed yet" banner until reviewed, the review line, and the API calls panel on a new page.
- A collapsible API calls panel everywhere: every request (label, method, endpoint, status, latency, request ID, headers with the key redacted, body truncated, response preview, audio seconds, cost, a copyable curl with $SULLY_ACCOUNT_ID and $SULLY_API_KEY). The token response is redacted.

## 9. Sample recordings and demo mode

Create test-data/recordings/<slug>/ with meta.json ({title, language, trap, effect?, expect {speakers, medicines, numbers, maxWer, otherLanguageTurns?}}), script.json (voices, and turns {speaker, text, lang?, start, end} with each line's time in the audio) and audio.mp3 (text-to-speech per line, silence trimmed, 0.6 s gaps; negative gaps overlap). Write these 8:
1. Primary care follow-up: BP 148 over 92, lisinopril 20 mg, A1c 6.8, a weight said as "two twelve" (down from "two eighteen"), amlodipine 5 mg.
2. An older patient and her daughter (three voices): donepezil 10 mg, zolpidem, a weight of 82.
3. An interpreter visit: clinician in English, patient in Spanish, interpreter in both; ibuprofen 400 mg, omeprazole 20 mg. Sent as English.
4. A visit in Spanish (es-419): metformina 850, glipizida 5 mg, glucosa 180, A1c 8.2.
5. A refill call on a phone line (highpass 300 Hz, lowpass 3400 Hz, 8 kHz mu-law): date of birth 1956, levothyroxine 75 micrograms, atorvastatin 40, 90 days, Tuesday at 8:30.
6. An emergency room with pink noise and a background conversation: pain 7 then 9, aspirin 325, nitroglycerin 0.4.
7. A medication review with ten hard names: empagliflozin, apixaban, levetiracetam, hydroxychloroquine, tamsulosin, metoprolol, gabapentin, sertraline, insulin glargine, montelukast, with doses.
8. Fast cross-talk at a child's visit with overlaps: temperature 102.4, weight 18 kg, amoxicillin, 24, 48, 72 hours.
Every sample also offers "Open the saved result ($0)": POST /api/transcripts {source: "saved", sample} builds the transcript from transcript.json and envelope.json without calling Sully, with a $0 entry in the API panel showing the request and the first words. transcript.<language>.json lets a saved result be re-run in another language for $0. Demo mode (SULLY_API_KEY empty): no Sully calls; recording, uploads and "Transcribe the sample" say they need a key. Show a "Demo mode" badge.

## 10. Design

Quiet, editorial clinical look. Colors only: ink #28262a (text), graphite #4a4a4c (secondary text), white #ffffff (cards), parchment #f3f1eb (second surface), fog #dddcdd (hairlines, badge fill), silver #cbcbcb (dividers), sky #97cde5 (one highlighted word in a page heading, flagged words, "to check" badges), sage #c8dfaa (primary buttons, the clinician's color). No red. Inter for UI with negative tracking; Source Serif 4 only for page headings 40px and up and the printed transcript. 8px grid. Cards: white, 16px radius, 1px fog border, no shadows. Pill buttons and badges. Footer: "Built on Sully Transcription and Streaming. Who is who and every check are plain code; medicine names are checked against RxNorm (RxNav). A transcript is a draft until a person listens to every flag and marks it reviewed. It is not medical advice." Labelled inputs and visible focus states.

## 11. Verify

- npm run build passes with no type errors; eslint is clean.
- scripts/unit.ts ($0, no keys): turns and times, roles (clinician and patient; a relaying voice is the interpreter), medicines (list names, Spanish endings, a misspelling gets a suggestion), number words to digits, "two twelve" suggests 212, an unsure word is flagged, a mid-sentence speaker change is flagged, the loudness check finds a loud stretch with no words and not one with words, a fix keeps what Sully heard and its punctuation, "reviewed" needs every flag settled and is cleared by a change, and the three exports.
- With keys: scripts/eval.ts sends each sample to Transcription and grades: word error rate against the script (both normalized, numbers as digits), the share of words on the right role (by time) before and after the app's speaker suggestions (85% to pass, every expected role found), every medicine and number heard right or flagged near where it was said, and for the interpreter visit: sent as English, at least 80% of the Spanish lines flagged as speech with no words with a re-run offered, then re-run as English and Spanish and graded on all lines. Write eval/RESULTS.md; --record-demo saves transcript.json, transcript.<language>.json and envelope.json. Iterate on the rules until all 8 pass.
- In the browser: open each saved result; play from a word; fix a flagged number with its suggestion; give relayed lines to the interpreter; try to mark reviewed with open flags; mark reviewed; download all three exports; print. With keys: upload a file, record 30 seconds and watch the live text, re-run the interpreter visit in Spanish.
- Security: logged out gets 401 from APIs and a redirect from pages; a second clinician gets 404 for the first clinician's transcript and its audio; the admin reads every transcript but gets 403 on any change; a transcript without consent is refused; an id like ../accounts gets 404; an upload over 50 MB is refused; the API key never appears in any response, page or log.

## 12. Finish

Write README.md (the six steps, setup, roles and default logins with a warning to change them, the checks and their settings, the eval and its latest results, cost per hour, demo mode, limitations). Then tell me how to start the app, the URL, the default logins, and the first three things to do: change the admin password, open the interpreter sample and follow its flags, then record a short role-play with made-up details.
````

---

## Part 2: after the build

### Run it

```bash
npm run dev
```

Open http://localhost:3000.

### Your first transcript

1. Log in as **dr.hale@example.com / change-me**.
2. Click **New transcript**. Pick **Sample**, choose the interpreter visit, tick the consent box and click **Transcribe the sample** (or **Open the saved result** without keys).
3. Read the flags: most of the speech has no words because it was sent as English. Click **Transcribe as English and Spanish**.
4. Click **Give to Interpreter** on each speaker flag, and listen to each dose flag. Fix or keep.
5. Click **Mark reviewed**, then download the VTT or JSON, or **Print**.
6. To try your own, pick **Record**, role-play a short visit with a colleague using made-up details, watch the live text, and click **Stop and transcribe**.

To manage clinicians, log in as **admin@example.com / change-me** and open **Clinicians**. Change both default passwords first.

### Before real patients

This app is a working starting point, not a finished clinical product. Before it touches real patient data:

| Area | What to do |
|---|---|
| **Agreements** | Sign a Business Associate Agreement (BAA) with Sully (self-serve in the Sully API dashboard) and with every other vendor that touches patient data: your host, database, storage and logging. |
| **Consent** | Get consent to record from everyone in the room, including family and interpreters. Check your state's two-party consent law. Keep the consent checkbox. |
| **Recordings** | The app keeps each recording in `data/audio` so the reviewer can listen. Decide how long you keep them, store them encrypted, and delete them on schedule (the transcript page has "Delete the recording"). |
| **Language** | Pick the right language before sending. Sully drops speech in a language it was not asked for, and the loudness check only tells you it happened. Use "English and Spanish" for interpreted visits. |
| **Clinical review** | Have a clinician review `config/medicines.txt` and `config/check-rules.json` for your specialty. The medicine check is a spelling aid, not a medication list. |
| **Human review** | Keep a person listening to every flag before a transcript is used. The checks point at likely problems; they cannot find a wrong word Sully was sure of. |
| **Secrets** | Set a long random `SESSION_SECRET` (`openssl rand -hex 32`) and strong admin passwords. Keep `.env.local` out of git; rotate the Sully key if it is ever exposed. |
| **Hosting and storage** | Deploy on a host that signs a BAA, HTTPS only. Replace the files in `./data` with a database and object storage with encryption at rest and backups. `lib/store.ts` is the only file to change. |
| **Logins and audit** | Add MFA or single sign-on, lockout after failed logins, and an audit log of who recorded, listened to, edited and exported each transcript. |
| **API calls panel** | It stores request details and response previews, which contain patient words. Turn it off or limit it to admins in production. |

Learn more about the [Sully API](https://sully.ai/api). Questions: [docs.sully.ai](https://docs.sully.ai/).
