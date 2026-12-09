# Kit 14 API probe notes (Dec 9 2026, our account)

Probe audio: the eight sample recordings in `app/test-data/recordings/`, made with ElevenLabs voices (`app/scripts/make-samples.py`), 43 to 84 seconds each.

## Transcription v2 (upload)

- `POST /v2/audio/transcriptions` (multipart: `audio`, `language`, `dictation=false`), poll `GET /v2/audio/transcriptions/{id}` every 2 seconds, then `DELETE` it. Each word comes back with `punctuated_word`, `start`, `end`, `confidence`, `speaker` and `speaker_confidence`. The first voice heard is speaker 0.
- From Python `urllib`, requests without a `User-Agent` header got HTTP 403. `curl/8.0` worked. Node `fetch` was fine.
- **Language matters more than anything else.** Sent as `en`, the Spanish turns of an interpreted visit were dropped with no error: 39% of the speech had no words, and the whole visit came back as one voice. The app catches this by comparing the loudness of the audio with the word times.
- Sent as `es`, the same visit kept both languages and came back with three voices. But Sully grouped the voices partly by language: the interpreter's Spanish lines went under the patient's speaker number, and only the interpreter's English lines got their own. The app flags a "patient" line that comes right after the clinician as the interpreter relaying, and suggests the split.
- A Spanish-only visit sent as `es` came back as one voice. Sent as `es-419` it came back as two, correctly. The app offers `es-419` as "Spanish" and `es` as "English and Spanish".
- The language list accepts more codes than the docs show; `multi` was rejected with a 400.
- Numbers often come back as words: "two twelve" (a weight of 212 pounds), "twenty milligrams". Times can come back as "08:30". The app suggests 212 for "two twelve" and normalizes both sides before grading.
- Speaker changes land a little late: the first word or two of a new speaker can stay with the previous one. The app's mid-sentence check prefers an earlier boundary for that reason.
- Phone audio (8 kHz) and a loud room with a second conversation underneath both came through at under 6% word error rate; the background voices did not become a third speaker.
- Same audio, same language: two runs on the same day gave the same words.
- Cost: $0.30 per audio hour. All eight samples, plus the interpreter visit a second time in Spanish, cost $0.044.

## Streaming

- `POST /v1/audio/transcriptions/stream/token` gives a short-lived token; the browser opens `wss://api.sully.ai/v1/audio/transcriptions/stream?account_id=...&api_token=...&sample_rate=16000&encoding=linear16&language=en` and sends 100 ms chunks of 16-bit PCM as base64 JSON. $0.39 per audio hour.
- The first final result arrived about 2.9 s after connecting. Streaming heard "one oh two point four" as "1 to 2.4", which Transcription of the whole recording got right as 102.4. That is why the app shows live text for watching and reviews the Transcription result.

## RxNav (RxNorm)

- `https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json?name=...` is free, needs no key, and handles Spanish forms: metformina to metformin, omeprazol to omeprazole, glipicida to glipizide.
