"""The catalog routes over a real Lance directory namespace and DuckDB."""

import tempfile
import unittest
from io import BytesIO

import av
import lance
import lance_namespace as ln
import pyarrow as pa
import pyarrow.parquet as pq
from gunicorn.config import Config
from gunicorn.http.wsgi import base_environ
from PIL import Image

from smoosense.app import SmooSenseApp
from smoosense.catalog import Catalog


def jpeg() -> bytes:
    out = BytesIO()
    Image.new("RGB", (48, 32), "green").save(out, format="JPEG")
    return out.getvalue()


def video(container: str, codec: str) -> bytes:
    out = BytesIO()
    with av.open(out, mode="w", format=container) as file:
        stream = file.add_stream(codec, rate=5)
        stream.width, stream.height, stream.pix_fmt = 64, 48, "yuv420p"
        for _ in range(5):
            frame = av.VideoFrame.from_image(Image.new("RGB", (64, 48), "blue"))
            file.mux(stream.encode(frame))
        file.mux(stream.encode())
    return out.getvalue()


class CatalogTest(unittest.TestCase):
    def setUp(self) -> None:
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.client = ln.connect("dir", {"root": root.name})
        for name in ("demo", "archive"):
            self.client.create_namespace(ln.CreateNamespaceRequest(id=[name]))
        catalog = Catalog(self.client, base_url="https://example.test/", exclude=["archive"])
        self.app = SmooSenseApp(catalog=catalog).create_app()
        self.app.testing = True
        self.http = self.app.test_client()

    def write(self, table: str, rows: dict, mode: str = "create", namespace: str = "demo"):
        return lance.write_dataset(
            pa.table(rows),
            namespace_client=self.client,
            table_id=[namespace, table],
            mode=mode,
            data_storage_version="2.2",
        )

    def sql(self, query: str) -> dict:
        return self.http.post("/api/query", json={"query": query}).json

    def test_tables_versions_and_links(self) -> None:
        image = jpeg()
        first = self.write("images", {"label": ["one"], "file": lance.blob_array([image])})
        self.write("notes", {"id": [1, 2], "label": ["one", "two"]})

        self.assertEqual(self.http.get("/api/catalog").json, {"demo": ["images", "notes"]})
        tables = {t["name"]: t for t in self.http.get("/api/lance/list-tables?dbPath=demo").json}
        self.assertEqual(
            {
                k: tables["images"][k]
                for k in ("cnt_rows", "cnt_columns", "version", "media", "columns")
            },
            {
                "cnt_rows": 1,
                "cnt_columns": 2,
                "version": 1,
                "media": True,
                "columns": ["label", "file"],
            },
        )
        self.assertEqual(
            tables["images"]["updated"], int(first.get_version()["timestamp"].timestamp())
        )
        self.assertFalse(tables["notes"]["media"])
        columns = self.http.get("/api/lance/list-columns?dbPath=demo&tableName=notes").json
        self.assertEqual([c["name"] for c in columns], ["id", "label"])
        self.assertEqual(
            self.http.get("/api/lance/list-indices?dbPath=demo&tableName=images").json, []
        )

        # The shapes the viewer sends for a table: schema, statistics and rows.
        described = self.sql(
            "SELECT column_name, column_type FROM (DESCRIBE SELECT * FROM 'demo/images.lance')"
        )
        self.assertEqual(described["rows"], [["label", "VARCHAR"], ["file", "VARCHAR"]])
        self.assertEqual(
            self.sql("SUMMARIZE SELECT * FROM 'demo/notes.lance'")["status"], "success"
        )
        joined = self.sql(
            "SELECT n.id FROM 'demo/notes.lance' n JOIN 'demo/images.lance' i USING (label)"
        )
        self.assertEqual(joined["rows"], [[1]])

        url = self.sql("SELECT file FROM 'demo/images.lance'")["rows"][0][0]
        self.assertEqual(url, "https://example.test/media/demo/images/1/file/0.jpg")
        path = url.removeprefix("https://example.test")
        self.assertEqual(self.http.get(path).data, image)
        self.assertEqual(self.http.get(path).mimetype, "image/jpeg")
        self.assertEqual(self.http.get(path.replace(".jpg", ".png")).status_code, 404)
        self.assertEqual(self.http.get(path.replace(".jpg", ".bin")).data, image)

        export = self.http.get("/api/get-file?path=demo/images.lance")
        self.assertEqual(
            pq.read_table(BytesIO(export.data)).to_pylist(), [{"label": "one", "file": url}]
        )

        for bad in (
            "select 1; select 2",
            "create table x(a int)",
            "select * from 'demo/none.lance'",
        ):
            self.assertEqual(self.sql(bad)["status"], "error", bad)

        # A query keeps the copy it loaded until the table is opened again.
        self.write("images", {"label": ["two"], "file": lance.blob_array([image])}, "append")
        self.assertEqual(self.sql("SELECT count(*) FROM 'demo/images.lance'")["rows"], [[1]])
        self.assertEqual(self.http.get("/Table?tablePath=demo/images.lance").status_code, 200)
        self.assertEqual(self.sql("SELECT count(*) FROM 'demo/images.lance'")["rows"], [[2]])
        history = self.http.get("/api/lance/list-versions?dbPath=demo&tableName=images").json
        self.assertEqual([(v["version"], v["total_rows"]) for v in history], [(2, 2), (1, 1)])

        # A link pins its version. An overwrite does not change what it returns.
        self.write(
            "images", {"label": ["new"], "file": lance.blob_array([b"new content"])}, "overwrite"
        )
        self.http.get("/Table?tablePath=demo/images.lance")
        current = self.sql("SELECT file FROM 'demo/images.lance'")["rows"][0][0]
        self.assertRegex(current, r"/media/demo/images/3/file/\d+\.bin$")
        self.assertEqual(
            self.http.get(current.removeprefix("https://example.test")).data, b"new content"
        )
        self.assertEqual(self.http.get(path).data, image)

    def test_bare_names_in_a_namespace(self) -> None:
        self.write("notes", {"id": [1, 2], "label": ["one", "two"]})
        self.write("tags", {"id": [2], "tag": ["kept"]})
        self.client.create_namespace(ln.CreateNamespaceRequest(id=["other"]))
        self.write("notes", {"id": [7]}, namespace="other")

        def run(query: str, namespace: str | None) -> dict:
            return self.http.post("/api/query", json={"query": query, "namespace": namespace}).json

        self.assertEqual(run("SELECT count(*) FROM notes", "demo")["rows"], [[2]])
        self.assertEqual(run("SELECT id FROM notes", "other")["rows"], [[7]])
        joined = run("SELECT label, tag FROM notes JOIN tags USING (id)", "demo")
        self.assertEqual(joined["rows"], [["two", "kept"]])
        mixed = run("SELECT count(*) FROM notes, 'other/notes.lance'", "demo")
        self.assertEqual(mixed["rows"], [[2]])
        self.assertIn("notes does not exist", run("SELECT * FROM notes", None)["error"])
        self.assertIn("nope does not exist", run("SELECT * FROM nope", "demo")["error"])

    def test_ranges(self) -> None:
        image = jpeg()
        self.write("images", {"file": lance.blob_array([image])})
        path = "/media/demo/images/1/file/0.jpg"
        partial = self.http.get(path, headers={"Range": "bytes=5-16"})
        self.assertEqual((partial.status_code, partial.data), (206, image[5:17]))
        self.assertEqual(self.http.get(path, headers={"Range": "bytes=999999-"}).status_code, 416)
        # The Flask client alone does not install Gunicorn's file wrapper.
        wrapper = base_environ(Config())["wsgi.file_wrapper"]
        with (
            self.app.test_request_context(
                path,
                headers={"Range": "bytes=-32"},
                environ_overrides={"wsgi.file_wrapper": wrapper},
            ),
            self.app.full_dispatch_request() as tail,
        ):
            self.assertEqual(tail.status_code, 206)
            self.assertTrue(tail.response.seekable)
            self.assertEqual(b"".join(tail.response), image[-32:])

    def test_videos_and_posters(self) -> None:
        clips = [video("mp4", "libx264"), video("webm", "libvpx-vp9"), None, b"plain text"]
        self.write("clips", {"id": [0, 1, 2, 3], "file": lance.blob_array(clips)})
        rows = self.sql("SELECT file FROM 'demo/clips.lance' ORDER BY id")["rows"]
        base = "https://example.test/media/demo/clips/1/file/"
        self.assertEqual(
            [row[0] for row in rows], [base + "0.mp4", base + "1.webm", None, base + "3.bin"]
        )
        for name, mime in (("0.mp4", "video/mp4"), ("1.webm", "video/webm")):
            path = "/media/demo/clips/1/file/" + name
            self.assertEqual(self.http.get(path).mimetype, mime)
            poster = self.http.get(path + "?poster=1")
            self.assertEqual(poster.mimetype, "image/jpeg")
            self.assertEqual(Image.open(BytesIO(poster.data)).size, (64, 48))

    def test_excluded_namespace_and_absent_routes(self) -> None:
        self.write("images", {"file": lance.blob_array([jpeg()])}, namespace="archive")
        self.assertEqual(self.http.get("/api/catalog").json, {"demo": []})
        self.assertEqual(self.http.get("/api/lance/list-tables?dbPath=archive").status_code, 404)
        self.assertEqual(self.sql("SELECT * FROM 'archive/images.lance'")["status"], "error")
        self.assertEqual(self.http.get("/media/archive/images/1/file/0.jpg").status_code, 404)
        # A catalog app has no file system, S3 or shell routes.
        routes = {rule.rule for rule in self.app.url_map.iter_rules()}
        self.assertEqual({r for r in routes if "shell" in r or "s3" in r or "/ls" in r}, set())
        self.assertIn("/api/query", routes)


if __name__ == "__main__":
    unittest.main()
