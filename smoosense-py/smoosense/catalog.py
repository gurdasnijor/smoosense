"""Serve the tables of a Lance namespace catalog.

A table is addressed as ``<namespace>/<table>.lance``, the shape the Table and DB pages
already use for a Lance database on a file system, with the namespace as the database.

SQL runs in DuckDB over a copy of each table a query names. A blob column becomes a link
to its payload. The media route streams that payload from the table version the link pins.

Install the ``catalog`` extra to use this module.
"""

import logging
import re
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from io import BytesIO
from threading import Lock
from timeit import default_timer
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from flask import Blueprint, Response, abort, current_app, jsonify, request, send_file
from werkzeug.exceptions import RequestedRangeNotSatisfiable
from werkzeug.wrappers import Response as BaseResponse
from werkzeug.wsgi import FileWrapper

from smoosense.exceptions import InvalidInputException
from smoosense.handlers.auth import requires_auth_api
from smoosense.lance.models import ColumnInfo, IndexInfo, TableInfo, VersionInfo
from smoosense.utils.api import handle_api_errors, require_arg
from smoosense.utils.serialization import serialize

logger = logging.getLogger(__name__)

BLOB = "lance.blob.v2"
SUFFIX = ".lance"
# A link the catalog wrote for a blob: table, version, column and row id.
LINK = re.compile(r"/media/(.+)/(\d+)/([^/]+)/(\d+)\.bin")
QUOTED = re.compile(r"""['"]([^'"]+/[^'"/]+\.lance)['"]""")


def blob_columns(schema: pa.Schema) -> list[str]:
    return [f.name for f in schema if getattr(f.type, "extension_name", None) == BLOB]


class Catalog:
    """The tables of one Lance namespace client, queryable and playable.

    Args:
        client: A ``lance_namespace`` client, such as ``lance_namespace.connect("dir", ...)``.
        base_url: Origin for media links, such as ``https://viewer.example``. Defaults to the
            origin of each request.
        exclude: Namespaces to leave out.
        memory_limit: DuckDB's limit for the copied columns.
        threads: DuckDB's worker threads.
        max_rows: Largest result a query may return.
    """

    def __init__(
        self,
        client: Any,
        *,
        base_url: str | None = None,
        exclude: Iterable[str] = (),
        memory_limit: str = "256MB",
        threads: int = 2,
        max_rows: int = 10_000,
    ):
        self.client = client
        self.base_url = base_url.rstrip("/") if base_url else None
        self.exclude = frozenset(exclude)
        self.max_rows = max_rows
        self.db = duckdb.connect(
            config={
                "enable_external_access": False,
                "lock_configuration": True,
                "memory_limit": memory_limit,
                "threads": threads,
            }
        )
        self._loaded: dict[str, int] = {}
        self._write = Lock()
        self._pinned = lru_cache(maxsize=64)(self._open)
        self.media_type = lru_cache(maxsize=4096)(self._media_type)
        self.poster = lru_cache(maxsize=128)(self._poster)

    # Catalog

    def namespaces(self) -> list[str]:
        import lance_namespace as ln

        found = self.client.list_namespaces(ln.ListNamespacesRequest(id=[])).namespaces
        return sorted(name for name in found if name not in self.exclude)

    def tables(self, namespace: str) -> list[str]:
        import lance_namespace as ln

        self._check(namespace)
        return sorted(self.client.list_tables(ln.ListTablesRequest(id=namespace.split("/"))).tables)

    def _check(self, namespace: str) -> None:
        if namespace.split("/")[0] in self.exclude:
            raise FileNotFoundError(f"No namespace {namespace}")

    def _open(self, table: str, version: int | None = None) -> Any:
        import lance
        from lance_namespace import errors

        self._check(table)
        try:
            return lance.dataset(
                namespace_client=self.client, table_id=table.split("/"), version=version
            )
        except (
            errors.NamespaceNotFoundError,
            errors.TableNotFoundError,
            errors.TableVersionNotFoundError,
        ) as exc:
            raise FileNotFoundError(f"No table {table}") from exc

    def dataset(self, table: str, version: int | None = None) -> Any:
        """Open ``namespace/table``. A pinned version is kept open for later reads."""
        return self._open(table) if version is None else self._pinned(table, version)

    # SQL

    def load(self, table: str, *, refresh: bool = False) -> None:
        """Copy a table's current version into DuckDB as ``namespace/table.lance``."""
        if table in self._loaded and not refresh:
            return
        ds = self.dataset(table)
        if self._loaded.get(table) == ds.version:
            return
        blobs = blob_columns(ds.schema)
        plain = [name for name in ds.schema.names if name not in blobs]
        tab = ds.to_table(
            columns=plain + blobs, with_row_id=bool(blobs), blob_handling="blobs_descriptions"
        )
        for column in blobs:
            links = pc.binary_join_element_wise(
                pa.scalar(f"/media/{table}/{ds.version}/{column}/"),
                tab["_rowid"].cast(pa.string()),
                pa.scalar(".bin"),
                "",
            )
            links = pc.if_else(tab[column].is_valid(), links, pa.scalar(None, pa.string()))
            tab = tab.set_column(tab.schema.get_field_index(column), column, links)
        if blobs:
            tab = tab.drop_columns(["_rowid"])
        name = (table + SUFFIX).replace('"', '""')
        with self._write, self.db.cursor() as cursor:
            cursor.register("_incoming", tab)
            cursor.execute(f'CREATE OR REPLACE TABLE "{name}" AS FROM _incoming')
            cursor.unregister("_incoming")
            self._loaded[table] = ds.version

    def forget(self) -> None:
        """Reread each table the next time a query names it."""
        self._loaded.clear()

    def cursor(self, query: str, namespace: str | None = None) -> duckdb.DuckDBPyConnection:
        """A cursor with every catalog table the query names loaded.

        In a namespace, its tables also answer to their bare names, as views of this cursor alone.
        """
        cursor = self.db.cursor()
        try:
            names: Iterable[str] = cursor.get_table_names(query)
        except duckdb.BinderException:
            # A USING join binds before the tables exist.
            found: list[str] = QUOTED.findall(query)
            if namespace:
                words = set(re.findall(r"\w+", query))
                found += [name for name in self.tables(namespace) if name in words]
            names = found
        for name in names:
            if name.endswith(SUFFIX) and "/" in name:
                self.load(name.removesuffix(SUFFIX))
            elif namespace and "/" not in name:
                try:
                    self.load(f"{namespace}/{name}")
                except FileNotFoundError:
                    continue
                path = f"{namespace}/{name}{SUFFIX}".replace('"', '""')
                bare = name.replace('"', '""')
                cursor.execute(f'CREATE OR REPLACE TEMP VIEW "{bare}" AS FROM "{path}"')
        return cursor

    def query(self, sql: str, namespace: str | None = None) -> tuple[list[str], list[Any]]:
        with self.cursor(sql, namespace) as cursor:
            statements = cursor.extract_statements(sql)
            if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
                raise InvalidInputException("Enter a single SELECT query")
            cursor.execute(statements[0])
            rows = cursor.fetchmany(self.max_rows + 1)
            if len(rows) > self.max_rows:
                raise InvalidInputException(f"Limit results to {self.max_rows} rows")
            return [field[0] for field in cursor.description], rows

    # Media

    def _media_type(self, table: str, version: int, column: str, row: int) -> Any:
        """The image or video type of a blob, from the first bytes of its payload."""
        import filetype

        blob = self.dataset(table, version).take_blobs(column, ids=[row])[0]
        if blob is None:
            return None
        with blob:
            kind = filetype.guess(blob)
        return kind if kind and kind.mime.startswith(("image/", "video/")) else None

    def _poster(self, table: str, version: int, column: str, row: int) -> bytes:
        import av

        blobs = self.dataset(table, version).take_blobs(column, ids=[row])
        with blobs[0] as blob, av.open(blob, mode="r") as video:
            image = next(video.decode(video=0)).to_image()
        image.thumbnail((320, 320))
        out = BytesIO()
        image.save(out, format="JPEG")
        return out.getvalue()

    def typed(self, links: Iterable[str], origin: str) -> dict[str, str]:
        """Absolute URLs for blob links, ending in the extension of each payload."""

        def url(link: str) -> str:
            table, version, column, row = LINK.fullmatch(link).groups()  # type: ignore[union-attr]
            try:
                kind = self.media_type(table, int(version), column, int(row))
            except OSError:
                # An unavailable object should not prevent browsing the other rows.
                kind = None
            return origin + (link.removesuffix("bin") + kind.extension if kind else link)

        links = list(links)
        with ThreadPoolExecutor(6) as pool:
            return dict(zip(links, pool.map(url, links), strict=True))

    def resolve(self, rows: list[Any], origin: str) -> list[Any]:
        """Replace the blob links in a result. The viewer picks a renderer by extension."""
        found = {v for row in rows for v in row if isinstance(v, str) and LINK.fullmatch(v)}
        if not found:
            return rows
        urls = self.typed(found, origin)
        return [[urls.get(v, v) if isinstance(v, str) else v for v in row] for row in rows]


def parse(path: str) -> str:
    """``namespace/table`` from ``namespace/table.lance``."""
    if not path.endswith(SUFFIX) or "/" not in path:
        raise InvalidInputException(f"Expected <namespace>/<table>{SUFFIX}: {path}")
    return path.removesuffix(SUFFIX)


def catalog_blueprint(catalog: Catalog) -> Blueprint:
    bp = Blueprint("catalog", __name__)

    def origin() -> str:
        return catalog.base_url or request.host_url.rstrip("/")

    def table() -> str:
        return f"{require_arg('dbPath')}/{require_arg('tableName')}"

    @bp.before_app_request
    def refresh() -> None:
        # Opening a table shows its current version. Links already issued keep theirs.
        if request.endpoint == "pages.get_tabular_slice_dice":
            path = request.args.get("tablePath", "")
            if path.endswith(SUFFIX) and "/" in path:
                try:
                    catalog.load(path.removesuffix(SUFFIX), refresh=True)
                except (OSError, ValueError) as exc:
                    logger.warning("Could not load %s: %s", path, exc)

    @bp.get("/api/catalog")
    @requires_auth_api
    @handle_api_errors
    def overview() -> Response:
        names = catalog.namespaces()
        # One listing per namespace, all at once: the wait is the store's, not this process's.
        with ThreadPoolExecutor(min(32, len(names)) or 1) as pool:
            return jsonify(dict(zip(names, pool.map(catalog.tables, names), strict=True)))

    @bp.post("/api/query")
    @requires_auth_api
    @handle_api_errors
    def run_query() -> Response:
        start = default_timer()
        body = request.json or {}
        sql = body.get("query")
        if not sql:
            raise InvalidInputException("query is required in JSON body")
        columns: list[str] = []
        rows: list[Any] = []
        error = None
        try:
            columns, rows = catalog.query(sql, body.get("namespace"))
            rows = serialize(catalog.resolve(rows, origin()))
        except (duckdb.Error, InvalidInputException, OSError, ValueError) as exc:
            error = str(exc)
        return jsonify(
            status="error" if error else "success",
            column_names=columns,
            rows=rows,
            runtime=default_timer() - start,
            error=error,
        )

    @bp.get("/api/lance/list-tables")
    @requires_auth_api
    @handle_api_errors
    def list_tables() -> Response:
        namespace = require_arg("dbPath")

        def info(name: str) -> dict[str, Any]:
            try:
                ds = catalog.dataset(f"{namespace}/{name}")
            except (OSError, ValueError) as exc:
                logger.warning("Could not open %s/%s: %s", namespace, name, exc)
                return TableInfo(
                    name=name, cnt_rows=None, cnt_columns=None, cnt_versions=None, cnt_indices=None
                ).model_dump()
            return TableInfo(
                name=name,
                cnt_rows=ds.count_rows(),
                cnt_columns=len(ds.schema),
                cnt_versions=None,
                cnt_indices=None,
                version=ds.version,
                updated=int(ds.get_version()["timestamp"].timestamp()),
                media=bool(blob_columns(ds.schema)),
                columns=ds.schema.names,
            ).model_dump()

        names = catalog.tables(namespace)
        with ThreadPoolExecutor(6) as pool:
            return jsonify(list(pool.map(info, names)))

    @bp.get("/api/lance/list-versions")
    @requires_auth_api
    @handle_api_errors
    def list_versions() -> Response:
        versions = catalog.dataset(table()).versions()
        return jsonify(
            [
                VersionInfo(
                    version=v["version"],
                    timestamp=int(v["timestamp"].timestamp()),
                    total_rows=v["metadata"].get("total_rows"),
                    total_data_files=v["metadata"].get("total_data_files"),
                    rows_add=None,
                    rows_remove=None,
                ).model_dump()
                for v in reversed(versions)
            ]
        )

    @bp.get("/api/lance/list-indices")
    @requires_auth_api
    @handle_api_errors
    def list_indices() -> Response:
        return jsonify(
            [
                IndexInfo(
                    name=i.name,
                    index_type=i.index_type,
                    columns=i.field_names,
                    num_unindexed_rows=None,
                ).model_dump()
                for i in catalog.dataset(table()).describe_indices()
            ]
        )

    @bp.get("/api/lance/list-columns")
    @requires_auth_api
    @handle_api_errors
    def list_columns() -> Response:
        schema = catalog.dataset(table()).schema
        return jsonify([ColumnInfo(name=f.name, type=str(f.type)).model_dump() for f in schema])

    @bp.get("/api/get-file")
    @requires_auth_api
    @handle_api_errors
    def export() -> Response:
        """Download a table as Parquet, with a typed link for each blob."""
        name = parse(require_arg("path"))
        sql = f"""SELECT * FROM '{(name + SUFFIX).replace("'", "''")}'"""
        with catalog.cursor(sql) as cursor:
            tab = cursor.sql(sql).to_arrow_table()
        for i, field in enumerate(tab.schema):
            if not pa.types.is_string(field.type):
                continue
            values = tab[i].to_pylist()
            links = {v for v in values if v and LINK.fullmatch(v)}
            if links:
                urls = catalog.typed(links, origin())
                tab = tab.set_column(i, field.name, pa.array([urls.get(v, v) for v in values]))
        out = BytesIO()
        pq.write_table(tab, out)
        out.seek(0)
        return send_file(out, as_attachment=True, download_name=name.replace("/", ".") + ".parquet")

    @bp.get("/media/<path:table>/<int:version>/<column>/<int:row>.<ext>")
    @requires_auth_api
    def media(table: str, version: int, column: str, row: int, ext: str) -> BaseResponse:
        try:
            ds = catalog.dataset(table, version)
        except (OSError, ValueError):
            abort(404)
        if column not in blob_columns(ds.schema):
            abort(404)
        if ext == "bin":
            mime = "application/octet-stream"
        else:
            kind = catalog.media_type(table, version, column, row)
            if not kind or ext != kind.extension:
                abort(404)
            mime = kind.mime
        if request.args.get("poster") and mime.startswith("video/"):
            import av

            try:
                jpeg = catalog.poster(table, version, column, row)
            except (av.FFmpegError, StopIteration):
                abort(415)
            return Response(
                jpeg, mimetype="image/jpeg", headers={"Cache-Control": "private, max-age=3600"}
            )
        blob = ds.take_blobs(column, ids=[row])[0]
        if blob is None:
            abort(404)
        response = current_app.response_class(
            # Gunicorn's own file wrapper hides seekable(), so every range would read from byte zero.
            FileWrapper(blob, buffer_size=262144),
            mimetype=mime,
            direct_passthrough=True,
        )
        response.headers["Cache-Control"] = "private, no-store"
        response.content_length = blob.size()
        try:
            return response.make_conditional(
                request.environ, accept_ranges=True, complete_length=blob.size()
            )
        except RequestedRangeNotSatisfiable:
            blob.close()
            raise

    return bp
