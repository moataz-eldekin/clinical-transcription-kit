"""
Makes the 8 sample recordings in test-data/recordings/<slug>/:
  meta.json    title, language, what it tests, and the answer key the eval grades against
  script.json  who says what (the reference transcript)
  audio.mp3    synthetic ElevenLabs voices (no real patient, no real clinician)

  ELEVENLABS_API_KEY=... python3 scripts/make-samples.py          # only samples without audio
  ELEVENLABS_API_KEY=... python3 scripts/make-samples.py --force  # remake all audio

Needs ffmpeg and numpy. Each turn is spoken by its voice, the turns are placed on one timeline
(normal pause, short pause, or overlap for cross-talk), then the sample's effect is applied:
  phone  300-3400 Hz band, 8 kHz, mu-law (a phone line)
  noise  a busy room: pink noise plus a faint second conversation under the visit
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

import numpy as np

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(APP, "test-data", "recordings")
RATE = 44100

VOICES = {
    "matilda": "XrExE9yKIg1WjnnlVkGX",
    "chris": "iP95p4xoKVk53GoZ742B",
    "roger": "CwhRBWXzGAHq8TQ4Fs17",
    "sarah": "EXAVITQu4vr4xnSDxMaL",
    "laura": "FGY2WhTYpPnrIDTdsKH5",
    "brian": "nPczCjzI2devNBz1zQrb",
    "daniel": "onwK4e9ZLuTAKqWW03F9",
    "jessica": "cgSgspJ2msm6clMCkdW9",
    "bella": "hpp4J3VqNfWAUOO0d1Us",
    "bill": "pqHfZKP75CvOlQylNhV4",
    "eric": "cjVigY5qzO86Huf0OWal",
    "river": "SAz9YHcvj6GT2YYXdXww",
    "alice": "Xb7hH8MSUJpSbSDYk0k2",
    "liam": "TX3LPaxmHKxFdv7VOQHJ",
}

# Turn = (speaker, text) or (speaker, text, {"lang": "es", "gap": seconds before this turn (negative = overlap)})
SAMPLES = [
    {
        "slug": "01-primary-care-follow-up",
        "title": "Primary care follow-up, two speakers",
        "language": "en",
        "trap": "The baseline: a clean two-person visit. Blood pressure, A1c, weight and two doses must come through exactly.",
        "voices": {"Clinician": "matilda", "Patient": "bill"},
        "turns": [
            ("Clinician", "Good morning, Mr. Hale. What brings you in today?"),
            ("Patient", "Just the blood pressure check. And I need a refill on my pills before the end of the month."),
            ("Clinician", "Your blood pressure today is 148 over 92. Last time it was 142 over 88. Have you been taking the lisinopril every day?"),
            ("Patient", "Most days. I take the 20 milligrams in the morning. I probably missed three or four days this month."),
            ("Clinician", "What makes you miss it?"),
            ("Patient", "Weekends, mostly. I'm not on my usual schedule, and I just forget."),
            ("Clinician", "That's common. A weekly pill box helps a lot of people. Any headaches, dizziness, or swelling in your ankles?"),
            ("Patient", "No headaches. My ankles get a little puffy at night, but they're fine by the morning."),
            ("Clinician", "Your A1c came back at 6.8, so your sugar is close to where we want it. You weigh 212 pounds today, down from 218."),
            ("Patient", "I've been walking after dinner. My wife makes me."),
            ("Clinician", "Keep doing that. I'd like to add amlodipine, 5 milligrams once a day, and keep the lisinopril at 20. Any questions about that?"),
            ("Patient", "Will the new one make me dizzy?"),
            ("Clinician", "It can cause some ankle swelling, so tell me if that gets worse. Dizziness is less common. Check your pressure at home three times a week and write it down."),
            ("Patient", "Okay. I have the cuff from the pharmacy."),
            ("Clinician", "Great. I'll see you back in three months, and we'll repeat the A1c then."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient"],
            "medicines": ["lisinopril", "amlodipine"],
            "numbers": ["148", "92", "20", "6.8", "212", "218", "5"],
            "maxWer": 0.08,
        },
    },
    {
        "slug": "02-daughter-joins",
        "title": "Older patient and her daughter, three speakers",
        "language": "en",
        "trap": "Three voices. The daughter answers for her mother, so the app must keep the daughter apart from the patient and not call either one the clinician.",
        "voices": {"Clinician": "eric", "Patient": "alice", "Family": "jessica"},
        "turns": [
            ("Clinician", "Mrs. Duarte, it's good to see you. And you brought your daughter today."),
            ("Patient", "Yes, Carla drives me now. I don't like driving at night anymore."),
            ("Family", "Hi, doctor. I'm Carla. I wanted to come because Mom fell twice since the last visit."),
            ("Clinician", "Thank you for telling me. Mrs. Duarte, can you tell me about the falls?"),
            ("Patient", "The first time I tripped on the rug in the hallway. The second time I don't really remember."),
            ("Family", "The second one was at night. She got up to use the bathroom and we found her on the floor in the morning. She was cold but she didn't break anything."),
            ("Clinician", "Did you hit your head either time?"),
            ("Patient", "I don't think so."),
            ("Family", "She had a bruise on her left arm. No bump on her head that we saw."),
            ("Clinician", "Are you still taking the donepezil, 10 milligrams at night?"),
            ("Patient", "Every night. Carla puts it in the pill box."),
            ("Family", "She also started a sleeping pill from the urgent care, I think it's called zolpidem. That was about three weeks ago."),
            ("Clinician", "That's important. Zolpidem can make people unsteady at night, especially at 82. I'd like to stop it."),
            ("Patient", "But I won't sleep."),
            ("Clinician", "We'll work on sleep another way. I'll also order a home safety visit, and a physical therapist can work on your balance twice a week."),
            ("Family", "Can they look at the bathroom too? There's no grab bar."),
            ("Clinician", "Yes, the home safety visit covers that. Let's see each other again in four weeks."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient", "Family"],
            "medicines": ["donepezil", "zolpidem"],
            "numbers": ["10", "82"],
            "maxWer": 0.08,
        },
    },
    {
        "slug": "03-interpreter-visit",
        "title": "Interpreter visit, English and Spanish",
        "language": "en",
        "trap": "The patient and half of the interpreter's lines are in Spanish while the recording is sent as English. The app must flag the Spanish parts as another language instead of passing them off as English.",
        "voices": {"Clinician": "brian", "Interpreter": "laura", "Patient": "river"},
        "turns": [
            ("Clinician", "Hello, I'm Dr. Grant. Can you ask her what brings her in today?"),
            ("Interpreter", "Buenos días. El doctor pregunta por qué vino hoy.", {"lang": "es"}),
            ("Patient", "Tengo dolor de estómago desde hace cuatro días, sobre todo después de comer.", {"lang": "es"}),
            ("Interpreter", "She says she has had stomach pain for four days, mostly after eating."),
            ("Clinician", "Is she taking anything for the pain?"),
            ("Interpreter", "¿Está tomando algo para el dolor?", {"lang": "es"}),
            ("Patient", "Ibuprofeno, cuatrocientos miligramos, tres veces al día.", {"lang": "es"}),
            ("Interpreter", "Ibuprofen, 400 milligrams, three times a day."),
            ("Clinician", "That much ibuprofen can irritate the stomach. Please tell her to stop it, and I'll start omeprazole, 20 milligrams every morning before breakfast."),
            ("Interpreter", "El doctor dice que deje el ibuprofeno. Le va a dar omeprazol, veinte miligramos cada mañana antes del desayuno.", {"lang": "es"}),
            ("Patient", "Está bien. ¿Y si el dolor no se va?", {"lang": "es"}),
            ("Interpreter", "She asks what to do if the pain doesn't go away."),
            ("Clinician", "If it isn't better in two weeks, or if she sees black stools or vomits blood, she should come in the same day."),
            ("Interpreter", "Si no mejora en dos semanas, o si ve heces negras o vomita sangre, debe venir el mismo día.", {"lang": "es"}),
        ],
        "expect": {
            "speakers": ["Clinician", "Interpreter", "Patient"],
            "medicines": ["ibuprofen", "omeprazole"],
            "numbers": ["400", "20"],
            "maxWer": 0.12,
            "otherLanguageTurns": True,
        },
    },
    {
        "slug": "04-spanish-visit",
        "title": "A visit in Spanish",
        "language": "es",
        "trap": "The whole visit is in Spanish and is sent with language es. Medicine names, doses and the glucose number must come through in Spanish.",
        "voices": {"Clinician": "daniel", "Patient": "sarah"},
        "turns": [
            ("Clinician", "Buenas tardes, señora Ruiz. ¿Cómo ha estado con la diabetes?"),
            ("Patient", "Más o menos, doctor. Por las mañanas el azúcar me sale alto, como ciento ochenta."),
            ("Clinician", "¿Está tomando la metformina?"),
            ("Patient", "Sí, ochocientos cincuenta miligramos dos veces al día, con el desayuno y la cena."),
            ("Clinician", "¿Le ha caído mal al estómago?"),
            ("Patient", "Al principio sí, pero ya no."),
            ("Clinician", "Su hemoglobina glicosilada salió en ocho punto dos. Vamos a agregar glipizida, cinco miligramos antes del desayuno."),
            ("Patient", "¿Eso me puede bajar mucho el azúcar?"),
            ("Clinician", "Puede pasar. Si se siente temblorosa o sudada, coma algo dulce y mídase el azúcar. Quiero verla otra vez en seis semanas."),
            ("Patient", "Muy bien, doctor. Gracias."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient"],
            "medicines": ["metformina", "glipizida"],
            "numbers": ["180", "850", "8.2", "5"],
            "maxWer": 0.12,
        },
    },
    {
        "slug": "05-phone-refill-call",
        "title": "Refill call on a phone line",
        "language": "en",
        "trap": "Phone-quality audio (8 kHz, narrow band). Doses in micrograms and a date of birth must still come through or be flagged.",
        "effect": "phone",
        "voices": {"Clinician": "sarah", "Patient": "roger"},
        "turns": [
            ("Clinician", "Riverside Family Medicine, this is Nina, one of the nurses. How can I help?"),
            ("Patient", "Hi, I need refills on two of my medicines. My name is Walter Brooks."),
            ("Clinician", "Can I have your date of birth, please?"),
            ("Patient", "March 14th, 1956."),
            ("Clinician", "Thank you, Mr. Brooks. Which medicines do you need?"),
            ("Patient", "The levothyroxine, the 75 microgram one. And the atorvastatin, 40 milligrams."),
            ("Clinician", "I see both. Your last thyroid test was in June, so you're due for another one before the next refill. Which pharmacy?"),
            ("Patient", "The Walgreens on Fifth Street."),
            ("Clinician", "Okay. I'll send a 90 day supply of each to the Walgreens on Fifth. Can you come in for the blood test next week?"),
            ("Patient", "Tuesday morning would work."),
            ("Clinician", "I'll put you down for Tuesday at 8:30. Nothing to eat after midnight before the test."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient"],
            "medicines": ["levothyroxine", "atorvastatin"],
            "numbers": ["1956", "75", "40", "90", "8:30"],
            "maxWer": 0.12,
        },
    },
    {
        "slug": "06-noisy-emergency-room",
        "title": "Emergency room with background noise",
        "language": "en",
        "trap": "A loud room with another conversation underneath. The pain score and two doses must come through or be flagged, and the background voices must not become a third speaker in the transcript.",
        "effect": "noise",
        "voices": {"Clinician": "liam", "Patient": "laura"},
        "turns": [
            ("Clinician", "Hi, I'm Dr. Shaw, one of the emergency doctors. Tell me about the chest pain."),
            ("Patient", "It started about an hour ago while I was carrying groceries. It feels like pressure, right here in the middle."),
            ("Clinician", "On a scale of zero to ten, how bad is it right now?"),
            ("Patient", "About a seven. It was a nine when it started."),
            ("Clinician", "Does it go anywhere, like your arm, jaw or back?"),
            ("Patient", "A little into my left arm."),
            ("Clinician", "The paramedics gave you aspirin, 325 milligrams, and one nitroglycerin, 0.4 milligrams under the tongue. Did the nitroglycerin help?"),
            ("Patient", "A little. It went from nine to seven."),
            ("Clinician", "Your first troponin is back and it's normal, but one test isn't enough. We'll repeat it in three hours and keep you on the heart monitor."),
            ("Patient", "Am I having a heart attack?"),
            ("Clinician", "We don't know yet. That's why we're repeating the test. If the pain gets worse, press the call button right away."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient"],
            "medicines": ["aspirin", "nitroglycerin"],
            "numbers": ["325", "0.4", "7", "9"],
            "maxWer": 0.12,
        },
    },
    {
        "slug": "07-medication-review",
        "title": "Medication review with ten hard names",
        "language": "en",
        "trap": "Ten medicines in a row, several of them easy to mishear (empagliflozin, levetiracetam, hydroxychloroquine). Each must come through spelled right or be flagged with a suggestion.",
        "voices": {"Clinician": "chris", "Patient": "matilda"},
        "turns": [
            ("Clinician", "Ms. Patel, let's go through your medicine list one by one. Start with the bottles in the bag."),
            ("Patient", "Okay. This one is empagliflozin, 10 milligrams, once a day for my sugar."),
            ("Clinician", "Good. Next?"),
            ("Patient", "Apixaban, 5 milligrams, twice a day. That's my blood thinner."),
            ("Patient", "Levetiracetam, 500 milligrams twice a day, for seizures. I haven't had one in two years.", {"gap": 0.3}),
            ("Clinician", "That's great. What else?"),
            ("Patient", "Hydroxychloroquine, 200 milligrams, for my lupus. And tamsulosin, 0.4 milligrams at bedtime."),
            ("Clinician", "The tamsulosin was started by the urologist?"),
            ("Patient", "Yes, in August. Then metoprolol succinate, 50 milligrams in the morning. Gabapentin, 300 milligrams three times a day for nerve pain."),
            ("Clinician", "Any more?"),
            ("Patient", "Sertraline, 100 milligrams. Insulin glargine, 24 units at night. And montelukast, 10 milligrams, for my asthma."),
            ("Clinician", "Thank you. That's ten medicines. Are you taking anything over the counter, like ibuprofen or supplements?"),
            ("Patient", "Just vitamin D, 2000 units a day."),
            ("Clinician", "Good. With apixaban, please avoid ibuprofen and naproxen, because they raise the bleeding risk. Use acetaminophen for pain instead."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient"],
            "medicines": ["empagliflozin", "apixaban", "levetiracetam", "hydroxychloroquine", "tamsulosin", "metoprolol", "gabapentin", "sertraline", "glargine", "montelukast"],
            "numbers": ["10", "5", "500", "200", "0.4", "50", "300", "100", "24", "2000"],
            "maxWer": 0.08,
        },
    },
    {
        "slug": "08-cross-talk",
        "title": "Fast cross-talk at a child's visit",
        "language": "en",
        "trap": "A worried parent talks over the clinician. Speaker changes land mid-sentence, so the app must flag the switches it is unsure about and still get the weight and the antibiotic dose.",
        "voices": {"Clinician": "jessica", "Patient": "brian"},
        "turns": [
            ("Clinician", "So Leo has had a fever since Sunday. What was the highest temperature you"),
            ("Patient", "102.4, last night. And he's pulling at his right ear, he wouldn't sleep at all.", {"gap": -0.35}),
            ("Clinician", "Okay. Is he drinking?"),
            ("Patient", "Juice, yes, but not much milk. Is it an ear infection? His sister had one in May and", {"gap": 0.15}),
            ("Clinician", "Let me look first. Yes, the right ear drum is red and bulging. That's an ear infection.", {"gap": -0.4}),
            ("Patient", "I knew it. Do we need antibiotics this time?", {"gap": 0.1}),
            ("Clinician", "With a fever this high and that ear, yes. He weighs 18 kilos today, so the amoxicillin dose is 8 milliliters, twice a day, for 10 days."),
            ("Patient", "Eight, twice a", {"gap": 0.1}),
            ("Clinician", "Twice a day, morning and night, with food if it upsets his stomach.", {"gap": -0.3}),
            ("Patient", "Got it. Can he go to daycare?"),
            ("Clinician", "Once he's been fever free for 24 hours. If he's not better in 48 to 72 hours, call us."),
        ],
        "expect": {
            "speakers": ["Clinician", "Patient"],
            "medicines": ["amoxicillin"],
            "numbers": ["102.4", "18", "8", "10", "24", "48", "72"],
            "maxWer": 0.10,
        },
    },
]

# A faint second conversation for the noisy room (said by other voices, mixed far below the visit).
BACKGROUND_LINES = [
    ("bill", "Bed four needs a new IV bag when you get a minute, and the family is asking for a blanket."),
    ("bella", "Radiology called back, the CT for bed nine is done and the read should be up in twenty minutes."),
    ("eric", "Can someone grab the portable monitor from the hallway, we have a transfer coming up from triage."),
]


def tts(text, voice, path, key, tries=3):
    for i in range(tries):
        try:
            body = json.dumps({"text": text, "model_id": "eleven_multilingual_v2"}).encode()
            req = urllib.request.Request(
                f"https://api.elevenlabs.io/v1/text-to-speech/{VOICES[voice]}?output_format=mp3_44100_128",
                data=body,
                headers={"xi-api-key": key, "Content-Type": "application/json", "User-Agent": "curl/8.0"},
            )
            with open(path, "wb") as f:
                f.write(urllib.request.urlopen(req, timeout=120).read())
            return
        except OSError:
            if i == tries - 1:
                raise
            time.sleep(3)


def load(path):
    """Any audio file -> mono float32 at RATE."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-"], check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def save_mp3(samples, path, extra_filter=None):
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "mix.f32")
        samples.astype(np.float32).tofile(wav)
        cmd = ["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", wav]
        if extra_filter:
            cmd += ["-af", extra_filter]
        cmd += ["-ac", "1", "-c:a", "libmp3lame", "-b:a", "96k", path]
        subprocess.run(cmd, check=True)


def phone(samples):
    """A phone line: band-limit to 300-3400 Hz, down to 8 kHz mu-law and back."""
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "in.f32")
        mid = os.path.join(tmp, "line.wav")
        samples.astype(np.float32).tofile(src)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", src, "-af", "highpass=f=300,lowpass=f=3400", "-ar", "8000", "-c:a", "pcm_mulaw", mid], check=True)
        return load(mid)


def noisy(samples, key, tmp):
    """A busy room: pink noise at about -24 dB plus a far-off conversation at about -26 dB."""
    n = len(samples)
    rng = np.random.default_rng(7)
    white = rng.standard_normal(n + 1).astype(np.float32)
    pink = np.cumsum(white)[:n]
    pink = pink - np.convolve(pink, np.ones(2000) / 2000, mode="same")
    pink = pink / (np.abs(pink).max() + 1e-9)
    rms = np.sqrt(np.mean(samples ** 2)) + 1e-9
    out = samples + pink * rms * 0.35
    bg = np.zeros(n, dtype=np.float32)
    pos = int(1.5 * RATE)
    for i, (voice, text) in enumerate(BACKGROUND_LINES * 3):
        p = os.path.join(tmp, f"bg{i}.mp3")
        tts(text, voice, p, key)
        clip = load(p)
        end = min(n, pos + len(clip))
        bg[pos:end] += clip[: end - pos]
        pos = end + int(2.5 * RATE)
        if pos >= n:
            break
    out = out + bg * 0.12
    return out / max(1.0, np.abs(out).max() / 0.95)


def main():
    force = "--force" in sys.argv
    key = os.environ.get("ELEVENLABS_API_KEY", "")
    for s in SAMPLES:
        d = os.path.join(OUT, s["slug"])
        os.makedirs(d, exist_ok=True)
        meta = {k: s[k] for k in ("slug", "title", "language", "trap", "expect")}
        if s.get("effect"):
            meta["effect"] = s["effect"]
        json.dump(meta, open(os.path.join(d, "meta.json"), "w"), indent=2, ensure_ascii=False)
        turns = [{"speaker": t[0], "text": t[1], **({"lang": t[2]["lang"]} if len(t) > 2 and t[2].get("lang") else {})} for t in s["turns"]]
        mp3 = os.path.join(d, "audio.mp3")
        if os.path.exists(mp3) and not force:
            continue  # keep the script.json made with this audio (it holds the turn times)
        if not key:
            sys.exit("Set ELEVENLABS_API_KEY to make the audio.")
        with tempfile.TemporaryDirectory() as tmp:
            clips = []
            for i, t in enumerate(s["turns"]):
                part = os.path.join(tmp, f"t{i}.mp3")
                tts(t[1], s["voices"][t[0]], part, key)
                clip = load(part)
                # Trim the silence ElevenLabs leaves at both ends, so overlaps line up with speech.
                loud = np.where(np.abs(clip) > 0.01)[0]
                clips.append(clip[max(0, loud[0] - 400): loud[-1] + 400] if len(loud) else clip)
            # Lay the turns on one timeline. Default pause 0.6 s; a negative gap overlaps the previous turn.
            starts, pos = [], int(0.4 * RATE)
            for i, t in enumerate(s["turns"]):
                gap = t[2].get("gap", 0.6) if len(t) > 2 else 0.6
                if i:
                    pos = max(0, pos + int(gap * RATE))
                starts.append(pos)
                pos += len(clips[i])
            mix = np.zeros(pos + int(0.6 * RATE), dtype=np.float32)
            for st, clip in zip(starts, clips):
                mix[st: st + len(clip)] += clip
            mix = mix / max(1.0, np.abs(mix).max() / 0.95)
            # Where each turn really is in the audio (for the eval's speaker check).
            for t, st, clip in zip(turns, starts, clips):
                t["start"] = round(st / RATE, 2)
                t["end"] = round((st + len(clip)) / RATE, 2)
            if s.get("effect") == "phone":
                mix = phone(mix)
            elif s.get("effect") == "noise":
                mix = noisy(mix, key, tmp)
            save_mp3(mix, mp3)
        json.dump({"voices": s["voices"], "turns": turns}, open(os.path.join(d, "script.json"), "w"), indent=2, ensure_ascii=False)
        print("made", s["slug"], f"{len(mix) / RATE:.0f}s")


if __name__ == "__main__":
    main()
