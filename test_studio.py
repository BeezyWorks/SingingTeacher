import json, tempfile, unittest
from datetime import date
from pathlib import Path
import learner, studio

LP = {"notes": {"E3": {"first_try_hit_rate": 0.0, "latest_cents": -3, "typical_cents": -25, "tries": 2, "unheard": 0, "register": "middle"},
                "B3": {"first_try_hit_rate": 0.0, "latest_cents": 2, "typical_cents": -42, "tries": 6, "unheard": 3, "register": "high"},
                "A2": {"first_try_hit_rate": 1.0, "latest_cents": 13, "typical_cents": 13, "tries": 1, "unheard": 0, "register": "low"}},
      "start_with": {"easiest_notes": ["A2", "B2"], "hardest_notes": ["E3", "B3"], "easiest_interval": "third"},
      "overall": {"steadiness_wobble_cents": 8}}


class Studio(unittest.TestCase):
    def test_menu_starts_easy_and_explains_itself(self):
        m = studio.menu(LP, 51, {"low": 41, "high": 65}, studio.empty_state())
        ids = [i["id"] for i in m]
        for want in ("match-E3", "match-B3", "match-easy-A2", "steady-A2", "harmony-third", "harmony-fifth"):
            self.assertIn(want, ids)
        self.assertTrue(all(i["reason"] for i in m))
        self.assertEqual(next(i for i in m if i["id"] == "harmony-third")["params"]["root"], 47)

    def test_plan_only_keeps_real_exercises_in_the_coaches_order(self):
        m = studio.menu(LP, 51, {"low": 41, "high": 65}, studio.empty_state())
        raw = {"items": [{"id": "steady-A2", "note": "a calm one first"}, {"id": "made-up", "note": "x"}, {"id": "match-E3", "note": "now the hard one"},
                         {"id": "steady-A2", "note": "again"}]}
        plan = studio.validate_plan(raw, m)
        self.assertEqual([p["id"] for p in plan], ["steady-A2", "match-E3"])
        self.assertIsNone(studio.validate_plan({"items": [{"id": "nope"}]}, m))
        self.assertIsNone(studio.validate_plan(None, m))

    def test_fallback_plan_fits_the_time_and_leads_with_the_easy_note(self):
        plan = studio.fallback_plan(studio.menu(LP, 51, {"low": 41, "high": 65}, studio.empty_state()), 25)
        self.assertTrue(plan[0]["id"].startswith("match-easy"))
        self.assertLessEqual(sum(p["minutes"] for p in plan), 25)

    def test_xp_levels_and_streak(self):
        st = studio.empty_state()
        self.assertEqual(studio.apply_attempt(st, {"type": "match", "hit": True, "first_try": True}), ("pitch", 10))
        self.assertEqual(studio.apply_attempt(st, {"type": "harmony", "stage": "low", "hit": True}), ("harmony", 12))
        self.assertEqual(st["xp"], 22)
        self.assertEqual(studio.level_of(0), 1)
        self.assertEqual(studio.level_of(60), 2)
        studio.finish_session(st, "s1", 5, 22, 0.1, date(2026, 12, 1))
        studio.finish_session(st, "s2", 5, 10, 0.1, date(2026, 12, 2))
        studio.finish_session(st, "s3", 5, 10, 0.1, date(2026, 12, 2))
        self.assertEqual(st["streak"]["days"], 2)
        studio.finish_session(st, "s4", 5, 10, 0.1, date(2026, 12, 5))
        self.assertEqual(st["streak"]["days"], 1)
        self.assertEqual(studio.month_spend(st, date(2026, 12, 20)), 0.4)

    def test_cost_reads_both_billing_shapes(self):
        self.assertEqual(studio.cost_of({"cost": 0.02}), 0.02)
        self.assertEqual(studio.cost_of({"cost": 0, "cost_details": {"upstream_inference_cost": 0.006}}), 0.006)
        self.assertEqual(studio.cost_of(None), 0)

    def test_attempts_feed_the_learner_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "studio-attempts.jsonl").write_text("\n".join(json.dumps(a) for a in [
                {"session": "s", "type": "match", "note": 52, "cents": -47, "hit": False, "first_try": True, "heard": True, "start": -57, "end": -39, "wobble": 9},
                {"session": "s", "type": "match", "note": 52, "cents": -3, "hit": True, "first_try": False, "heard": True},
                {"session": "s", "type": "harmony", "stage": "low", "interval": "third", "note": 51, "low": 47, "on_your_note": 80, "pulled": 0, "cents": -10}]))
            p = learner.build(tmp)
        self.assertEqual(p["notes"]["E3"]["first_try_hit_rate"], 0.0)
        self.assertEqual(p["notes"]["E3"]["latest_cents"], -3)
        self.assertEqual(p["harmony"]["third"]["alone"]["on_your_note_pct"], 80)


class TestAdapting(unittest.TestCase):
    def test_game_level_is_remembered(self):
        st = studio.empty_state()
        self.assertEqual(studio.record_difficulty(st, "game-x", {"game": True, "level": 2, "hit": True})["level"], 2)   # cleared level 2: start level 3
        self.assertEqual(studio.record_difficulty(st, "game-x", {"game": True, "level": 3, "hit": False})["level"], 2)  # missed level 3: stay on it
        self.assertEqual(studio.record_difficulty(st, "game-y", {"game": True, "level": 4, "hit": True})["level"], 3)   # never past the top

    def test_tempo_is_remembered_and_capped(self):
        st = studio.empty_state()
        self.assertEqual(studio.record_difficulty(st, "song-x-p1", {"tempo": 0.6, "hit": True, "perfect": True})["tempo"], 0.75)
        self.assertEqual(studio.record_difficulty(st, "song-x-p1", {"tempo": 0.95, "hit": True, "perfect": True})["tempo"], 1.0)
        self.assertEqual(studio.record_difficulty(st, "song-x-p1", {"tempo": 0.7, "hit": False})["tempo"], 0.7)
        self.assertEqual(studio.record_difficulty(st, "song-x-p1", {"tempo": 0.7, "hit": True, "perfect": False})["tempo"], 0.7)   # 6 of 8 does not speed it up

    def test_menu_starts_where_you_left_off(self):
        st = studio.empty_state(); st["difficulty"] = {"game-intro": {"level": 2}}
        lp = {"start_with": {"easiest_notes": ["A2"], "hardest_notes": []}, "notes": {}}
        item = next(i for i in studio.menu(lp, 51, {"low": 41, "high": 65}, st) if i["id"] == "game-intro")
        self.assertEqual(item["params"]["start_level"], 2)

    def test_recent_sessions_for_the_planner(self):
        st = studio.empty_state()
        studio.finish_session(st, "s1", 1, 5, 0.1, results=[{"id": "match-E3", "result": "missed", "hits": 0, "tries": 4}])
        self.assertEqual(studio.recent_sessions(st)[0]["results"], ["match-E3: missed (0/4)"])


class TestNoDurations(unittest.TestCase):
    def test_made_up_times_are_replaced(self):
        items = [{"id": "a", "reason": "line two of the tune"}]
        for said in ("Spend nine minutes making line two feel familiar.", "Take ten minutes on this.", "Work on it for 5 mins.", "Give it a few minutes for a while"):
            plan = studio.validate_plan({"items": [{"id": "a", "note": said}]}, items)
            self.assertEqual(plan[0]["coach_note"], "line two of the tune", said)

    def test_ordinary_notes_survive(self):
        items = [{"id": "a", "reason": "r"}]
        plan = studio.validate_plan({"items": [{"id": "a", "note": "You nailed line one twice, so line two is next."}]}, items)
        self.assertEqual(plan[0]["coach_note"], "You nailed line one twice, so line two is next.")


if __name__ == "__main__":
    unittest.main()
