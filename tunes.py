"""Tunes for practice: build a note list from a MIDI file, fit it to a voice, and hand it to the coach.
The MIDI files live in tunes/ (ignored by git); the built JSON sits beside them."""
import json
from pathlib import Path

import learner
from midi_tune import parse

CATALOG = {
    "scarborough-fair": {
        "title": "Scarborough Fair", "midi": "scarborough-fair.mid", "track": 1, "min_pitch": 60, "first_beat": 6,
        "phrases": [("Are you going to Scarborough Fair", 6, 12.5), ("Parsley, sage, rosemary and thyme", 12.5, 19),
                    ("Remember me to one who lives there", 19, 27), ("For she once was a true love of mine", 27, 37.5)],
        "focus": {"phrase": 1, "word": "thyme"},     # the last, held note of phrase 2
    },
    "flower-man": {
        "title": "Flower Man", "midi": "flower-man.mid", "track": 0, "min_pitch": 0, "first_beat": 64, "end_beat": 192,
        "auto": {"gap": 0.5, "min_notes": 4}, "focus": None, "parts": [1, 2],
    },
}


def auto_phrases(notes, gap, min_notes):
    """Split a melody into lines at rests of at least `gap` beats, never leaving a line shorter than `min_notes`."""
    lines, cur = [], []
    for i, n in enumerate(notes):
        cur.append(n)
        nxt = notes[i + 1] if i + 1 < len(notes) else None
        if nxt is None or (nxt["start"] - (n["start"] + n["dur"]) >= gap - 1e-6 and len(cur) >= min_notes):
            lines.append(cur); cur = []
    if len(lines) > 1 and len(lines[-1]) < min_notes:
        lines[-2] += lines.pop()
    return lines


def build(root, tune_id):
    c = CATALOG[tune_id]
    t = parse(str(Path(root) / "tunes" / c["midi"]))
    end = c.get("end_beat", 1e9)
    ns = [n for n in t["tracks"][c["track"]]["notes"] if n["midi"] >= c["min_pitch"] and c["first_beat"] - 1e-6 <= n["start"] < end]
    by = {}
    for n in ns:
        by.setdefault(round(n["start"], 3), []).append(n)
    mel = [max(v, key=lambda x: x["midi"]) for _, v in sorted(by.items())]
    if "auto" in c:
        groups = [(f"Line {k + 1}", g) for k, g in enumerate(auto_phrases(mel, **c["auto"]))]
    else:
        groups = [(label, [n for n in mel if a - 1e-6 <= n["start"] < b - 1e-6]) for label, a, b in c["phrases"]]
    phrases, notes = [], []
    for label, mine in groups:
        phrases.append({"label": label, "from": len(notes), "to": len(notes) + len(mine)})
        notes += [{"midi": n["midi"], "start": round(n["start"] - c["first_beat"], 3), "dur": round(n["dur"], 3)} for n in mine]
    f = c["focus"]
    out = {"id": tune_id, "title": c["title"], "bpm": t["bpm"], "notes": notes, "phrases": phrases,
           "focus": None if f is None else {"phrase": f["phrase"], "word": f["word"], "index": phrases[f["phrase"]]["to"] - 1},
           "parts": {t["tracks"][k].get("name", str(k)) + f" {k}": [{"midi": n["midi"], "start": round(n["start"] - c["first_beat"], 3), "dur": round(n["dur"], 3)}
                                                                   for n in t["tracks"][k]["notes"] if c["first_beat"] - 1e-6 <= n["start"] < end] for k in c.get("parts", [])}}
    (Path(root) / "tunes" / f"{tune_id}.json").write_text(json.dumps(out))
    return out


def load_all(root):
    out = []
    for tune_id in CATALOG:
        p = Path(root) / "tunes" / f"{tune_id}.json"
        if not p.exists() and (Path(root) / "tunes" / CATALOG[tune_id]["midi"]).exists():
            build(root, tune_id)
        if p.exists():
            out.append(json.loads(p.read_text()))
    return out


def fit(tune, low, high, easy=(), home=51):
    """The shift in semitones that keeps the whole tune inside the voice, preferring the one that puts the focus note on an
    easy note, then the one that sits nearest home. Falls back to the least overflow."""
    ms = [n["midi"] for n in tune["notes"]]
    focus = tune["notes"][tune["focus"]["index"]]["midi"] if tune.get("focus") else None
    mid = sorted(ms)[len(ms) // 2]
    def key(s):
        over = max(0, low - (min(ms) + s)) + max(0, (max(ms) + s) - high)
        return (over, 0 if focus is None or (focus + s) in easy else 1, abs(mid + s - home))
    return min(range(-30, 7), key=key)


def shifted(tune, shift):
    return [{**n, "midi": n["midi"] + shift} for n in tune["notes"]]


if __name__ == "__main__":
    import sys
    for tune_id in CATALOG:
        if (Path(sys.argv[1] if len(sys.argv) > 1 else ".") / "tunes" / CATALOG[tune_id]["midi"]).exists():
            t = build(sys.argv[1] if len(sys.argv) > 1 else ".", tune_id)
            print(tune_id, len(t["notes"]), "notes in", [p["to"] - p["from"] for p in t["phrases"]], "lines")
