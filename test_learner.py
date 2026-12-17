import json, tempfile, unittest
from pathlib import Path
import learner


def lesson(tmp, session, profile):
    d = Path(tmp) / f"lesson-{session}"
    d.mkdir()
    (d / "profile.json").write_text(json.dumps(profile))


class Learner(unittest.TestCase):
    def test_reads_every_lesson_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            lesson(tmp, "20260101000000", {"range": {"low": 41, "high": 65}, "matches": [
                {"note": "C3", "median_cents_off": 188, "wobble_cents": 8}, {"note": "A#2", "median_cents_off": 8, "wobble_cents": 7}]})
            lesson(tmp, "20260102000000", {"notes": [{"note": "B2", "guide": {"landed": True, "seconds": 3}, "memory": {"hit": True, "cents_off": 2}}]})
            lesson(tmp, "20260103000000", {"cold": [{"note": "E3", "tries": [
                {"heard": True, "cents_off": -47, "start_cents": -57, "end_cents": -39, "wobble": 9, "hit": False},
                {"heard": False}, {"heard": True, "cents_off": -3, "hit": True}]}]})
            p = learner.build(tmp)
        self.assertEqual(p["notes"]["E3"]["first_try_hit_rate"], 0.0)
        self.assertEqual(p["notes"]["E3"]["unheard"], 1)
        self.assertEqual(p["notes"]["E3"]["latest_cents"], -3)
        self.assertEqual(p["notes"]["C3"]["first_try_hit_rate"], 0.0)
        self.assertIn("B2", p["start_with"]["easiest_notes"])
        self.assertIn("E3", p["start_with"]["hardest_notes"])

    def test_names_the_recurring_mistakes(self):
        evs = [{"session": "s", "task": "recall", "note": n, "cents": c, "hit": abs(c) <= 35, "first_try": True, "wobble": 8}
               for n, c in [(60, -30), (61, -28), (62, -25), (63, -27), (45, 20), (46, 22), (47, 18)]]
        harm = [{"session": "s", "interval": "fifth", "with": {"on_your_note": 30, "on_the_other_note": 0, "median_cents_off": -40},
                 "alone": {"on_your_note": 70, "on_the_other_note": 0, "median_cents_off": -20}},
                {"session": "s", "interval": "third", "with": {"on_your_note": 70, "on_the_other_note": 0, "median_cents_off": -20},
                 "alone": {"on_your_note": 90, "on_the_other_note": 0, "median_cents_off": -10}}]
        p = learner.summarise(evs, harm, {"low": 45, "high": 63})
        text = " | ".join(p["weaknesses"] + p["strengths"])
        for expected in ("flat by about", "sharp by about", "less steady when the other note", "thirds are easier",
                         "holds a note very steadily", "does not get pulled"):
            self.assertIn(expected, text)
        self.assertEqual(p["start_with"]["easiest_interval"], "third")

    def test_empty_history_is_safe(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(learner.for_coach(learner.build(tmp)), "No history yet.")


if __name__ == "__main__":
    unittest.main()
