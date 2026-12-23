"""One explicitly selected tunnel at a time, bound only to the pupil server."""
import contextlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import threading
import time
import urllib.request

HOST = re.compile(r"https://(?!(?:api|www)\.)[a-z0-9][a-z0-9-]{0,62}\.trycloudflare\.com(?=[\s/|\"']|$)", re.I)
NGROK_HOST = re.compile(r"https://[a-z0-9][a-z0-9-]{0,62}\.ngrok-free\.(?:dev|app)", re.I)
PROVIDERS = ("cloudflare", "ngrok")
NOT_FOUND = "Не найден cloudflared. Установите его командой brew install cloudflared и повторите подключение."
NGROK_NOT_FOUND = "Не найден ngrok. Установите brew install ngrok, затем подключите свой authtoken в терминале."
NGROK_FAILED = "ngrok не подключился. Проверьте интернет, authtoken, лимиты тарифа и остановите старый тестовый туннель ngrok."
FAILED = ("Cloudflare не установил соединение. Проверьте интернет, доступ к trycloudflare.com, "
          "порт 7844 и наличие config.yml или config.yaml в ~/.cloudflared. Обновите cloudflared.")
UNREACHABLE = ("Публичный адрес не прошёл проверку HTTPS. Проверьте интернет, DNS и настройки сети. "
               "English with Antony повторит проверку автоматически.")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def reachable(origin, path, expected):
    try:
        headers = {"Cache-Control": "no-cache", "User-Agent": "Pulse-Health/2.5"}
        if NGROK_HOST.fullmatch(origin):
            # The automated probe is not an interactive browser visit.
            headers["ngrok-skip-browser-warning"] = "1"
        req = urllib.request.Request(origin + path, headers=headers)
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=5) as res:
            return res.status == 200 and res.read(128) == expected
    except Exception:
        return False


def find_agent(binary):
    exe = shutil.which(binary)
    if not exe:
        for directory in ("/opt/homebrew/bin", "/usr/local/bin"):
            path = os.path.join(directory, binary)
            if os.access(path, os.X_OK):
                exe = path
                break
    return exe


class Lesson:
    def __init__(self, server, usage=None):
        self.control = threading.RLock()
        self.lock = threading.RLock()
        self.server = server
        self.usage = usage
        self.run_id = secrets.token_hex(12)
        self.process = None
        self.provider = "cloudflare"
        self.diagnostic = ""
        self.state, self.origin, self.error = "off", "", ""
        self.grants = set()
        self.cancel = threading.Event()
        self.probe = ""
        self.proof = b""

    def status(self):
        with self.lock:
            state = dict(state=self.state, origin=self.origin if self.state == "ready" else "",
                         message=self.error, shared=len(self.grants), provider=self.provider)
        if self.usage is not None:
            state["usage"] = self.usage.snapshot()
            state["guard"] = self.usage.status(state["usage"],self.run_id if state["provider"]=="ngrok" else None)
        return state

    def start(self, provider=None):
        with self.control:
            provider = provider or self.provider
            if provider not in PROVIDERS:
                raise ValueError("Неизвестный способ подключения.")
            if self.state in ("starting", "ready", "reconnecting"):
                return self.status()
            binary = "ngrok" if provider == "ngrok" else "cloudflared"
            missing = NGROK_NOT_FOUND if provider == "ngrok" else NOT_FOUND
            exe = find_agent(binary)
            with self.lock:
                self.provider = provider
                self.cancel = threading.Event()
                self.grants.clear()
                self.diagnostic = ""
                if not exe:
                    self.state, self.error, self.origin = "error", missing, ""
                    self.probe, self.proof = "", b""
                    return self.status()
                self.probe = "/health-" + secrets.token_hex(20)
                self.proof = secrets.token_hex(24).encode()
                self.state, self.error, self.origin = "starting", "", ""
                # Use the saved local ngrok credentials, never a token passed to Pulse.
                env = {k: v for k, v in os.environ.items()
                       if not k.startswith(("TUNNEL_", "CLOUDFLARED_", "NGROK_"))}
                upstream = f"http://127.0.0.1:{self.server.server_port}"
                if provider == "ngrok":
                    cmd = [exe, "http", upstream, "--log=stdout", "--log-format=json",
                           "--log-level=info", "--inspect=false"]
                else:
                    cmd = [exe, "tunnel", "--config", str(Path(__file__).resolve().with_name("quick.yml")), "--no-autoupdate", "--grace-period", "2s",
                           "--metrics", "127.0.0.1:0", "--url", upstream]
                try:
                    self.process = subprocess.Popen(cmd, stdin=subprocess.DEVNULL,
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf8",
                        errors="replace", env=env, start_new_session=True)
                except OSError:
                    self.state, self.error = "error", missing
                    self.probe, self.proof = "", b""
                    return self.status()
                self.run_id = secrets.token_hex(12) if provider=="ngrok" else None
                for fn in (self._read, self._watch):
                    threading.Thread(target=fn, args=(self.process, self.cancel, provider), daemon=True).start()
                return self.status()

    def _read(self, proc, cancel, provider):
        with proc.stdout as stream:
            for line in stream:
                if cancel.is_set():
                    continue
                low = line.lower()
                message = ""
                if provider == "cloudflare" and ("connection refused" in low or "failed to request quick tunnel" in low):
                    message = "Не удалось связаться с api.trycloudflare.com. Проверьте доступ к Cloudflare по HTTPS и повторите попытку."
                if "certificate" in low and ("verify" in low or "x509" in low):
                    message = "Ошибка сертификата. Проверьте дату на Mac и настройки сети."
                if provider == "cloudflare" and ("429" in low or "too many requests" in low):
                    message = "Cloudflare ограничил частоту запросов. Подождите несколько минут."
                if provider == "cloudflare" and ("failed to dial" in low or "failed to serve tunnel" in low):
                    message = "Нет связи с сетью Cloudflare. Проверьте исходящие соединения через порт 7844."
                if message:
                    with self.lock:
                        if self.process is proc:
                            self.diagnostic = message
                if provider == "ngrok":
                    # Only parse an HTTPS dev URL emitted by the child, not dashboard
                    # links or arbitrary URLs in an error message. A nonce probe below
                    # independently proves that this URL reaches this pupil listener.
                    try:
                        entry = json.loads(line)
                        candidate = entry.get("url", "") if isinstance(entry, dict) else ""
                    except (ValueError, TypeError):
                        candidate = ""
                    match = NGROK_HOST.fullmatch(candidate) if isinstance(candidate, str) else None
                    if "authtoken" in low or "authentication failed" in low or "err_ngrok_4018" in low:
                        message = "ngrok требует действующий authtoken. Проверьте ngrok config add-authtoken в терминале."
                    elif "already online" in low or "err_ngrok_334" in low or "err_ngrok_108" in low:
                        message = "Адрес ngrok уже используется. Остановите отдельный тестовый ngrok (Ctrl+C) и повторите."
                    elif "quota" in low or "rate limit" in low:
                        message = "Проверьте лимиты бесплатного тарифа ngrok."
                    if message:
                        with self.lock:
                            if self.process is proc:
                                self.diagnostic = message
                else:
                    match = HOST.search(line)
                if match:
                    with self.lock:
                        if self.process is proc and not self.origin:
                            self.origin = match.group().lower()

    def _watch(self, proc, cancel, provider):
        start = time.monotonic()
        last_pass = None
        next_check = 0
        failures = 0
        while not cancel.wait(0.35):
            now = time.monotonic()
            if proc.poll() is not None or (last_pass is None and now - start > 85):
                self.stop(proc, self.diagnostic or ((NGROK_FAILED if provider == "ngrok" else FAILED) if not self.origin else UNREACHABLE.split(" English with Antony")[0]))
                return
            if not self.origin or now < next_check:
                continue
            good = reachable(self.origin, self.probe, self.proof)
            with self.lock:
                if self.process is not proc or cancel.is_set():
                    return
                if good:
                    last_pass = time.monotonic()
                    self.state, self.error, self.diagnostic = "ready", "", ""
                elif last_pass is not None:
                    self.state, self.error = "reconnecting", UNREACHABLE
                elif now - start > 12:
                    self.error = UNREACHABLE
            failures = 0 if good else failures + 1
            if provider == "ngrok":
                # Initial proof is immediate; bounded retries during outage or quota exhaustion.
                interval = 60 if good else min(60, 2 ** min(failures, 6))
            else:
                interval = 12 if good else 2
            next_check = time.monotonic() + interval

    def stop(self, expected=None, error="", switching=False):
        with self.control:
            with self.lock:
                if expected is not None and self.process is not expected:
                    return self.status()
                if self.usage is not None and self.provider=="ngrok":
                    self.usage.finish(self.run_id, "switch" if switching else "error" if error else "done")
                self.run_id = None
                self.cancel.set()
                proc, self.process = self.process, None
                self.grants.clear()
                self.state, self.origin, self.error = ("error" if error else "off"), "", error
                self.probe, self.proof = "", b""
            if proc is not None and proc.poll() is None:
                with contextlib.suppress(ProcessLookupError):
                    proc.terminate()
                    try:
                        proc.wait(4)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()
            return self.status()
