#!/usr/bin/env python3
"""Local server for the hearing test. Keeps the API key out of the browser."""
import learner
import studio
import tunes
import base64, json, random, re, shutil, subprocess, threading, urllib.request, urllib.error
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).parent
MODELS = ["openai/gpt-6.3-astra", "google/gemini-4-neon", "google/gemini-3.8-flash"]
HTML = "text/html; charset=utf-8"
FILES = {"/": ("studio.html", HTML), "/lessons.html": ("index.html", HTML), "/index.html": ("index.html", HTML), "/test.html": ("test.html", HTML),
         "/lesson1.html": ("lesson1.html", HTML), "/lesson2.html": ("lesson2.html", HTML),
         "/lesson3.html": ("lesson3.html", HTML), "/drills.js": ("drills.js", "text/javascript"),
         "/hold.js": ("hold.js", "text/javascript"),
         "/pitch.js": ("pitch.js", "text/javascript"), "/common.js": ("common.js", "text/javascript"),
         "/lesson.js": ("lesson.js", "text/javascript"), "/find.js": ("find.js", "text/javascript"),
         "/lesson.json": ("lesson.json", "application/json")}
TEACHER = MODELS[0]
PORT = 8765

def setting(name):
    path = ROOT / ".env"
    for line in path.read_text().splitlines() if path.exists() else []:
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip()
    return ""

def key():
    return setting("OPENROUTER_API_KEY")

def chat(model, text, clips=()):
    content = [{"type": "text", "text": text}]
    for label, audio in clips:
        if label:
            content.append({"type": "text", "text": label})
        content.append({"type": "input_audio", "input_audio": {"data": audio, "format": "wav"}})
    body = {"model": model, "usage": {"include": True}, "messages": [{"role": "user", "content": content}]}
    req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", json.dumps(body).encode(),
                                 {"Authorization": "Bearer " + key(), "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            j = json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Error {e.code}: {e.read().decode(errors='replace')[:300]}")
    return j["choices"][0]["message"]["content"], j.get("usage") or {}

def ask(model, audio, note, measurements):
    prompt = (f"You are a singing teacher. The student is a beginner trying to hold {note} on 'ah'. "
              "Listen and say: was it flat, sharp or in tune; did the pitch drift; what was the tone like "
              "(breathy, tight, clear); one thing to try next. Be brief. Say so if you cannot tell something.")
    label = model + " — audio only"
    if measurements:
        prompt += "\nPitch measured by software, in cents from the target: " + json.dumps(measurements)
        label = model + " — audio + measurements"
    try:
        text, usage = chat(model, prompt, [("", audio)])
        return {"label": label, "text": text, "cost": usage.get("cost"), "usage": usage}
    except Exception as e:
        return {"label": label, "text": str(e)}

def session_dir(session):
    if not re.fullmatch(r"\d{14}", str(session)):
        raise ValueError("bad session")
    path = ROOT / "results" / f"lesson-{session}"
    path.mkdir(parents=True, exist_ok=True)
    return path

def tone_test(folder):
    """Each model hears the three tone takes unlabelled, in random order, and has to tell them apart."""
    kinds = ["normal", "breathy", "tight"]
    random.shuffle(kinds)
    clips = [(f"Clip {n}:", base64.b64encode((folder / f"{k}.wav").read_bytes()).decode()) for n, k in enumerate(kinds, 1)]
    prompt = ("A beginner sang the same note three times: once in their ordinary voice, once deliberately breathy, "
              "once deliberately tight and pressed. Decide which clip is which, using each label exactly once. "
              'Reply with only JSON, like {"1":"normal","2":"tight","3":"breathy"}.')

    def one(model):
        try:
            text, usage = chat(model, prompt, clips)
            guess = json.loads(re.search(r"\{.*?\}", text, re.S).group())
            return {"model": model, "correct": sum(guess.get(str(n)) == k for n, k in enumerate(kinds, 1)),
                    "truth": kinds, "guess": guess, "cost": usage.get("cost"), "usage": usage}
        except Exception as e:
            return {"model": model, "error": str(e)}

    with ThreadPoolExecutor(3) as pool:
        return list(pool.map(one, MODELS))

speech_lock = threading.Lock()

def speak(text, out):
    """Kokoro on this Mac. Returns False if it isn't installed or fails; the text is still shown."""
    node = shutil.which("node")
    if not node or not (ROOT / "tts" / "node_modules").exists():
        return False
    with speech_lock:
        r = subprocess.run([node, str(ROOT / "tts" / "speak.mjs"), "say", str(out)],
                           input=text.encode(), capture_output=True, timeout=120)
    return r.returncode == 0 and out.exists()

def progress():
    """Where the student is: lesson 2 level and history, plus the comfortable note found in lesson 1."""
    path = ROOT / "results" / "progress.json"
    state = json.loads(path.read_text()) if path.exists() else {"level": 0, "history": []}
    for p in sorted((ROOT / "results").glob("lesson-*/profile.json"), reverse=True):
        profile = json.loads(p.read_text())
        if profile.get("comfortable_note"):
            state["comfortable_note"] = profile["comfortable_note"]
            state["range"] = profile.get("range")
            break
    state["notes"] = note_history()
    return state

def note_history():
    """The latest result in cents for each note, as MIDI numbers, across all lessons."""
    names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    latest = {}
    for p in sorted((ROOT / "results").glob("lesson-*/profile.json")):
        profile = json.loads(p.read_text())
        results = [(m["note"], m["median_cents_off"]) for m in profile.get("matches", [])]
        for n in profile.get("notes", []):
            if n.get("memory"):
                results.append((n["note"], n["memory"]["cents_off"]))
        for n in profile.get("cold", []):
            if n.get("tries"):  # the last heard try is where the student ended up
                heard = [t["cents_off"] for t in n["tries"] if t.get("cents_off") is not None]
                if heard:
                    results.append((n["note"], heard[-1]))
            elif n.get("memory") and n["memory"].get("cents_off") is not None:
                results.append((n["note"], (n.get("retry") or n["memory"])["cents_off"]))
        for name, cents in results:
            latest[12 * (int(name[-1]) + 1) + names.index(name[:-1])] = cents
    return latest

SESSION_COST = {}


def spend(session, usage):
    SESSION_COST[session] = SESSION_COST.get(session, 0) + studio.cost_of(usage)


def studio_dir(session):
    if not re.fullmatch(r"\d{14}", str(session)):
        raise ValueError("bad session")
    path = ROOT / "results" / f"lesson-{session}"  # same folder shape as the lessons, so /voice and /speech just work
    path.mkdir(parents=True, exist_ok=True)
    return path


def studio_state():
    state = studio.load(ROOT)
    prog = progress()
    lp = learner.build(ROOT / "results")
    return state, lp, prog.get("comfortable_note", 51), prog.get("range")


NOTES_RULE = (" Note names carry octave numbers (C4 is middle C): quote a note exactly as written or not at all."
              " The app itself plays every note, so never suggest a piano, tuner or other app.")

def goal_text(state):
    prog = studio.item_progress(ROOT)
    goals = []
    for t in tunes.load_all(ROOT):
        f = t.get("focus")
        goals.append(f"sing '{f['word']}' (the held last note of line {f['phrase'] + 1}) in {t['title']} reliably" if f else f"learn {t['title']} line by line, then sing it through")
    if not goals:
        return ""
    song = "\nThe student's song goals: " + "; ".join(goals) + ". " + ("Progress per exercise: " + json.dumps(prog) if prog else "They have not tried the song exercises yet.")
    return (song + " Build toward each as a progression across lessons: for a hard note, the note alone, then the step into it, then holding it, then the line in context; "
            "then whole tunes line by line. Put song exercises after a warm-up, at most 2 or 3 of them today, and move on only when the progress shows the "
            "earlier stage is solid; if a stage keeps failing, go back a stage and say why.")


def teacher(folder, profile):
    summary = {"range": [profile.get("range", {}).get("low_name"), profile.get("range", {}).get("high_name")],
               "matches": profile.get("matches")}
    prompt = ("You are a warm, direct singing teacher. This was a beginner's first calibration lesson. Their goal is to "
              "sing well enough to harmonize in synagogue, as a good amateur. Notes are MIDI numbers or names. Pitch was "
              "measured by software and is reliable; do not comment on tone, you have not heard it. In under 90 words of "
              "plain spoken English, no lists or markdown: say what their voice range suggests, one thing they did well, "
              "and the single thing to practise first." + NOTES_RULE + "\n" + json.dumps(summary))
    if profile.get("lesson") == 2:
        prompt = ("You are a warm, direct singing teacher. The student is a beginner who wants to harmonize in synagogue. "
                  "This lesson was 'find the note': for each note they first sang along with a guide tone, then from memory. "
                  "cents_off is negative when flat. Scores were measured by software; you have not heard the audio. In under "
                  "70 words of plain spoken English, no lists or markdown: one real strength, then one thing to work on next."
                  + NOTES_RULE + "\n" + json.dumps({"level": profile.get("level"), "notes": profile.get("notes")}))
    if profile.get("lesson") == 3:
        prompt = ("You are a warm, direct singing teacher. The student is a beginner who wants to harmonize in synagogue. "
                  "'cold' are single notes recalled from memory (memory is the first try, retry is after practice). "
                  "'harmony' is holding a fifth or third above a sounding note, first with their own note also playing, "
                  "then without it; figures are percentages of time. cents are negative when flat. Software measured all "
                  "of it; you have not heard the audio. In under 80 words of plain spoken English, no lists or markdown: "
                  "one real strength, then one thing to work on next." + NOTES_RULE
                  + "\nWhat you know about them: " + learner.for_coach(learner.build(ROOT / "results"))
                  + "\nThis lesson: " + json.dumps({"cold": [{k: v for k, v in c.items() if k != "tries"} | {"tries": len(c.get("tries", []))} for c in profile.get("cold", [])],
                                                  "harmony": profile.get("harmony")}))
    text, usage = chat(TEACHER, prompt)
    (folder / "teacher.json").write_text(json.dumps({"text": text, "usage": usage}, indent=1))
    reply = {"text": text}
    out = folder / "teacher.wav"
    if speak(text, out):
        reply["audio"] = f"/speech/{folder.name[7:]}"
    return reply

class Handler(BaseHTTPRequestHandler):
    def send(self, code, data, kind="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(data)

    def local(self):
        allowed = [f"localhost:{PORT}", f"127.0.0.1:{PORT}"]
        if setting("TAILNET_HOST"):
            allowed.append(f"{setting('TAILNET_HOST')}:{PORT}")
        return self.headers.get("Host") in allowed

    def do_GET(self):
        self.path = self.path.split("?")[0]
        line = re.fullmatch(r"/audio/(\w+)\.m4a", self.path)
        said = re.fullmatch(r"/speech/(\d{14})", self.path)
        voice = re.fullmatch(r"/voice/(\d{14})/(\d+)", self.path)
        if self.local() and voice:
            path = ROOT / "results" / f"lesson-{voice[1]}" / f"voice-{voice[2]}.wav"
            if path.exists():
                return self.send(200, path.read_bytes(), "audio/wav")
        if self.local() and (line or said):
            path = ROOT / "audio" / f"{line[1]}.m4a" if line else ROOT / "results" / f"lesson-{said[1]}" / "teacher.wav"
            if path.exists():
                return self.send(200, path.read_bytes(), "audio/mp4" if line else "audio/wav")
        if self.local() and self.path == "/progress":
            return self.send(200, json.dumps(progress()).encode())
        if self.local() and self.path == "/api/state":
            return self.send(200, json.dumps(self.api_state()).encode())
        asset = re.fullmatch(r"/studio/([\w.-]+\.(js|css))", self.path)
        if self.local() and asset and (ROOT / "studio" / asset[1]).exists():
            return self.send(200, (ROOT / "studio" / asset[1]).read_bytes(), "text/javascript" if asset[2] == "js" else "text/css")
        if self.local() and self.path == "/pitch.js":
            return self.send(200, (ROOT / "pitch.js").read_bytes(), "text/javascript")
        if self.local() and self.path == "/learner":
            return self.send(200, json.dumps(learner.build(ROOT / "results")).encode())
        if not self.local() or self.path not in FILES:
            return self.send(404, b"not found", "text/plain")
        name, kind = FILES[self.path]
        self.send(200, (ROOT / name).read_bytes(), kind)

    def do_POST(self):
        routes = {"/judge": self.judge, "/take": self.take, "/tone": self.tone, "/teacher": self.teach, "/progress": self.advance,
                  "/coach": self.coach, "/voice": self.voice,
                  "/api/plan": self.api_plan, "/api/take": self.api_take, "/api/attempt": self.api_attempt, "/api/finish": self.api_finish}
        if not self.local() or self.path not in routes or self.headers.get("Content-Type") != "application/json":
            return self.send(404, b"{}")
        try:
            length = int(self.headers["Content-Length"])
            if length > 20_000_000:
                raise ValueError("too large")
            body = json.loads(self.rfile.read(length))
            if self.path not in ("/take", "/progress", "/voice", "/api/take") and not key():
                raise ValueError("Add your OpenRouter key to .env")
            self.send(200, json.dumps(routes[self.path](body)).encode())
        except Exception as e:
            self.send(400, json.dumps({"error": str(e)}).encode())

    def take(self, body):
        folder = session_dir(body["session"])
        if body.get("audio"):
            if not re.fullmatch(r"[a-z0-9-]+", body["name"]):
                raise ValueError("bad name")
            (folder / f"{body['name']}.wav").write_bytes(base64.b64decode(body["audio"]))
        (folder / "profile.json").write_text(json.dumps(body["profile"], indent=1))
        return {}

    def advance(self, body):
        state = progress()
        state.pop("comfortable_note", None)
        state.pop("notes", None)
        state.pop("range", None)
        if "level" in body:
            state["level"] = int(body["level"])
        state["history"].append({**body["entry"], "date": time.strftime("%Y-%m-%d %H:%M")})
        (ROOT / "results").mkdir(exist_ok=True)
        (ROOT / "results" / "progress.json").write_text(json.dumps(state, indent=1))
        return {}

    def coach(self, body):
        folder = session_dir(body["session"])
        name = str(body["name"])
        if not re.fullmatch(r"[a-z0-9-]+", name):
            raise ValueError("bad name")
        clip = folder / f"{name}.wav"
        clips = [("", base64.b64encode(clip.read_bytes()).decode())] if clip.exists() else []
        prompt = ("You are a warm, direct singing teacher coaching a beginner, one note at a time. They tried to sing "
                  f"{body['note']} from memory, after hearing it once. Attempt number {body['attempts']}. Software measured "
                  "the pitch (cents are negative when flat; start and end are the first and last third of the note); "
                  "the audio of their try is attached. Give ONE concrete physical thing to change for the next try, "
                  "for example thinking the pitch higher before starting, humming first, relaxing the jaw, singing softer "
                  "on low notes, more air, a taller vowel, or starting the note with an 'm'. If they could not be heard, "
                  "say so and suggest the likely reason. At most 35 words, plain spoken English, no lists or markdown, "
                  "no repeating the numbers. Use what you know about this student, and do not repeat advice that has not worked."
                  + NOTES_RULE + "\nWhat you know about them: " + learner.for_coach(learner.build(ROOT / "results"))
                  + "\nThis try: " + json.dumps(body["result"]))
        text, usage = chat(TEACHER, prompt, clips)
        return {"text": text.strip()}

    def voice(self, body):
        folder = session_dir(body["session"])
        n = str(int(time.time() * 1000))
        if not speak(str(body["text"])[:600], folder / f"voice-{n}.wav"):
            raise RuntimeError("no voice")
        return {"audio": f"/voice/{body['session']}/{n}"}

    # ----- the coach app
    def api_state(self):
        state, lp, home, rng = studio_state()
        today = state.get("today")
        if today:
            for it in today["plan"]["items"]:
                it["coach_note"] = studio.no_duration(it.get("coach_note", ""), it.get("reason", ""))
        return {"studio": studio.view(state), "learner": lp, "home": home, "range": rng,
                "plan": today["plan"] if today and today["date"] == time.strftime("%Y-%m-%d") else None,
                "month_spend": studio.month_spend(state), "has_key": bool(key()),
                "menu": studio.menu(lp, home, rng, state, tunes.load_all(ROOT)) + [studio.WARMUP]}

    def api_plan(self, body):
        state, lp, home, rng = studio_state()
        items = studio.menu(lp, home, rng, state, tunes.load_all(ROOT))
        asked = {"items": [{k: i[k] for k in ("id", "title", "minutes", "reason")} for i in items]}
        prompt = ("You are a warm, expert voice coach planning today's practice for an adult beginner whose goal is to harmonize "
                  "in synagogue as a good amateur. Choose 4 or 5 exercises from the menu, 30 to 40 minutes in all, in a good order. Go deep, not wide: song lines and games can be repeated until clean, so give them time: "
                  "start with something they can do (confidence), put the hard notes in the middle, harmony after, finish on "
                  "something satisfying. Never invent an id. Never mention minutes, seconds or any length of time: the student stays on an exercise until it is clean and decides when to move on. Reply with ONLY JSON: "
                  '{"intro": "what today is about, at most 40 words, spoken to the student", '
                  '"items": [{"id": "...", "note": "why this one, at most 14 words, spoken to the student"}]}'
                  "\nWhat you know about them: " + learner.for_coach(lp)
                  + "\nTheir levels: " + json.dumps({k: v["level"] for k, v in studio.view(state)["skills"].items()})
                  + ("\nLast time you said to focus on: " + state["next_focus"] if state.get("next_focus") else "")
                  + goal_text(state)
                  + "\nHow their last lessons went (id: result (hits/tries)): " + json.dumps(studio.recent_sessions(state))
                  + "\nCalibrate to where they are: pick exercises they succeed at roughly half to four fifths of the time, drop anything they have "
                    "mastered (cleared first try, repeatedly), bring back notes or lines they have not practised lately, and never stack several "
                    "things that have failed in a row. Exercises of the same kind may repeat if they are still shaky."
                  + "\nMenu: " + json.dumps(asked))
        session = body.get("session", "")
        raw, intro = None, "Here's a steady session built around what has been easy for you."
        try:
            text, usage = chat(studio.ASTRA, prompt)
            spend(session, usage)
            raw = studio.parse_json(text)
            intro = str((raw or {}).get("intro") or intro)[:400]
        except Exception as e:
            print("plan:", e)
        chosen = studio.validate_plan(raw, items) or studio.fallback_plan(items)
        easy = next((i for i in items if i["id"].startswith("match-easy")), None)
        plan = {"intro": intro, "items": [studio.WARMUP] + chosen, "easy_win": easy}
        state["today"] = {"date": time.strftime("%Y-%m-%d"), "plan": plan}
        studio.save(ROOT, state)
        return {"plan": plan}

    def api_take(self, body):
        folder = studio_dir(body["session"])
        if not re.fullmatch(r"[a-z0-9-]+", body["name"]):
            raise ValueError("bad name")
        (folder / f"{body['name']}.wav").write_bytes(base64.b64decode(body["audio"]))
        return {}

    def api_attempt(self, body):
        """Log one attempt, award experience, and get the coach's read of it. Misses are listened to by Astra;
        clean hits get a quick remark from the cheaper model."""
        session, item, a = body["session"], body["item"], body["attempt"]
        folder = studio_dir(session)
        state = studio.load(ROOT)
        skill, xp = studio.apply_attempt(state, {**a, "type": item["type"]})
        studio.save(ROOT, state)
        studio.log_attempt(ROOT, {**a, "session": session, "ts": int(time.time()), "type": item["type"], "item": item["id"]})
        if item["type"] in ("tune", "game"):
            studio.record_difficulty(state, item["id"], a)
            studio.save(ROOT, state)
        raised = None
        if item["type"] == "tune" and item["id"].endswith("-p2"):
            t = next((x for x in tunes.load_all(ROOT) if x["id"] == item.get("tune")), None)
            if t:
                raised = studio.maybe_raise_key(state, ROOT, t, studio_state()[3], item["id"], item.get("shift", 0))
                studio.save(ROOT, state)
        clean = a.get("hit") and a.get("heard", True) and not a.get("needs_ears")
        said = [c for c in body.get("said", [])][-4:]
        facts = json.dumps({"exercise": item["title"], "result": a, "attempt_number": body.get("n", 1)})
        if clean:
            prompt = ("You are a warm, expert voice coach. The student just got this right. In at most 18 words, say something "
                      "specific and encouraging about it and what to keep doing. Plain words, no lists." + NOTES_RULE + "\n" + facts)
            text, usage = chat(studio.QUICK_MODEL, prompt)
            spend(session, usage)
            return {"xp": xp, "skill": skill, "model": "quick", "say": text.strip(), "cue": "", "diagnosis": "", "key_up": raised}
        name = str(body.get("clip", ""))
        clip = folder / f"{name}.wav"
        clips = [("", base64.b64encode(clip.read_bytes()).decode())] if re.fullmatch(r"[a-z0-9-]+", name) and clip.exists() else []
        prompt = ("You are a warm, expert voice coach for an adult beginner whose goal is to harmonize in synagogue as a good "
                  "amateur. You can hear the attached recording and you are given software measurements. For PITCH trust the "
                  "measurements over your ear (cents are negative when flat). Use your ears for what software cannot judge: "
                  "tone, breath, tension, how the note starts. Say what is happening, then give ONE concrete physical thing to "
                  "do on the next try, matched to the pattern. Examples of cues: starting flat then scooping up: breathe in "
                  "silently, imagine the note, then begin on a soft 'mm'. Flat throughout: brighter vowel, lift the soft palate "
                  "as in a yawn, tall posture. Sharp: relax jaw and tongue, softer. Drifting down: keep the ribs wide so the "
                  "air stays steady. Wobbling: steady the air, no pushing. Too quiet to be heard: more air and a little louder, "
                  "closer to the mic; for a note that is too low or high, an octave away counts. Tight or pressed: loosen the "
                  "jaw, think yawn, softer. Breathy: add a little edge, start from a hum. For low notes lighter and relaxed, for "
                  "high notes lighter, never forced. If it hurts or the voice goes hoarse, stop. Do not give advice that was already "
                  "given and did not work. Reply with ONLY JSON: {\"diagnosis\": \"one plain sentence\", \"cue\": \"the one "
                  "thing to do, at most 16 words, imperative\", \"say\": \"what you say aloud, at most 40 words, warm, "
                  "includes the cue\"}." + NOTES_RULE + "\nWhat you know about them: " + learner.for_coach(learner.build(ROOT / "results"))
                  + "\nAdvice already given for this: " + json.dumps(said) + "\nThis try: " + facts)
        text, usage = chat(studio.ASTRA, prompt, clips)
        spend(session, usage)
        out = studio.parse_json(text) or {"say": text.strip(), "cue": "", "diagnosis": ""}
        return {"xp": xp, "skill": skill, "model": "astra", "say": str(out.get("say", ""))[:400],
                "cue": str(out.get("cue", ""))[:160], "diagnosis": str(out.get("diagnosis", ""))[:300], "key_up": raised}

    def api_finish(self, body):
        session = body["session"]
        state = studio.load(ROOT)
        cost = SESSION_COST.pop(session, 0)
        before = {k: v["xp"] for k, v in state["skills"].items()}
        for k, v in (body.get("range") or {}).items():
            state["range_seen"] = {**(state.get("range_seen") or {}), k: v}
        wrap = {"say": "", "next": ""}
        try:
            prompt = ("You are a warm, expert voice coach. Wrap up today's session in at most 55 words spoken to the student: "
                      "what improved or went well, then the ONE thing to focus on next time. Reply with ONLY JSON: "
                      '{"say": "...", "next": "the focus for next time in at most 12 words"}'
                      + NOTES_RULE + "\nSession results: " + json.dumps(body.get("results", []))
                      + "\nWhat you know about them: " + learner.for_coach(learner.build(ROOT / "results")))
            text, usage = chat(studio.ASTRA, prompt)
            cost += studio.cost_of(usage)
            wrap = studio.parse_json(text) or {"say": text.strip(), "next": ""}
        except Exception as e:
            print("wrap-up:", e)
        studio.finish_session(state, session, len(body.get("results", [])), int(body.get("xp", 0)), cost, results=body.get("results"))
        if wrap.get("next"):
            state["next_focus"] = str(wrap["next"])[:120]
        studio.save(ROOT, state)
        return {"say": str(wrap.get("say", ""))[:500], "next": wrap.get("next", ""), "cost": round(cost, 4),
                "studio": studio.view(state), "month_spend": studio.month_spend(state), "gained": {k: state["skills"][k]["xp"] - before[k] for k in before}}

    def tone(self, body):
        return {"results": tone_test(session_dir(body["session"]))}

    def teach(self, body):
        return teacher(session_dir(body["session"]), body["profile"])

    def judge(self, take):
        jobs = [(m, take["audio"], take["note"], d) for m in MODELS for d in (None, take["measurements"])]
        with ThreadPoolExecutor(6) as pool:
            results = list(pool.map(lambda a: ask(*a), jobs))
        out = ROOT / "results"
        out.mkdir(exist_ok=True)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        (out / f"{stamp}.wav").write_bytes(base64.b64decode(take.pop("audio")))
        (out / f"{stamp}.json").write_text(json.dumps({**take, "results": results}, indent=1))
        return {"results": results}

if __name__ == "__main__":
    print(f"Open http://localhost:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
