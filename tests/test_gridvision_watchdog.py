import sys
from pathlib import Path
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import Mock, patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import gridvision_watchdog as w

NOW = datetime(2026, 12, 26, 18, 0, tzinfo=timezone.utc).timestamp()
SITR = next(m for m in w.MODULES if m.name == "SITR")


def ts(minutes):
    return datetime.fromtimestamp(NOW - minutes * 60, timezone.utc).isoformat()


def run(id, minutes, conclusion="success", status="completed", actor="ecastilloluengo", event="schedule"):
    return {"id": id, "created_at": ts(minutes + 1), "updated_at": ts(minutes),
            "status": status, "conclusion": conclusion, "event": event, "actor": {"login": actor}}


class Decisions(unittest.TestCase):
    def test_recent_success(self):
        self.assertEqual(w.decision(SITR, [run(1, 10)], {}, NOW)[0], "healthy")

    def test_stale_success(self):
        self.assertEqual(w.decision(SITR, [run(1, 31)], {}, NOW)[0], "dispatch")

    def test_missing_runs(self):
        self.assertEqual(w.decision(SITR, [], {}, NOW)[0], "dispatch")

    def test_queued(self):
        self.assertEqual(w.decision(SITR, [run(2, 2, None, "queued"), run(1, 90)], {}, NOW)[0], "wait")

    def test_in_progress(self):
        self.assertEqual(w.decision(SITR, [run(2, 20, None, "in_progress")], {}, NOW)[0], "wait")

    def test_waiting(self):
        self.assertEqual(w.decision(SITR, [run(2, 20, None, "waiting")], {}, NOW)[0], "wait")

    def test_stuck(self):
        self.assertEqual(w.decision(SITR, [run(2, 60, None, "queued")], {}, NOW)[0], "blocked")

    def test_cooldown(self):
        record = {"baseline": "1:1", "requests": [NOW-60]}
        self.assertEqual(w.decision(SITR, [run(1, 90)], record, NOW)[0], "wait")

    def test_unconfirmed_attempts_exhaust(self):
        record = {"baseline": "1:1", "requests": [NOW-2400, NOW-900]}
        self.assertEqual(w.decision(SITR, [run(1, 90)], record, NOW)[0], "exhausted")

    def test_second_attempt_before_alert(self):
        record = {"baseline": "1:1", "requests": [NOW-2400]}
        self.assertEqual(w.decision(SITR, [run(1, 90)], record, NOW)[0], "dispatch")

    def test_double_count_avoided(self):
        record = {"baseline": "1:1", "requests": [NOW-2400]}
        runs = [run(2, 15, "failure", actor=w.BOT, event="workflow_dispatch"), run(1, 90)]
        self.assertEqual(w.decision(SITR, runs, record, NOW)[0], "dispatch")

    def test_bot_runs_recover_missing_artifact(self):
        runs = [run(3, 15, "failure", actor=w.BOT, event="workflow_dispatch"),
                run(2, 45, "timed_out", actor=w.BOT, event="workflow_dispatch"), run(1, 90)]
        self.assertEqual(w.decision(SITR, runs, {}, NOW)[0], "exhausted")

    def test_frequent_normal_failures_do_not_mask_exhaustion(self):
        record = {"baseline": "1:1", "requests": [NOW-2400, NOW-900]}
        self.assertEqual(w.decision(SITR, [run(3, 1, "failure"), run(1, 90)], record, NOW)[0], "exhausted")

    def test_ordinary_scheduled_failures_count_as_attempts(self):
        runs = [run(3, 1, "failure"), run(2, 20, "failure"), run(1, 90)]
        self.assertEqual(w.decision(SITR, runs, {}, NOW)[0], "exhausted")

    def test_recovery_resets_budget(self):
        record = {"baseline": "1:1", "requests": [NOW-2400, NOW-900]}
        self.assertEqual(w.decision(SITR, [run(2, 2), run(1, 90)], record, NOW)[0], "healthy")
        self.assertEqual(record["requests"], [])
        self.assertEqual(record["baseline"], "2:1")

    def test_old_failed_runs_not_counted_after_success(self):
        runs = [run(3, 35), run(2, 45, "failure", actor=w.BOT, event="workflow_dispatch"),
                run(1, 90, "failure", actor=w.BOT, event="workflow_dispatch")]
        self.assertEqual(w.decision(SITR, runs, {}, NOW)[0], "dispatch")

    def test_vulcano_has_longer_threshold(self):
        m = next(m for m in w.MODULES if m.name == "VULCANO")
        self.assertEqual(w.decision(m, [run(1, 200)], {}, NOW)[0], "healthy")

class Supervisor(unittest.TestCase):
    def invoke(self, runs, existing=(), config="active", dispatch_error=None, state=None):
        api = Mock()
        api.repo = "owner/repo"
        api.runs.return_value = runs
        api.issues.return_value = existing

        def request(path, method="GET", data=None):
            if method == "GET":
                return {"state": config}
            if path.endswith("/dispatches") and dispatch_error:
                raise dispatch_error
            return {"number": 7}
        api.request.side_effect = request
        state = state or {"version": 1, "modules": {}}
        with tempfile.TemporaryDirectory() as folder, patch.object(w, "MODULES", (SITR,)):
            dest = Path(folder) / "estado.json"
            w.supervise(api, state, dest, NOW)
            self.assertTrue(dest.is_file())
        return api, state

    def test_dispatch_normal_workflow_only(self):
        api, state = self.invoke([run(1, 90)])
        api.request.assert_any_call(f"actions/workflows/{SITR.workflow}/dispatches", "POST", {"ref":"main"})
        self.assertEqual(len(state["modules"]["SITR"]["requests"]), 1)

    def test_api_error_records_attempt_without_issue(self):
        api, state = self.invoke([run(1, 90)], dispatch_error=HTTPError("x", 503, "unavailable", {}, None))
        self.assertEqual(len(state["modules"]["SITR"]["requests"]), 1)
        self.assertFalse(any(c.args[0] == "issues" for c in api.request.call_args_list))

    def test_disabled_remains_disabled(self):
        api, _ = self.invoke([run(1, 90)], config="disabled_manually")
        self.assertFalse(any(c.args[0].endswith("/dispatches") for c in api.request.call_args_list))
        self.assertTrue(any(c.args[0] == "issues" for c in api.request.call_args_list))

    def test_exhausted_opens_one_issue(self):
        state = {"version":1, "modules":{"SITR":{"baseline":"1:1","requests":[NOW-2400,NOW-900]}}}
        api, _ = self.invoke([run(1, 90)], state=state)
        self.assertEqual([c.args[0] for c in api.request.call_args_list], ["issues"])

    def test_existing_issue_not_duplicated(self):
        state = {"version":1, "modules":{"SITR":{"baseline":"1:1","requests":[NOW-2400,NOW-900]}}}
        existing = [{"number":7,"title":w.issue_title(SITR),"user":{"login":w.BOT}}]
        api, _ = self.invoke([run(1, 90)], existing=existing, state=state)
        api.request.assert_not_called()

    def test_recovery_closes_only_bot_issue(self):
        existing = [{"number":6,"title":w.issue_title(SITR),"user":{"login":"someone"}},
                    {"number":7,"title":w.issue_title(SITR),"user":{"login":w.BOT}}]
        api, _ = self.invoke([run(1, 10)], existing=existing)
        api.request.assert_called_once_with("issues/7", "PATCH", {"state":"closed","state_reason":"completed"})

    def test_queued_no_dispatch(self):
        api, _ = self.invoke([run(2, 2, None, "queued"), run(1,90)])
        api.request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
