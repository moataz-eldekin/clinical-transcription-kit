# Eval results

Run 2026-12-09 with `npm run eval`: **8/8 samples pass**. Sully Transcription cost for this run: $0.044.

Each sample is a synthetic recording (ElevenLabs voices) made by `scripts/make-samples.py` from the script in `test-data/recordings/<slug>/script.json`. The same team wrote the scripts and the answer keys, so this is a smoke test, not validation.

| Sample | Language | Length | Word error rate | Speakers (role per word) | Medicines | Numbers | Flags |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01-primary-care-follow-up | en | 83 s | ✅ 2.5% (max 8%) | ✅ 100% of words · Clinician, Patient | ✅ lisinopril ✓, amlodipine ✓ | ✅ 148 ✓, 92 ✓, 20 ✓, 6.8 ✓, 212 flagged → 212, 218 flagged → 218, 5 ✓ | 5 |
| 02-daughter-joins | en | 74 s | ✅ 1.2% (max 8%) | ✅ 95% as Sully labeled them, 100% after the app's 3 speaker suggestions · Clinician, Patient, Family | ✅ donepezil ✓, zolpidem ✓ | ✅ 10 ✓, 82 ✓ | 4 |
| 03-interpreter-visit | en → es | 55 s | ✅ 2.2% (max 12%) | ✅ 70% as Sully labeled them, 100% after the app's 4 speaker suggestions · Clinician, Patient, Interpreter | ✅ ibuprofen ✓, omeprazole ✓ | ✅ 400 ✓, 20 ✓ | 6 |
| 04-spanish-visit | es-419 | 43 s | ✅ 8.6% (max 12%) | ✅ 100% of words · Clinician, Patient | ✅ metformina ✓, glipizida ✓ | ✅ 180 ✓, 850 ✓, 8.2 ✓, 5 ✓ | 2 |
| 05-phone-refill-call | en | 45 s | ✅ 5.3% (max 12%) | ✅ 100% of words · Clinician, Patient | ✅ levothyroxine ✓, atorvastatin ✓ | ✅ 1956 ✓, 75 ✓, 40 ✓, 90 ✓, 8:30 ✓ | 1 |
| 06-noisy-emergency-room | en | 50 s | ✅ 1.9% (max 12%) | ✅ 100% of words · Clinician, Patient | ✅ aspirin ✓, nitroglycerin ✓ | ✅ 325 ✓, 0.4 ✓, 7 ✓, 9 ✓ | 1 |
| 07-medication-review | en | 70 s | ✅ 0.6% (max 8%) | ✅ 100% of words · Clinician, Patient | ✅ empagliflozin ✓, apixaban ✓, levetiracetam ✓, hydroxychloroquine ✓, tamsulosin ✓, metoprolol ✓, gabapentin ✓, sertraline ✓, glargine ✓, montelukast ✓ | ✅ 10 ✓, 5 ✓, 500 ✓, 200 ✓, 0.4 ✓, 50 ✓, 300 ✓, 100 ✓, 24 ✓, 2000 ✓ | 4 |
| 08-cross-talk | en | 47 s | ✅ 5.5% (max 10%) | ✅ 99% of words · Clinician, Patient | ✅ amoxicillin ✓ | ✅ 102.4 ✓, 18 ✓, 8 ✓, 10 ✓, 24 ✓, 48 ✓, 72 ✓ | 1 |

**03-interpreter-visit, other language:** ✅ as en: 6/7 es turns flagged, re-run as es offered; re-run as es: 0 missing-speech flags left

## What each column means

- **Word error rate**: words Sully got wrong, missed or added, divided by the words in the script. Both sides are normalized first (lower case, no punctuation, numbers as digits).
- **Speakers**: each word is matched by time to the script line it falls in, then the role the app gave its speaker is compared with the script. Graded after the reviewer clicks the app's speaker suggestions ("Give to ..."); the share before that, as Sully labeled the voices, is shown first. Passes at 85% and when every role in the script was found. A `?` means the app marked that role as a guess.
- **Medicines**: each medicine in the script must be in the app's "Medicines heard" list, or have a flag that suggests the right name (checked against RxNorm).
- **Numbers**: each number in the script must be in the transcript as said, or have a flag near where it was said (for example "two twelve" flagged with 212 suggested).
- **Flags**: how many things the app asks a person to check. Fewer is better as long as nothing is missed.
