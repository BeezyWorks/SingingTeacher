"""Builds a profile of the student from every lesson saved in results/: what is easy, what is hard, and the
mistakes that keep recurring. Pure functions over saved profiles, so it can be tested without a microphone."""
import json
import statistics
from pathlib import Path

NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
HIT = 35  # cents


def midi(name):
    return 12 * (int(name[-1]) + 1) + NAMES.index(name[:-1])


def name(m):
    return f"{NAMES[m % 12]}{m // 12 - 1}"


def med(values):
    values = [v for v in values if v is not None]
    return round(statistics.median(values)) if values else None


def events(profile, session):
    """One flat record per attempt at a single note, whatever lesson it came from."""
    out = []

    def add(task, note, cents, **kw):
        out.append({"session": session, "task": task, "note": midi(note), "cents": cents,
                    "hit": kw.pop("hit", cents is not None and abs(cents) <= HIT), **kw})

    for m in profile.get("matches", []):
        add("recall", m["note"], m.get("median_cents_off"), wobble=m.get("wobble_cents"), first_try=True)
    for n in profile.get("notes", []):
        if n.get("guide"):
            add("guided", n["note"], None, hit=n["guide"]["landed"], seconds=n["guide"].get("seconds"))
        if n.get("memory"):
            add("recall", n["note"], n["memory"]["cents_off"], first_try=True)
    for c in profile.get("cold", []):
        tries = c.get("tries") or [t for t in (c.get("memory"), c.get("retry")) if t]
        for i, t in enumerate(tries):
            if not t.get("heard", True):
                add("unheard", c["note"], None, hit=False, first_try=i == 0)
                continue
            add("recall", c["note"], t.get("cents_off"), wobble=t.get("wobble"), start=t.get("start_cents"),
                end=t.get("end_cents"), line=bool(t.get("line")), first_try=i == 0, hit=bool(t.get("hit")))
    return out


def harmonies(profile, session):
    return [{"session": session, "interval": h["interval"], "low": midi(h["low"]), "yours": midi(h["yours"]),
             "with": h.get("together"), "alone": h.get("alone"), "stage": h.get("stage")}
            for h in profile.get("harmony", [])]


def build(results_dir):
    evs, harm = [], []
    rng = None
    for path in sorted(Path(results_dir).glob("lesson-*/profile.json")):
        try:
            p = json.loads(path.read_text())
        except ValueError:
            continue
        session = path.parent.name[7:]
        evs += events(p, session)
        harm += harmonies(p, session)
        rng = p.get("range") or rng
    evs_s, harm_s = studio_events(Path(results_dir) / "studio-attempts.jsonl")
    return summarise(evs + evs_s, harm + harm_s, rng)


def studio_events(path):
    """Attempts made in the coach app, in the same shape as the old lessons."""
    evs, harm = [], []
    if not Path(path).exists():
        return evs, harm
    for line in Path(path).read_text().splitlines():
        try:
            a = json.loads(line)
        except ValueError:
            continue
        s = str(a.get("session", ""))
        if a["type"] == "match" and a.get("note") is not None:
            if not a.get("heard", True):
                evs.append({"session": s, "task": "unheard", "note": a["note"], "cents": None, "hit": False, "first_try": a.get("first_try", False)})
            else:
                evs.append({"session": s, "task": "recall", "note": a["note"], "cents": a.get("cents"), "hit": bool(a.get("hit")),
                            "first_try": a.get("first_try", False), "wobble": a.get("wobble"), "start": a.get("start"), "end": a.get("end"),
                            "line": bool(a.get("line"))})
        elif a["type"] in ("tune", "game") and not a.get("guide"):
            for n in a.get("notes", []):
                if n.get("heard") and n.get("cents") is not None:
                    evs.append({"session": s, "task": "recall", "note": n["midi"], "cents": n["cents"], "hit": bool(n.get("hit")), "first_try": False, "song": True})
        elif a["type"] == "harmony" and a.get("stage") in ("both", "low"):
            r = {"on_your_note": a["on_your_note"], "on_the_other_note": a.get("pulled", 0), "median_cents_off": a.get("cents")}
            harm.append({"session": s, "interval": a["interval"], "low": a.get("low"), "yours": a.get("note"),
                         "with" if a["stage"] == "both" else "alone": r})
    return evs, harm


def summarise(evs, harm, rng):
    recalls = [e for e in evs if e["task"] == "recall"]
    heard = [e for e in recalls if e["cents"] is not None]
    unheard = [e for e in evs if e["task"] == "unheard"]
    out = {"attempts": len(evs), "notes": {}, "strengths": [], "weaknesses": [], "start_with": {}}
    if not heard:
        return out
    low, high = (rng["low"], rng["high"]) if rng else (min(e["note"] for e in heard), max(e["note"] for e in heard))
    third = (high - low) / 3
    band = lambda n: "low" if n < low + third else "high" if n > high - third else "middle"

    per = {}
    for e in recalls + unheard:
        per.setdefault(e["note"], []).append(e)
    for n, es in sorted(per.items()):
        firsts = [e for e in es if e.get("first_try")]
        latest = [e["cents"] for e in es if e["cents"] is not None]
        out["notes"][name(n)] = {
            "first_try_hit_rate": round(sum(e["hit"] for e in firsts) / len(firsts), 2) if firsts else None,
            "typical_cents": med([e["cents"] for e in es]), "latest_cents": latest[-1] if latest else None,
            "tries": len(es), "unheard": sum(e["task"] == "unheard" for e in es), "register": band(n)}

    bias = med([e["cents"] for e in heard])
    starts = [(e["start"], e["end"]) for e in heard if e.get("start") is not None and e.get("end") is not None]
    scoops = [e - s for s, e in starts]
    first = [e for e in recalls if e.get("first_try")]
    out["overall"] = {
        "tendency_cents": bias,  # negative means flat
        "steadiness_wobble_cents": med([e.get("wobble") for e in heard]),
        "first_try_hit_rate": round(sum(e["hit"] for e in first) / len(first), 2) if first else None,
        "unheard_rate": round(len(unheard) / max(1, len(unheard) + len(recalls)), 2),
        "starts_flat_then_corrects": round(sum(1 for d in scoops if d >= 20) / len(scoops), 2) if scoops else None,
        "typical_correction_cents": med(scoops)}
    out["by_register"] = {r: {"first_try_hit_rate": round(sum(e["hit"] for e in es) / len(es), 2), "tendency_cents": med([e["cents"] for e in es]), "n": len(es)}
                          for r in ("low", "middle", "high")
                          if (es := [e for e in first if band(e["note"]) == r])}
    guided = [e["seconds"] for e in evs if e["task"] == "guided" and e.get("seconds")]
    out["guide_landing_seconds"] = med(guided)

    # harmony
    hp = {}
    for h in harm:
        for kind in ("with", "alone"):
            r = h.get(kind)
            if r:
                hp.setdefault(h["interval"], {}).setdefault(kind, []).append(r)
    out["harmony"] = {iv: {k: {"on_your_note_pct": med([r["on_your_note"] for r in rs]),
                               "pulled_to_other_pct": med([r["on_the_other_note"] for r in rs]),
                               "tendency_cents": med([r["median_cents_off"] for r in rs]), "n": len(rs)}
                           for k, rs in d.items()} for iv, d in hp.items()}

    # what it all means
    S, W = out["strengths"], out["weaknesses"]
    o = out["overall"]
    if o["steadiness_wobble_cents"] is not None and o["steadiness_wobble_cents"] <= 12:
        S.append("holds a note very steadily once found")
    pulls = [v["pulled_to_other_pct"] for d in out["harmony"].values() for v in d.values() if v["pulled_to_other_pct"] is not None]
    if pulls and max(pulls) <= 5:
        S.append("does not get pulled onto the other voice in harmony")
    if o["tendency_cents"] is not None and o["tendency_cents"] <= -10:
        W.append(f"sings flat: typically {abs(o['tendency_cents'])} cents under")
    if o["starts_flat_then_corrects"] and o["starts_flat_then_corrects"] >= 0.4:
        W.append("starts the note too low and slides up to it (scooping)")
    if o["unheard_rate"] >= 0.15:
        W.append("often not picked up by the mic: sings too quietly or hesitates")
    for r, v in out["by_register"].items():
        if v["n"] >= 3 and v["tendency_cents"] is not None and abs(v["tendency_cents"]) >= 15:
            W.append(f"{'flat' if v['tendency_cents'] < 0 else 'sharp'} by about {abs(v['tendency_cents'])} cents on {r} notes")
        if v["n"] >= 3 and v["first_try_hit_rate"] >= 0.75:
            S.append(f"finds {r} notes reliably")
        if v["n"] >= 3 and v["first_try_hit_rate"] <= 0.4:
            W.append(f"struggles to find {r} notes first time")
    ivs = {iv: d["alone"]["on_your_note_pct"] for iv, d in out["harmony"].items() if d.get("alone") and d["alone"]["on_your_note_pct"] is not None}
    if len(ivs) > 1:
        best, worst = max(ivs, key=ivs.get), min(ivs, key=ivs.get)
        if ivs[best] - ivs[worst] >= 10:
            S.append(f"{best}s are easier than {worst}s")
            W.append(f"{worst}s are the harder harmony")
    drops = [(iv, d["with"]["on_your_note_pct"], d["alone"]["on_your_note_pct"]) for iv, d in out["harmony"].items()
             if d.get("with") and d.get("alone") and None not in (d["with"]["on_your_note_pct"], d["alone"]["on_your_note_pct"])]
    if drops and sum(a - w for _, w, a in drops) / len(drops) >= 15:
        W.append("less steady when the other note sounds at the same time than when holding the part alone")
    easy = [n for n, v in out["notes"].items() if v["first_try_hit_rate"] == 1 and v["unheard"] == 0 and v["latest_cents"] is not None and abs(v["latest_cents"]) <= 20]
    hard = [n for n, v in out["notes"].items() if v["first_try_hit_rate"] == 0 or v["unheard"] >= 2]
    out["start_with"] = {"easiest_notes": easy, "hardest_notes": hard,
                         "easiest_interval": max(ivs, key=ivs.get) if ivs else None}
    return out


def for_coach(profile):
    """A few lines the coach can read at a glance."""
    if not profile.get("overall"):
        return "No history yet."
    o = profile["overall"]
    lines = [f"Overall {o['tendency_cents']:+d} cents (negative is flat); steadiness wobble {o['steadiness_wobble_cents']} cents; "
             f"first-try hit rate {int((o['first_try_hit_rate'] or 0) * 100)}%."]
    lines += ["Strengths: " + "; ".join(profile["strengths"])] if profile["strengths"] else []
    lines += ["Recurring problems: " + "; ".join(profile["weaknesses"])] if profile["weaknesses"] else []
    sw = profile["start_with"]
    if sw.get("easiest_notes"):
        lines.append("Easiest notes: " + ", ".join(sw["easiest_notes"]) + ".")
    if sw.get("hardest_notes"):
        lines.append("Hardest notes: " + ", ".join(sw["hardest_notes"]) + ".")
    return " ".join(lines)
