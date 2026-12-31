import contextlib
import io
import runpy
import tempfile
import unittest
from pathlib import Path

api = runpy.run_path(str(Path(__file__).with_name("prepare-analytics.py")))
prepare = api["prepare_html"]
run = api["run"]
EMPTY = "<!doctype html><html><head><title>Test</title></head><body></body></html>"


class AnalyticsTests(unittest.TestCase):
    def test_new_game(self):
        out = prepare("games/new-game/play.html", EMPTY)
        self.assertIn('<script src="../../script.js" defer></script>', out)
        self.assertEqual(prepare("games/new-game/play.html", out), out)

    def test_root(self):
        self.assertIn('<script src="script.js" defer></script>', prepare("index.html", EMPTY))

    def test_existing(self):
        tagged = EMPTY.replace("</head>", '<script src="/script.js?v=1" defer></script></head>')
        self.assertEqual(prepare("games/demo/play.html", tagged), tagged)

    def test_duplicate(self):
        duplicate = EMPTY.replace("</head>", '<script src="../../script.js"></script><script src="/script.js"></script></head>')
        with self.assertRaises(ValueError):
            prepare("games/demo/play.html", duplicate)

    def test_direct_google(self):
        direct = EMPTY.replace("</head>", '<script src="https://www.googletagmanager.com/gtag/js?id=G-TEST"></script></head>')
        with self.assertRaises(ValueError):
            prepare("index.html", direct)

    def test_malformed(self):
        with self.assertRaises(ValueError):
            prepare("games/demo/play.html", "<html>no head</html>")

    def test_comment_is_not_a_script(self):
        html = EMPTY.replace("</head>", '<!-- <script src="../../script.js"></script> --></head>')
        result = prepare("games/demo/play.html", html)
        self.assertIn('<script src="../../script.js" defer></script>', result)

    def test_iframe_is_not_touched(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "script.js").write_text('www.googletagmanager.com/gtag/js window.trackJnsGameEvent gtag("config", measurementId', encoding="utf-8")
            (root / "games/demo/game").mkdir(parents=True)
            (root / "games/demo/play.html").write_text(EMPTY, encoding="utf-8")
            inner = root / "games/demo/game/index.html"
            inner.write_text(EMPTY, encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaises(ValueError):
                    run(root, check=True)
                run(root)
                run(root, check=True)
            self.assertEqual(inner.read_text(encoding="utf-8"), EMPTY)

    def test_legacy_loader_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "script.js").write_text("// no analytics", encoding="utf-8")
            (root / "index.html").write_text(EMPTY, encoding="utf-8")
            with self.assertRaises(ValueError):
                run(root)


if __name__ == "__main__":
    unittest.main()
