"""The engine routes with an engine the test supplies."""

import os
import threading
import unittest
import uuid
from unittest import mock

from smoosense.app import SmooSenseApp
from smoosense.engines import Action, Call, Engine, Example, Field


class EnginesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.calls: list[Call] = []
        self.release = threading.Event()
        self.release.set()

        def run(call: Call) -> dict:
            self.calls.append(call)
            self.release.wait(5)
            if call.action == "fail":
                raise ValueError("no such table")
            return {"plan": f"scan {call.table}\nproject", "args": call.args}

        self.engine = Engine(
            name="toy",
            label="Toy",
            docs="https://example.test/sql",
            actions=[
                Action(name="explain", label="Explain"),
                Action(
                    name="append",
                    label="Append",
                    writes=True,
                    fields=[Field(name="destination", label="Destination", type="table")],
                ),
                Action(
                    name="render",
                    label="Render",
                    sql=None,
                    fields=[
                        Field(name="scene", label="Scene", type="row", options="SELECT 1 AS id"),
                        Field(name="seconds", label="Seconds", type="number"),
                    ],
                ),
                Action(name="fail", label="Fail"),
                Action(name="run", label="Run", sql="script", writes=True),
            ],
            run=run,
            functions=lambda: [{"name": "upper", "signature": "upper(text)", "description": ""}],
            examples=[Example(label="All rows", sql="SELECT 1")],
        )
        self.app = SmooSenseApp(engines=[self.engine]).create_app()
        self.app.testing = True
        self.http = self.app.test_client()

    def wait(self, run: str) -> dict:
        self.engine._runs[run]["future"].exception(5)
        return self.http.get(f"/api/engines/toy/runs/{run}").json

    def test_describes_engines(self) -> None:
        (engine,) = self.http.get("/api/engines").json
        self.assertEqual(
            (engine["name"], engine["label"], engine["docs"], engine["functions"]),
            ("toy", "Toy", "https://example.test/sql", True),
        )
        self.assertEqual(
            [a["name"] for a in engine["actions"]],
            ["explain", "append", "render", "fail", "run"],
        )
        self.assertEqual(
            [a["sql"] for a in engine["actions"]], ["select", "select", None, "select", "script"]
        )
        self.assertEqual(engine["actions"][2]["fields"][0]["options"], "SELECT 1 AS id")
        self.assertEqual(engine["examples"], [{"label": "All rows", "sql": "SELECT 1"}])
        self.assertEqual(self.http.get("/api/engines/toy/functions").json[0]["name"], "upper")
        self.assertEqual(self.http.get("/api/engines/none/functions").status_code, 404)

    def test_runs(self) -> None:
        run = str(uuid.uuid4())
        url = f"/api/engines/toy/runs/{run}"
        body = {
            "action": "explain",
            "sql": "SELECT 1",
            "table": "demo/images",
            "namespace": "demo",
        }
        self.assertEqual(self.http.get(url).status_code, 404)

        self.release.clear()
        self.assertEqual(self.http.post(url, json=body).status_code, 202)
        self.assertEqual(self.http.get(url).json["status"], "RUNNING")
        # The same submission names the same run. A different one is refused.
        self.assertEqual(self.http.post(url, json=body).status_code, 202)
        self.assertEqual(self.http.post(url, json={**body, "sql": "SELECT 2"}).status_code, 409)
        self.release.set()

        done = self.wait(run)
        self.assertEqual(done["status"], "SUCCEEDED")
        self.assertEqual(done["output"], {"plan": "scan demo/images\nproject", "args": {}})
        self.assertGreaterEqual(done["end_ms"], done["start_ms"])
        self.assertEqual(
            self.calls,
            [
                Call(
                    action="explain",
                    id=run,
                    table="demo/images",
                    namespace="demo",
                    sql="SELECT 1",
                    args={},
                )
            ],
        )

        program = str(uuid.uuid4())
        args = {"scene": {"id": 1}, "seconds": 2.5}
        self.http.post(f"/api/engines/toy/runs/{program}", json={"action": "render", "args": args})
        self.assertEqual(self.wait(program)["output"]["args"], args)

        failed = str(uuid.uuid4())
        self.http.post(
            f"/api/engines/toy/runs/{failed}", json={"action": "fail", "sql": "SELECT 1"}
        )
        self.assertEqual(
            {k: self.wait(failed).get(k) for k in ("status", "error")},
            {"status": "FAILED", "error": "ValueError: no such table"},
        )

    def test_a_script_action_takes_any_statements(self) -> None:
        # A script is in the engine's dialect, so only the engine parses it.
        script = "CREATE TEMP TABLE t AS SELECT 1;\nREFRESH MATERIALIZED VIEW v;\nSELECT * FROM t"
        run = str(uuid.uuid4())
        submitted = self.http.post(
            f"/api/engines/toy/runs/{run}", json={"action": "run", "sql": script}
        )
        self.assertEqual(submitted.status_code, 202, submitted.json)
        self.assertEqual(self.wait(run)["status"], "SUCCEEDED")
        self.assertEqual(self.calls[-1].sql, script)

    def test_rejects_invalid_submissions(self) -> None:
        url = f"/api/engines/toy/runs/{uuid.uuid4()}"
        for body in (
            {"action": "nothing", "sql": "SELECT 1"},
            {"action": "explain"},
            {"action": "explain", "sql": "SELECT 1; SELECT 2"},
            {"action": "explain", "sql": "DROP TABLE x"},
            {"action": "explain", "sql": "SELEC"},
            {"action": "run"},
            {"action": "run", "sql": ""},
            {"action": "explain", "sql": "SELECT 1", "args": {"extra": 1}},
            {"action": "append", "sql": "SELECT 1"},
            {"action": "append", "sql": "SELECT 1", "args": {"destination": ""}},
            {"action": "render", "sql": "SELECT 1", "args": {"scene": {"id": 1}, "seconds": 1}},
            {"action": "render", "args": {"scene": {}, "seconds": 1}},
            {"action": "render", "args": {"scene": {"id": 1}, "seconds": "1"}},
            {"action": "render", "args": {"scene": {"id": 1}, "seconds": float("inf")}},
        ):
            response = self.http.post(url, json=body)
            self.assertEqual(response.status_code, 400, body)
            self.assertTrue(response.json["error"], body)
        self.assertEqual(self.http.post(url, data="x").status_code, 415)
        self.assertEqual(self.calls, [])

    def test_sign_in_guards_runs_only(self) -> None:
        env = {
            "OIDC_ISSUER": "accounts.google.com",
            "OIDC_CLIENT_ID": "id",
            "OIDC_CLIENT_SECRET": "secret",
            "AUTH_SCOPE": "runs",
            "SMOOSENSE_API_TOKEN": "operator",
        }
        url = f"/api/engines/toy/runs/{uuid.uuid4()}"
        body = {"action": "explain", "sql": "SELECT 1"}
        with mock.patch.dict(os.environ, env):
            app = SmooSenseApp(engines=[self.engine]).create_app()
            http = app.test_client()
            self.assertEqual(http.get("/api/engines").status_code, 200)
            self.assertEqual(http.get("/auth/me").json, {"authenticated": False, "enabled": True})
            self.assertEqual(http.post(url, json=body).status_code, 401)
            self.assertEqual(http.get(url).status_code, 401)
            wrong = {"Authorization": "Bearer other"}
            self.assertEqual(http.post(url, json=body, headers=wrong).status_code, 401)
            operator = {"Authorization": "Bearer operator"}
            self.assertEqual(http.post(url, json=body, headers=operator).status_code, 202)
            self.assertEqual(http.get(url, headers=operator).status_code, 200)

            with http.session_transaction() as session:
                session["user"] = {"email": "someone@example.test"}
            other = f"/api/engines/toy/runs/{uuid.uuid4()}"
            # A signed-in browser must post from the viewer's own origin.
            self.assertEqual(http.post(other, json=body).status_code, 403)
            origin = {"Origin": "http://localhost"}
            self.assertEqual(http.post(other, json=body, headers=origin).status_code, 202)
            self.assertEqual(http.get(other).status_code, 200)


if __name__ == "__main__":
    unittest.main()
