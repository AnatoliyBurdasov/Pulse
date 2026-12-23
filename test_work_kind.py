"""Work type label: saved, validated, cleared, and changing it alone touches nothing else."""
import http.cookiejar, json, os, re, subprocess, sys, tempfile, unittest, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class WorkKindTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        env = dict(os.environ, PULSE_DATA=self.tmp.name, PYTHONUNBUFFERED="1", PYTHONDONTWRITEBYTECODE="1", PULSE_OPENAI_ENABLED="0")
        self.server = subprocess.Popen([sys.executable, "server.py", "--tunnel", "--port", "0"], cwd=ROOT, env=env,
                                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        out = ""
        while "Не закрывайте окно" not in out:
            line = self.server.stdout.readline()
            self.assertTrue(line, out)
            out += line
        self.base = re.search(r"http://127\.0\.0\.1:\d+", out).group(0)
        self.web = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                               urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.call("teacher/login", "POST", {"password": (Path(self.tmp.name) / "teacher.txt").read_text().strip()})

    def tearDown(self):
        self.server.terminate()
        self.server.wait(10)
        self.server.stdout.close()
        self.tmp.cleanup()

    def call(self, path, method="GET", data=None, wanted=200):
        request = urllib.request.Request(self.base + "/api/" + path, method=method,
                                         data=None if data is None else json.dumps(data).encode(),
                                         headers={"Content-Type": "application/json", "Origin": self.base})
        try:
            with self.web.open(request) as response:
                status, body = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, body = error.code, error.read()
        self.assertEqual(status, wanted, body)
        return json.loads(body)

    def test_kind_is_optional_saved_and_changed_without_side_effects(self):
        question = dict(type="short", prompt="Demo", answer="ok", options=[], points=1)
        plain = self.call("works", "POST", dict(title="Demo", status="closed", questions=[question]))
        self.assertNotIn("kind", plain)
        changed = self.call("works/" + plain["id"], "PATCH", {"kind": "homework"})
        self.assertEqual(changed, dict(plain, kind="homework"))
        # A later ordinary edit keeps the label.
        renamed = self.call("works/" + plain["id"], "PATCH", {"title": "Demo 2"})
        self.assertEqual(renamed["kind"], "homework")
        cleared = self.call("works/" + plain["id"], "PATCH", {"kind": ""})
        self.assertNotIn("kind", cleared)
        self.assertEqual(cleared["updatedAt"], renamed["updatedAt"])
        self.call("works/" + plain["id"], "PATCH", {"kind": "other"}, wanted=400)
        created = self.call("works", "POST", dict(title="T", kind="test", questions=[question]))
        self.assertEqual(created["kind"], "test")


if __name__ == "__main__":
    unittest.main()
