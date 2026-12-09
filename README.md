# Clinical Transcription Kit

An open-source clinical transcription tool built on the [Sully API](https://sully.ai/api). Record a visit in the browser or upload a recording, pick the language, and get a transcript with every word's time, speaker and confidence from [Sully Transcription](https://docs.sully.ai/transcription-v2.md), with live text from [Sully Streaming](https://docs.sully.ai/streaming-transcription.md) while you record. Plain code then works out who is who (clinician, patient, family, interpreter) and points the reviewer to what to listen to: speech with no words in the transcript, speaker changes in the wrong place, words that look like medicines but are not (checked against RxNorm), numbers that read two ways, and words Sully was unsure of. The reviewer clicks a word to hear it, fixes it or keeps it, and exports text, captions or JSON.

**Try it:** [live demo](https://sullybuild.vercel.app/clinical-transcription) (capped at 30 live Sully calls a day; after that the samples open their saved results), [video walkthrough](https://youtu.be/85jIkEDGnzM).

<p>
  <img src="docs/screenshots/review.png" alt="An interpreter visit transcribed as English and Spanish: the transcript with clinician, patient and interpreter, the timeline, and flags that say the interpreter's Spanish lines were put under the patient" width="820">
</p>

## What it does

1. **Record or upload.** Record in the browser (live text from Sully Streaming as you talk), upload a file, or pick one of eight samples. Pick the language that was spoken. A required tick confirms everyone agreed to the recording.
2. **Transcribe.** The whole recording goes to Sully Transcription. Every word comes back with its start and end time, a speaker number and a confidence score. The Sully job is deleted as soon as the words are back.
3. **Who is who.** Plain code groups the words into turns and names each voice from what it says: the clinician asks the questions and gives the plan, an interpreter relays ("she says", "el doctor pregunta"), family talks about the patient, the patient answers in the first person. Each role shows the phrases that decided it, and the reviewer can change any role or add a name.
4. **Checks.** Plain code, no model, settings in [`config/check-rules.json`](app/config/check-rules.json):
   - **Speech with no words:** the loudness of the audio, measured every 100 ms in the browser, is compared with the word times. Speech with no words usually means another language, and the flag offers to transcribe it again in the right one
   - **One voice only:** Sully returned a single speaker for a long recording
   - **Speaker change:** the speaker changes in the middle of a sentence (the app suggests where the pause says it really changed), or, with an interpreter, a "patient" line right after the clinician is really the interpreter relaying
   - **Medicine:** a word that looks like a medicine but is not on the list, with the closest names from RxNorm. Spanish forms count (metformina is metformin)
   - **Number or dose:** "two twelve" can be 212 or 2 and 12, and a dose Sully was less than 85% sure of
   - **Unsure word:** any other word under 60% confidence
5. **Review next to the audio.** Click any word to hear it, from a sticky player with a timeline of speakers and flags. Fix the words, keep them as heard, or give them to the right speaker. What Sully heard is kept next to every fix, and every change is logged. "Mark reviewed" works only when every flag is settled.
6. **Export.** Plain text, WebVTT captions with the speaker on each cue, or JSON with every word's time, speaker, confidence and what Sully heard before a fix. A print view (or Save as PDF) with the API calls panel.

<p>
  <img src="docs/screenshots/missing-speech.png" alt="The same visit sent as English: one voice, 39 percent of the speech with no words, and a button to transcribe it again as English and Spanish" width="820">
</p>

**Built to be trusted.** The transcript is Sully's words, never rewritten by a model. Every check is plain code that says why it fired and points at a time you can play. A fix keeps the original, so the export can show both.

**Built for developers.** Every Sully request (the Streaming token, the stream, the Transcription create, poll and delete) is logged with latency, status, request ID, audio seconds, cost and a copyable curl. Demo mode runs without keys. The role detection, the checks and the exports are pure functions with unit tests.

<p>
  <img src="docs/screenshots/flags.png" alt="The flags for a primary care visit: an unsure word, two doses to check, and two glucose readings said as two twelve and two eighteen with 212 and 218 suggested" width="400">
</p>

## Two ways to use it

**1. Run this app**

```bash
git clone https://github.com/moataz-eldekin/clinical-transcription-kit
cd clinical-transcription-kit/app
cp .env.example .env.local   # add your Sully keys, or leave empty for demo mode
npm install
npm run dev
```

Open http://localhost:3000, log in as `dr.hale@example.com` / `change-me`, click **New transcript**, pick a sample, tick the consent box and click **Transcribe the sample**. Without keys, **Open the saved result** opens a recorded run of each sample. Change the default passwords first.

**2. Build it yourself with one prompt**

[`BUILD_PROMPT.md`](BUILD_PROMPT.md) is a single prompt for an AI coding agent (Claude Code, Cursor, Codex) that rebuilds this app from an empty folder, including the sample recordings and the eval it must pass.

## How one recording is handled

| Step | What runs | Where |
|---|---|---|
| Live text (recording only) | **Sully Streaming**: a short-lived token from your server, then the browser streams 16 kHz audio over a WebSocket | [`app/components/transcript/NewTranscript.tsx`](app/components/transcript/NewTranscript.tsx) |
| Transcribe | **Sully Transcription** (`POST /v2/audio/transcriptions`), polled every 2 seconds, then deleted | [`app/lib/sully.ts`](app/lib/sully.ts) |
| Who is who | Plain code: turns from the speaker numbers, roles from what each voice says | [`app/lib/roles.ts`](app/lib/roles.ts) |
| Missing speech | Plain code: loudness every 100 ms against the word times | [`app/lib/envelope.ts`](app/lib/envelope.ts) |
| Medicines | Plain code and RxNav `spellingsuggestions` (free, no key) | [`app/lib/medicines.ts`](app/lib/medicines.ts), [`app/lib/rxnav.ts`](app/lib/rxnav.ts) |
| Flags | Plain code: speaker changes, numbers, doses, unsure words | [`app/lib/flags.ts`](app/lib/flags.ts) |
| Review | Fix, keep, move, mark reviewed, with an edit log | [`app/lib/edits.ts`](app/lib/edits.ts) |
| Export | Text, WebVTT, JSON | [`app/lib/export.ts`](app/lib/export.ts) |

The medicine list (247 generic names) is in [`app/config/medicines.txt`](app/config/medicines.txt), and the thresholds, medicine endings and Spanish endings are in [`app/config/check-rules.json`](app/config/check-rules.json).

## Tested on eight synthetic recordings

[`app/test-data/recordings/`](app/test-data/recordings/) has eight visits written for this kit and recorded with ElevenLabs voices, 43 seconds to 1 minute 24 seconds long. Each has the script with every line's time in the audio, and an answer key: the roles, the medicines and numbers that must come through or be flagged, and the highest word error rate that passes.

| Recording | The trap |
|---|---|
| Primary care follow-up | The baseline: blood pressure, A1c, glucose said as "two twelve", two doses |
| Older patient and her daughter | Three voices; the daughter answers for her mother |
| Interpreter visit, English and Spanish | Sent as English, the Spanish is dropped; sent as English and Spanish, the interpreter's Spanish lands under the patient |
| A visit in Spanish | Spanish medicine names and doses (metformina, glipizida 5 mg) |
| Refill call on a phone line | 8 kHz phone audio, doses in micrograms, a date of birth, an appointment time |
| Emergency room with background noise | A second conversation underneath; it must not become a third speaker |
| Medication review | Ten hard names in a row: empagliflozin, levetiracetam, hydroxychloroquine and more |
| Fast cross-talk at a child's visit | A parent talking over the clinician, a temperature of 102.4 |

[`app/scripts/eval.ts`](app/scripts/eval.ts) sends each recording to Sully Transcription, runs the checks and grades the result. Latest run (9 Dec 2026):

| What was checked | Result |
|---|---|
| Recordings that pass every check | **8 of 8** |
| Word error rate | 0.6% to 8.6% (the Spanish visit is the highest) |
| Words given to the right role | 95% to 100% on the seven recordings without an interpreter (100% on the three-voice visit after the app's 3 speaker suggestions) |
| Interpreter visit | Sent as English: 6 of 7 Spanish lines flagged as speech with no words and a re-run offered. Re-run as English and Spanish: 70% of words on the right role as Sully labeled them, 100% after the 4 suggested moves |
| Medicines heard right or flagged | 23 of 23 |
| Numbers heard right or flagged | 41 of 41 (212 and 218 flagged with the right suggestion) |
| Cost | $0.044 for all eight plus the Spanish re-run |

Full output: [`app/eval/RESULTS.md`](app/eval/RESULTS.md). The same team wrote the scripts and their answer keys, and the voices are text to speech, so this is a smoke test, not validation. Real rooms, accents and overlapping speech will do worse.

What testing found and fixed along the way:

- **The wrong language is silent.** Sent as English, Sully dropped every Spanish line without an error. The loudness check now finds speech with no words and offers the right language.
- **Sully can group voices by language.** In the interpreted visit, the interpreter's Spanish went under the patient's speaker number. The app now flags a "patient" line right after the clinician and suggests giving it to the interpreter, up to the longest pause at a full stop.
- **"es" and "es-419" are not the same.** A Spanish-only visit came back as one voice with `es` and two with `es-419`. The app offers `es-419` as Spanish, and the one-voice flag suggests it.
- **Speaker changes run late.** The first word of a new speaker sometimes stayed with the previous one, so the mid-sentence check prefers the earlier boundary.
- **Numbers as words.** "Two twelve" for a glucose of 212 and "08:30" for 8:30 both needed handling; the first is a flag with a suggestion, the second only a grading detail.
- **Audio formats:** AAC (.m4a, .mp4) failed with Sully Transcription in an earlier kit's tests, so uploads of AAC are refused with a message to convert first. Recording in the browser keeps 16 kHz WAV.

More in [`PROBE_NOTES.md`](PROBE_NOTES.md).

## Cost

**$0.30 per audio hour** for Transcription, so a 20-minute visit costs about $0.10. Live text while recording adds **$0.39 per audio hour** for Streaming (about $0.13 for 20 minutes). A re-run in another language costs Transcription once more. RxNav is free. Each request's cost is shown in the app's API calls panel.

## Repo layout

| Path | What it is |
|---|---|
| [`app/`](app/) | The Next.js app (transcripts list, new transcript, review, print, API routes) |
| [`app/config/`](app/config/) | Check settings, medicine names, the practice header |
| [`app/lib/`](app/lib/) | Roles, the loudness check, medicines and RxNav, flags, edits, exports, the Sully client and the store |
| [`app/test-data/recordings/`](app/test-data/recordings/) | Eight synthetic recordings: scripts, audio, answer keys and saved runs for demo mode |
| [`app/scripts/`](app/scripts/) | The live eval, the unit tests and the sample generator |
| [`BUILD_PROMPT.md`](BUILD_PROMPT.md) | One prompt to rebuild it, plus the checklist before real patient data |

## Before real patient data

This is a working starting point, not a finished clinical product. Sign a BAA with Sully (self-serve in the [dashboard](https://dashboard.api.sully.ai)) and with every other vendor that touches patient data. Get consent to record from everyone in the room and check your state's consent law. Decide how long recordings are kept (the app keeps them for playback until you delete them), use a real database and storage with encryption, and keep a person listening to every flag before a transcript is used. The full checklist is in [Part 2 of BUILD_PROMPT.md](BUILD_PROMPT.md#before-real-patients).

A transcript is a draft until a person reviews every flag against the recording. It is not medical advice.

## Related

- [Dictation Kit](https://github.com/moataz-eldekin/dictation-kit): live clinical dictation with spoken commands, checked against what was said
- [Therapy Notes Kit](https://github.com/moataz-eldekin/therapy-notes-kit): a session recording turned into a SOAP, DAP or BIRP note with a plain-code risk screen
- [Medical Record Summary Kit](https://github.com/moataz-eldekin/medical-record-summary-kit): a stack of records turned into a summary where every sentence cites its page
- More kits: [sully.ai/build](https://www.sully.ai/build)

## License

MIT. See [LICENSE](LICENSE). The sample recordings are synthetic and written for this kit; any resemblance to real people is coincidental.
