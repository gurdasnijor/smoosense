"""Tabs besides the viewer's own, supplied by the host application.

A tab is a folder of static files whose ``index.js`` is a JavaScript module. The viewer
serves the folder, offers the tab on the namespaces that have its tables and loads the module
into a page of its own, under its navigation. The module's default export is a React component.
It is given the viewer's means of reading and running, so a tab holds no client of the routes
and no sign-in of its own, and it imports ``react`` and the viewer's components from
``smoosense/kit``, which the page supplies. ``statics/kit/index.d.ts`` types what it is given.
The viewer knows nothing else about what a tab does.
"""

from flask import Blueprint, Response, abort, jsonify, send_from_directory
from pydantic import BaseModel

from smoosense.handlers.auth import requires_auth
from smoosense.handlers.pages import serve_static_html


class Tab(BaseModel):
    """A page of the host application's, shown inside the viewer.

    Args:
        name: Identifier used in URLs.
        label: Name shown in the catalog and beside the logo.
        folder: Served at ``/tabs/<name>/``. Its ``index.js`` is the module.
        tables: The tab is offered on a namespace that has all of these, and on every
            namespace when there are none.
    """

    name: str
    label: str
    folder: str
    tables: list[str] = []


def tabs_blueprint(tabs: list[Tab]) -> Blueprint:
    bp = Blueprint("tabs", __name__)
    known = {tab.name: tab for tab in tabs}

    @bp.get("/api/tabs")
    def listing() -> Response:
        return jsonify([tab.model_dump(exclude={"folder"}) for tab in tabs])

    @bp.get("/Tab")
    @requires_auth
    def page() -> Response:
        return serve_static_html("Tab")

    @bp.get("/tabs/<name>/<path:path>")
    @requires_auth
    def file(name: str, path: str) -> Response:
        if name not in known:
            abort(404)
        return send_from_directory(known[name].folder, path)

    return bp
