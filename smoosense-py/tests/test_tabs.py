"""The tab routes with a tab the test supplies."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from smoosense.app import SmooSenseApp
from smoosense.tabs import Tab


class TabsTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = self.enterContext(TemporaryDirectory())
        Path(folder, "index.js").write_text("export default () => {}")
        tab = Tab(name="studio", label="Studio", folder=folder, tables=["videos", "scenes"])
        self.http = SmooSenseApp(tabs=[tab]).create_app().test_client()

    def test_lists_tabs_without_where_their_files_are(self) -> None:
        self.assertEqual(
            self.http.get("/api/tabs").json,
            [{"name": "studio", "label": "Studio", "tables": ["videos", "scenes"]}],
        )

    def test_serves_only_a_tabs_own_folder(self) -> None:
        module = self.http.get("/tabs/studio/index.js")
        self.assertEqual((module.status_code, module.text), (200, "export default () => {}"))
        self.assertIn("javascript", module.mimetype)
        self.assertEqual(self.http.get("/tabs/studio/missing.js").status_code, 404)
        self.assertEqual(self.http.get("/tabs/other/index.js").status_code, 404)
        self.assertEqual(self.http.get("/tabs/studio/../outside.js").status_code, 404)

    def test_an_app_with_no_tabs_has_no_tab_routes(self) -> None:
        http = SmooSenseApp().create_app().test_client()
        self.assertEqual(http.get("/api/tabs").status_code, 404)


if __name__ == "__main__":
    unittest.main()
