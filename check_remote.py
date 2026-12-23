"""Opt-in check on a disposable lesson. Does not open the real classroom database."""

import argparse
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent


def verify(condition, message):
    if not condition:
        raise ValueError(message)


class Browser:
    def __init__(self, origin, local=False):
        self.origin = origin
        handlers = [urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())]
        if local:
            handlers.append(urllib.request.ProxyHandler({}))
        self.client = urllib.request.build_opener(*handlers)

    def request(self, path, data=None, method=None, blocked=False):
        body = None if data is None else json.dumps(data).encode()
        req = urllib.request.Request(
            self.origin + path,
            body,
            method=method,
            headers={"Content-Type": "application/json", "Origin": self.origin, "User-Agent": "Pulse-Check/2.5",
                     **({"ngrok-skip-browser-warning": "1"} if ".ngrok-free." in self.origin else {})},
        )
        try:
            with self.client.open(req, timeout=12) as response:
                verify(not blocked, "Ученический адрес открыл закрытую страницу.")
                verify(response.geturl() == self.origin + path, "Сеть перенаправляет запросы.")
                return json.load(response) if path.startswith("/api/") else response.read()
        except urllib.error.HTTPError as exc:
            if blocked and exc.code in (401, 403, 404):
                return
            raise ValueError(f"Сервер вернул HTTP {exc.code}. Проверьте подключение.") from None


def run(provider="cloudflare"):
    with tempfile.TemporaryDirectory(prefix="pulse-check-") as temp:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        teacher = Browser(f"http://127.0.0.1:{port}", local=True)
        proc = subprocess.Popen(
            [sys.executable, "-B", str(ROOT / "server.py"), "--tunnel", "--tunnel-provider", provider, "--port", str(port)],
            cwd=ROOT,
            env={**os.environ, "PULSE_DATA": temp},
            stdout=subprocess.DEVNULL,
        )
        try:
            print(f"Проверяем отдельный тестовый урок через {provider}. Ожидание до 100 секунд.", flush=True)
            for _ in range(80):
                verify(proc.poll() is None, "Не удалось запустить сервер.")
                if (Path(temp) / "teacher.txt").exists():
                    break
                time.sleep(0.1)
            password = (Path(temp) / "teacher.txt").read_text(encoding="utf8").strip()
            verify(not teacher.request("/api/teacher/session")["teacher"], "Не запрошен пароль учителя.")
            teacher.request("/api/teacher/login", {"password": password})
            for _ in range(100):
                status = teacher.request("/api/tunnel")
                if status["state"] in ("ready", "error"):
                    break
                time.sleep(1)
            verify(status["state"] == "ready", status["message"] or "Туннель не готов.")
            origin = status["origin"]
            print("Публичный адрес HTTPS отвечает. Проверяем изоляцию и передачу ответов.", flush=True)
            w = teacher.request(
                "/api/works",
                {
                    "title": "Проверка подключения",
                    "status": "active",
                    "questions": [
                        {"type": "short", "prompt": "2 + 3", "answer": "5", "options": [], "points": 1}
                    ],
                },
            )
            path = "/join/" + w["code"]
            api = "/api" + path
            a, b = Browser(origin), Browser(origin)
            a.request(path, blocked=True)
            invite = teacher.request("/api/tunnel/share", {"id": w["id"], "origin": origin})
            verify(invite["url"] == origin + path, "Неверная ссылка.")
            verify(b"pupil.js" in a.request(path), "Ученическая страница недоступна.")
            for url in (
                "/",
                "/api/teacher/session",
                "/api/works",
                "/api/tunnel",
                "/api/ai/models",
                "/api/ai/job",
                "/api/ai/generate",
                "/api/ai/analyze",
                "/api/tags",
                "/api/chat",
                "/ai",
            ):
                a.request(url, blocked=True)
            for client, name in ((a, "Тест Один"), (b, "Тест Два")):
                me = client.request(
                    api + "/login", {"name": name, "pin": str(10000000 + secrets.randbelow(90000000))}
                )
                verify("answer" not in me["work"]["questions"][0], "Открыт ответ до сдачи.")
            start = time.monotonic()
            a.request(api, {"answers": ["5"]}, "PATCH")
            result = teacher.request("/api/works/" + w["id"])["students"][0]
            verify(result["answers"] == ["5"] and not result["submittedAt"], "Ответ не сохранился до сдачи.")
            print("Учитель получил черновик за %.2f с." % (time.monotonic() - start), flush=True)
            verify(b.request(api)["student"]["answers"] == [""], "Ошибка изоляции участников.")
            a.request(api, {"submit": True}, "PATCH")
            verify(teacher.request("/api/tunnel/stop", {})["state"] == "off", "Нет подтверждения остановки.")
            final = teacher.request("/api/works/" + w["id"])["students"][0]
            verify(final["submittedAt"] and final["grades"] == [1], "Результат не сохранился.")
            try:
                with a.client.open(urllib.request.Request(origin + api, headers={"User-Agent":"Pulse-Check/2.5", "ngrok-skip-browser-warning":"1"}), timeout=8) as r:
                    verify(r.status != 200, "Проверьте отключение туннеля.")
            except (urllib.error.URLError, OSError):
                pass
            print("Готово. Вход, изоляция, передача, сдача, закрытие доступа и сохранение проверены.")
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=15)


if __name__ == "__main__":
    try:
        parser = argparse.ArgumentParser()
        parser.add_argument("--provider", choices=("cloudflare", "ngrok"), default="cloudflare")
        run(parser.parse_args().provider)
    except KeyboardInterrupt:
        sys.exit("Проверка остановлена.")
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as err:
        sys.exit("Проверка не завершена. " + str(err))
