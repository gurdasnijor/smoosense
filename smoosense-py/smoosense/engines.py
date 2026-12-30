"""Engines for the Query tab besides DuckDB, supplied by the host application.

An engine offers actions. An action takes the editor's SELECT, as planning or appending
it would, takes whatever statements the editor holds, as running a script would, or is a
program with inputs of its own. Each call is a run: it continues on a worker thread after
its request returns, and its Future is the run's state, so a restart forgets runs in flight.
"""

import logging
import math
import time
from collections.abc import Callable, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Literal

import duckdb
from flask import Blueprint, Response, abort, jsonify, request
from pydantic import BaseModel

from smoosense.handlers.auth import requires_run_auth

logger = logging.getLogger(__name__)

MAX_SQL = 100_000


class Field(BaseModel):
    """An input of an action besides the SQL.

    A ``table`` is one of the tables of the namespace the editor is in. A ``row`` is one
    row of ``options``, a DuckDB query in which ``{namespace}`` stands for that namespace.
    The row reaches the engine as an object keyed by column.
    """

    name: str
    label: str
    type: Literal["text", "number", "table", "row"] = "text"
    options: str | None = None


class Action(BaseModel):
    name: str
    label: str
    description: str = ""
    # What the action takes from the editor: one SELECT, any statements the engine runs, or
    # nothing.
    sql: Literal["select", "script"] | None = "select"
    fields: list[Field] = []
    # The viewer asks before a write and rereads the tables after it.
    writes: bool = False


class Example(BaseModel):
    label: str
    sql: str


@dataclass(frozen=True)
class Call:
    """One run of an action."""

    action: str
    # Stable across resubmissions of the same run.
    id: str
    # The table the editor is open on, as ``<namespace>/<table>``. None on the Query page.
    table: str | None
    # The namespace the editor is in: the open table's, or the one chosen on the Query page.
    namespace: str | None
    sql: str | None
    args: dict[str, Any]


@dataclass
class Engine:
    """A SQL engine and the programs it runs.

    Args:
        name: Identifier used in URLs.
        label: Name shown in the Query tab.
        actions: What the engine offers.
        run: Performs a call and returns a JSON object. ``column_names`` with ``rows`` is
            shown as a table, ``tablePath`` as a link to that table, a multi-line string as
            text and anything else as JSON. An exception fails the run with its message.
        functions: Completions for the editor, as ``{"name", "signature", "description"}``.
        examples: Statements the editor can load.
        docs: Link to the engine's SQL reference.
        starter: A first statement, in which ``{table}`` stands for the open table's name.
        workers: How many runs may be in flight.
    """

    name: str
    label: str
    actions: Sequence[Action]
    run: Callable[[Call], Any]
    functions: Callable[[], list[dict[str, Any]]] | None = None
    examples: Sequence[Example] = ()
    docs: str | None = None
    starter: str | None = None
    workers: int = 4
    _runs: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "label": self.label,
            "docs": self.docs,
            "starter": self.starter,
            "actions": [action.model_dump() for action in self.actions],
            "examples": [example.model_dump() for example in self.examples],
            "functions": self.functions is not None,
        }


def check(action: Action, body: dict[str, Any]) -> str | None:
    """Why a submission cannot run, or None."""
    sql = body.get("sql")
    if action.sql:
        if not isinstance(sql, str) or not 0 < len(sql) <= MAX_SQL:
            return f"Enter SQL of up to {MAX_SQL:,} characters."
        # A script is in the engine's dialect, which only the engine parses.
        if action.sql == "select":
            # Syntax only. The engine plans and runs the statement.
            try:
                statements = duckdb.extract_statements(sql)
            except duckdb.Error as exc:
                return str(exc)
            if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
                return "Enter a single SELECT query."
    elif sql is not None:
        return f"{action.label} takes no SQL."
    args = body.get("args", {})
    if not isinstance(args, dict) or set(args) != {f.name for f in action.fields}:
        return f"{action.label} takes {', '.join(f.label for f in action.fields) or 'no inputs'}."
    for f in action.fields:
        value = args[f.name]
        valid = {
            "text": isinstance(value, str) and bool(value.strip()),
            "table": isinstance(value, str) and bool(value.strip()),
            "number": type(value) in (int, float) and math.isfinite(value),
            "row": isinstance(value, dict) and bool(value),
        }[f.type]
        if not valid:
            return f"{f.label} is missing or invalid."
    return None


def engines_blueprint(
    engines: Sequence[Engine], on_write: Callable[[], None] | None = None
) -> Blueprint:
    """Routes for the engines. ``on_write`` runs when a writing action has succeeded."""
    bp = Blueprint("engines", __name__)
    by_name = {engine.name: engine for engine in engines}
    pools = {engine.name: ThreadPoolExecutor(engine.workers, engine.name) for engine in engines}

    def engine(name: str) -> Engine:
        if name not in by_name:
            abort(404)
        return by_name[name]

    @bp.get("/api/engines")
    def listing() -> Response:
        return jsonify([e.describe() for e in engines])

    @bp.get("/api/engines/<name>/functions")
    def functions(name: str) -> Response:
        source = engine(name).functions
        return jsonify(source() if source else [])

    @bp.post("/api/engines/<name>/runs/<uuid:run>")
    @requires_run_auth
    def submit(name: str, run: Any) -> tuple[Response, int]:
        target = engine(name)
        body = request.get_json()
        if not isinstance(body, dict):
            abort(400)
        action = next((a for a in target.actions if a.name == body.get("action")), None)
        if action is None:
            return jsonify(error="Unknown action."), 400
        if problem := check(action, body):
            return jsonify(error=problem), 400
        table = body.get("table")
        namespace = body.get("namespace")
        spec = {
            "action": action.name,
            "table": table if isinstance(table, str) else None,
            "namespace": namespace if isinstance(namespace, str) else None,
            "sql": body.get("sql"),
            "args": body.get("args", {}),
        }
        fresh: dict[str, Any] = {"spec": spec, "start_ms": int(time.time() * 1000)}
        # A repeated submission returns the run it named. Only the first starts the work.
        saved = target._runs.setdefault(str(run), fresh)
        if saved["spec"] != spec:
            abort(409)
        if saved is fresh:

            def finished(future: Future[Any]) -> None:
                fresh["end_ms"] = int(time.time() * 1000)
                if failure := future.exception():
                    logger.error("%s %s %s failed", name, action.name, run, exc_info=failure)
                elif action.writes and on_write:
                    on_write()

            fresh["future"] = pools[name].submit(target.run, Call(id=str(run), **spec))
            fresh["future"].add_done_callback(finished)
        return jsonify(id=str(run)), 202

    @bp.get("/api/engines/<name>/runs/<uuid:run>")
    @requires_run_auth
    def status(name: str, run: Any) -> Response:
        saved = engine(name)._runs.get(str(run))
        if saved is None:
            abort(404)
        future: Future[Any] = saved["future"]
        result = {"status": "RUNNING", "start_ms": saved["start_ms"], **saved["spec"]}
        if future.done():
            failure = future.exception()
            result["status"] = "FAILED" if failure else "SUCCEEDED"
            result["end_ms"] = saved.get("end_ms")
            if failure:
                result["error"] = f"{type(failure).__name__}: {failure}"[:4000]
            else:
                result["output"] = future.result()
        return jsonify(result)

    return bp
