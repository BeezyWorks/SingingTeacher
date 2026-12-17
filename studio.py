"""The coach's brain: what to practise today, how skills and streaks progress, and which model answers what.
Pure functions plus small file reads, so the planning rules can be tested without a microphone or a model."""
import json
import re
import time
from datetime import date, timedelta
from pathlib import Path

import learner
import tunes as tunelib

SKILLS = {"pitch": "Finding notes", "steady": "Holding steady", "onset": "Starting clean",
          "harmony": "Harmony", "range": "Range", "song": "Singing songs"}
LEVEL_XP = [0, 60, 150, 280, 450, 680, 960, 1300, 1700, 2200]
QUICK_MODEL = "google/gemini-3.8-flash"   # simple remarks, text only
ASTRA = "openai/gpt-6.3-astra"            # listens to audio, plans lessons, reviews


def level_of(xp):
    return sum(1 for t in LEVEL_XP if xp >= t)


def level_bounds(xp):
    lv = level_of(xp)
    lo = LEVEL_XP[lv - 1]
    hi = LEVEL_XP[lv] if lv < len(LEVEL_XP) else lo
    return lo, hi


def empty_state():
    return {"xp": 0, "skills": {k: {"xp": 0} for k in SKILLS}, "streak": {"days": 0, "last": None},
            "sessions": [], "today": None, "spend": 0.0, "range_seen": None, "tune_shift": {}, "difficulty": {}}


def load(root):
    path = Path(root) / "results" / "studio.json"
    state = empty_state()
    if path.exists():
        saved = json.loads(path.read_text())
        state.update(saved)
        for k in SKILLS:
            state["skills"].setdefault(k, {"xp": 0})
    return state


def save(root, state):
    (Path(root) / "results").mkdir(exist_ok=True)
    (Path(root) / "results" / "studio.json").write_text(json.dumps(state, indent=1))


def view(state):
    """What the app shows: skills with their level and progress to the next."""
    skills = {}
    for k, label in SKILLS.items():
        xp = state["skills"][k]["xp"]
        lo, hi = level_bounds(xp)
        skills[k] = {"label": label, "xp": xp, "level": level_of(xp), "into": xp - lo, "needed": max(1, hi - lo)}
    return {**{k: v for k, v in state.items() if k != "skills"}, "skills": skills}


# ---------- what the plan can contain

def menu(lp, home, rng, state, tunes=None):
    """Every exercise that makes sense today, each with the reason it is on the list."""
    notes = lp.get("notes", {})
    sw = lp.get("start_with", {})
    easy = sw.get("easiest_notes") or [learner.name(home)]
    out = []

    def pct(v):
        return None if v is None else int(v * 100)

    weak = sorted((n for n, v in notes.items()
                   if v["first_try_hit_rate"] is not None and (v["first_try_hit_rate"] < 1 or abs(v.get("latest_cents") or 0) > 25)),
                  key=lambda n: (notes[n]["first_try_hit_rate"], -abs(notes[n]["latest_cents"] or 0)))
    for n in dict.fromkeys(list(sw.get("hardest_notes", [])) + weak):
        v = notes[n]
        out.append({"id": f"match-{n}", "type": "match", "skill": "pitch", "minutes": 3, "params": {"note": learner.midi(n)},
                    "title": f"Find {n} from memory",
                    "reason": f"first-try hits {pct(v['first_try_hit_rate'])}%, last try {v['latest_cents']:+d} cents" if v.get("latest_cents") is not None else "missed before"})
        if len([o for o in out if o["type"] == "match"]) >= 3:
            break
    out.append({"id": f"match-easy-{easy[0]}", "type": "match", "skill": "pitch", "minutes": 2,
                "params": {"note": learner.midi(easy[0])}, "title": f"Warm up on {easy[0]}",
                "reason": "one of your easiest notes: a good place to start"})
    low, high = (rng["low"], rng["high"]) if rng else (home - 8, home + 12)
    tried = {learner.midi(n) for n in notes}
    stretch = sorted((n for n in range(int(low) + 2, int(high) - 1) if n not in tried), key=lambda n: abs(n - home))
    if stretch:
        out.append({"id": f"stretch-{learner.name(stretch[0])}", "type": "match", "skill": "pitch", "minutes": 3,
                    "params": {"note": stretch[0]}, "title": f"New note: {learner.name(stretch[0])}",
                    "reason": "inside your range but never tried"})
    out.append({"id": f"steady-{easy[0]}", "type": "steady", "skill": "steady", "minutes": 2,
                "params": {"note": learner.midi(easy[0])}, "title": f"Hold {easy[0]} steady",
                "reason": f"steadiness is a strength ({(lp.get('overall') or {}).get('steadiness_wobble_cents', '?')} cents wobble): keep it that way"})
    onset_note = learner.midi(easy[-1]) if easy else home
    out.append({"id": f"onset-{learner.name(onset_note)}", "type": "onset", "skill": "onset", "minutes": 3,
                "params": {"note": onset_note}, "title": "Start the note clean",
                "reason": "scooping up to the note is the most common habit to fix"})
    out.append({"id": f"scale-{easy[0]}", "type": "scale", "skill": "pitch", "minutes": 3,
                "params": {"root": learner.midi(easy[0])}, "title": "Sing a five-note scale",
                "reason": "moving between notes trains the ear and the voice together"})
    interval = sw.get("easiest_interval") or "third"
    for iv in (interval, "fifth" if interval == "third" else "third"):
        out.append({"id": f"harmony-{iv}", "type": "harmony", "skill": "harmony", "minutes": 5,
                    "params": {"interval": iv, "root": int(home) - 4}, "title": f"Hold a {iv} above a low note",
                    "reason": "your easier interval" if iv == interval else "the harder interval, after the easy one"})

    e0 = learner.midi(easy[0])
    diff = state.get("difficulty") or {}
    out.append({"id": "game-intro", "type": "game", "skill": "pitch", "minutes": 4,
                "params": {"start_level": diff.get("game-intro", {}).get("level", 0), "bpm": 80, "label": "Steer through the gates", "tutorial": True, "focus": None, "word": None,
                           "notes": [{"midi": e0 + d, "start": float(i), "dur": 1.0} for i, d in enumerate([0, 2, 4, 2, 0, 4, 2, 0])]},
                "title": "Pitch game: steer through the gates",
                "reason": "a game version of matching notes: your voice flies the dot through the gaps, four levels from easy to hard"})
    for t in tunes or []:
        out += song_items(t, lp, home, rng, state)
    return out


def tune_shift(t, state, rng, easy, home):
    """Where this tune sits for this voice: the stored key if the coach has moved it, else the best fit."""
    saved = (state.get("tune_shift") or {}).get(t["id"])
    if saved is not None:
        return saved
    low, high = (rng["low"], rng["high"]) if rng else (home - 8, home + 12)
    return tunelib.fit(t, low, high, {learner.midi(n) for n in easy if isinstance(n, str)}, home)


def game_item(t, p, notes, shift, focus, what, diff=None):
    diff = diff or {}
    ns = notes[p["from"]:p["to"]]
    return {"id": f"game-{t['id']}", "type": "game", "skill": "song", "minutes": 4,
            "params": {"start_level": diff.get(f"game-{t['id']}", {}).get("level", 0), "tune": t["id"], "bpm": t["bpm"], "shift": shift, "label": f"{t['title']}: steer through {what}",
                       "focus": focus[0] if focus else None, "word": focus[1] if focus else None,
                       "notes": [{**n, "start": round(n["start"] - ns[0]["start"], 3)} for n in ns]},
            "title": f"Pitch game: {t['title']}, {what}", "reason": f"play {what} as gates once you know it, to sharpen pitch and timing"}


def song_items(t, lp, home, rng, state):
    easy = (lp.get("start_with") or {}).get("easiest_notes") or []
    shift = tune_shift(t, state, rng, easy, home)
    notes = tunelib.shifted(t, shift)
    diff = state.get("difficulty") or {}
    tempo_of = lambda i: diff.get(i, {}).get("tempo")
    f = t["focus"]
    if f is None:
        gi = game_item(t, t["phrases"][0], notes, shift, None, "line 1", diff)
        return [gi] + [{"id": f"song-{t['id']}-p{k + 1}", "type": "tune", "skill": "song", "minutes": 3,
                     "params": {"start_tempo": tempo_of(f"song-{t['id']}-p{k + 1}"), "tune": t["id"], "bpm": t["bpm"], "shift": shift, "word": None, "focus": None, "label": p["label"],
                                "notes": [{**n, "start": round(n["start"] - notes[p["from"]]["start"], 3)} for n in notes[p["from"]:p["to"]]]},
                     "title": f"{t['title']}: {p['label'].lower()}", "reason": f"line {k + 1} of {len(t['phrases'])} of {t['title']}, {len(notes[p['from']:p['to']])} notes"}
                    for k, p in enumerate(t["phrases"])]
    fi = f["index"]; fnote = notes[fi]["midi"]; word = f["word"]
    ph = t["phrases"][f["phrase"]]
    rel = lambda a, b: [{**n, "start": round(n["start"] - notes[a]["start"], 3)} for n in notes[a:b]]
    common = {"tune": t["id"], "bpm": t["bpm"], "shift": shift}
    key = f"the tune is in a key that puts '{word}' on {learner.name(fnote)}"
    items = [
        game_item(t, ph, notes, shift, (fi - ph["from"], word), f"the line with '{word}'", diff),
        {"id": f"song-{t['id']}-note", "type": "match", "skill": "pitch", "minutes": 3, "params": {"note": fnote},
         "title": f"Find the '{word}' note, {learner.name(fnote)}", "reason": f"step one toward '{word}': just the note. {key}"},
        {"id": f"song-{t['id']}-step", "type": "tune", "skill": "song", "minutes": 3,
         "params": {**common, "start_tempo": tempo_of(f"song-{t['id']}-step"), "notes": rel(max(ph['from'], fi - 2), fi + 1), "focus": min(2, fi - ph['from']), "word": word, "label": f"the step into '{word}'"},
         "title": f"The step into '{word}'", "reason": f"the two notes before '{word}', then '{word}' itself"},
        {"id": f"song-{t['id']}-hold", "type": "steady", "skill": "steady", "minutes": 2, "params": {"note": fnote},
         "title": f"Hold {learner.name(fnote)} steady", "reason": f"'{word}' is held for a couple of beats, so practise holding it"},
    ]
    for k, p in enumerate(t["phrases"]):
        has = k == f["phrase"]
        items.append({"id": f"song-{t['id']}-p{k + 1}", "type": "tune", "skill": "song", "minutes": 6,
                      "params": {**common, "start_tempo": tempo_of(f"song-{t['id']}-p{k + 1}"), "notes": rel(p["from"], p["to"]), "focus": fi - p["from"] if has else None, "word": word, "label": p["label"]},
                      "title": f"Sing: \u201c{p['label']}\u201d" + (f" (with '{word}')" if has else ""),
                      "reason": f"the line with '{word}' in context" if has else f"line {k + 1} of {t['title']}"})
    return items


_DURATION = re.compile(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|half an?)\s*(-|\s)?(minutes?|mins?|seconds?|hours?)\b|\bfor (a|an) (minute|while|few minutes)\b", re.I)


def no_duration(text, fallback):
    """The app does not time an exercise: you stay on it until it is clean or you move on. So a note that promises a length of
    time ('spend nine minutes') would be untrue; fall back to the plain reason instead."""
    return fallback if _DURATION.search(text or "") else text


def validate_plan(raw, items):
    """Keep only ids that really exist, in the order the coach chose; None if nothing usable."""
    by_id = {i["id"]: i for i in items}
    chosen, seen = [], set()
    for entry in (raw or {}).get("items", []):
        i = by_id.get(entry.get("id"))
        if i and i["id"] not in seen:
            seen.add(i["id"])
            chosen.append({**i, "coach_note": no_duration(str(entry.get("note", ""))[:160], i["reason"])})
    return chosen[:7] or None


def fallback_plan(items, minutes=35):
    order = ["match-easy", "match-", "song-", "game-", "stretch", "steady", "onset", "scale", "harmony"]
    ranked = sorted(items, key=lambda i: next((n for n, p in enumerate(order) if i["id"].startswith(p)), 99))
    plan, used = [], 0
    for i in ranked:
        if used + i["minutes"] <= minutes:
            plan.append({**i, "coach_note": i["reason"]})
            used += i["minutes"]
    return plan


WARMUP = {"id": "warm-siren", "type": "siren", "skill": "range", "minutes": 2, "params": {},
          "title": "Warm up with a siren", "reason": "every session starts here", "coach_note": "Easy slides to wake the voice up."}


def parse_json(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return None
    try:
        return json.loads(m.group())
    except ValueError:
        return None


# ---------- progress

def log_attempt(root, a):
    with open(Path(root) / "results" / "studio-attempts.jsonl", "a") as f:
        f.write(json.dumps(a) + "\n")


def xp_for(a):
    """Experience for one attempt, and the skill it counts toward."""
    t = a.get("type")
    if t == "match":
        return "pitch", (10 if a.get("hit") and a.get("first_try") else 6 if a.get("hit") else 2)
    if t == "steady":
        return "steady", 8 if a.get("hit") else 2
    if t == "onset":
        return "onset", 6 if a.get("hit") else 1
    if t == "scale":
        return "pitch", int(8 * (a.get("share") or 0)) + 2
    if t == "harmony":
        return "harmony", ({"part": 3, "both": 5, "entry": 8, "low": 12}.get(a.get("stage"), 3) if a.get("hit") else 1)
    if t == "game":
        return ("song" if a.get("tune") else "pitch"), (10 if a.get("hit") else 2 + int(5 * (a.get("share") or 0)))
    if t == "tune":
        return "song", (12 if a.get("hit") else 2 + int(6 * (a.get("share") or 0)))
    if t == "siren":
        return "range", 6
    return "pitch", 0


def apply_attempt(state, a):
    skill, xp = xp_for(a)
    state["skills"][skill]["xp"] += xp
    state["xp"] += xp
    return skill, xp


def finish_session(state, session, items_done, xp, cost, today=None, results=None):
    today = today or date.today()
    last = state["streak"]["last"]
    if last == today.isoformat():
        pass
    elif last == (today - timedelta(days=1)).isoformat():
        state["streak"]["days"] += 1
    else:
        state["streak"]["days"] = 1
    state["streak"]["last"] = today.isoformat()
    state["sessions"].append({"id": session, "date": today.isoformat(), "items": items_done, "xp": xp, "cost": round(cost, 4),
                              "results": [{k: r.get(k) for k in ("id", "result", "hits", "tries")} for r in (results or [])]})
    state["spend"] = round(state.get("spend", 0) + cost, 4)
    state["sessions"] = state["sessions"][-60:]


def cost_of(usage):
    """What a call cost: what OpenRouter charged, or the provider's own price when billed to your own key."""
    usage = usage or {}
    return float(usage.get("cost") or (usage.get("cost_details") or {}).get("upstream_inference_cost") or 0)


def month_spend(state, today=None):
    month = (today or date.today()).isoformat()[:7]
    return round(sum(s.get("cost", 0) for s in state["sessions"] if s["date"][:7] == month), 3)


def item_progress(root, prefix=("song-", "game-")):
    """How each song exercise has gone, from the attempt log: tries, hits, the last few results."""
    path = Path(root) / "results" / "studio-attempts.jsonl"
    out = {}
    if not path.exists():
        return out
    for line in path.read_text().splitlines():
        try:
            a = json.loads(line)
        except ValueError:
            continue
        i = str(a.get("item", ""))
        if not i.startswith(prefix):
            continue
        e = out.setdefault(i, {"tries": 0, "hits": 0, "recent": []})
        e["tries"] += 1; e["hits"] += bool(a.get("hit"))
        e["recent"] = (e["recent"] + [{"hit": bool(a.get("hit")), "cents": (a.get("focus") or {}).get("cents", a.get("cents"))}])[-4:]
    return out


def maybe_raise_key(state, root, t, rng, item_id, shift):
    """When the line with the hard note has gone well three times running, move the whole tune up a semitone (never
    past the top of the voice). Returns the new shift or None."""
    rec = item_progress(root).get(item_id, {}).get("recent", [])
    if len(rec) < 3 or not all(r["hit"] for r in rec[-3:]):
        return None
    high = rng["high"] if rng else 65
    if max(n["midi"] for n in t["notes"]) + shift + 1 > high:
        return None
    state.setdefault("tune_shift", {})[t["id"]] = shift + 1
    # clear the streak so the next key has to earn it
    path = Path(root) / "results" / "studio-attempts.jsonl"
    with open(path, "a") as fh:
        fh.write(json.dumps({"item": item_id, "type": "key-change", "hit": False, "ts": int(time.time())}) + "\n")
    return shift + 1


def record_difficulty(state, item_id, a):
    """Remember where the student got to, so the next lesson starts there and not at the beginning."""
    d = state.setdefault("difficulty", {}).setdefault(item_id, {})
    if a.get("game"):
        level = int(a.get("level", 1)) - 1
        d["level"] = min(3, level + 1) if a.get("hit") else level
    elif a.get("tempo") is not None:
        d["tempo"] = round(min(1.0, a["tempo"] + (0.15 if a.get("perfect") else 0)), 2)
    return d


def recent_sessions(state, n=3):
    """The last few lessons in a line each, for the planner."""
    out = []
    for s in state.get("sessions", [])[-n:]:
        rs = s.get("results") or []
        out.append({"date": s["date"], "xp": s["xp"], "results": [f"{r['id']}: {r['result']} ({r['hits']}/{r['tries']})" for r in rs]})
    return out
