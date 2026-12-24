"""Conservative Git updater used by «Обновить Pulse.command»; no third-party packages.

No server changes, stored credentials, shell command reconstruction or force kills.
The macOS process reader uses the OS argument vector, not shlex on `ps` output.
"""
from __future__ import annotations

import contextlib
import ctypes
from dataclasses import dataclass, field
import datetime as dt
import fcntl
import inspect
import json
import os
from pathlib import Path
import shutil
import shlex
import socket
import stat
import signal
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request


class UpdateError(Exception):
    pass


AUTH_HELP = (
    "Проверьте доступ к приватному AnatoliyBurdasov/Pulse и интернет. "
    "В GitHub Desktop откройте Settings → Accounts → Sign In, затем выполните Fetch origin. "
    "Для терминального Git можно установить GitHub CLI и выполнить gh auth login, "
    "затем gh auth setup-git. Для SSH проверьте ключ в GitHub и ssh-agent. "
    "Пароль GitHub для HTTPS не подходит. Не записывайте токены в этот файл."
)


def git(root, *args, ok=(0,)):
    try:
        result = subprocess.run(
            ["git", *args], cwd=root, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise UpdateError("Git не запустился или не ответил за 120 секунд. " + AUTH_HELP) from None
    if result.returncode not in ok:
        # Git diagnostics may contain a credential-bearing remote URL: do not echo them.
        diagnostic = result.stderr.decode(errors="replace").lower()
        if any(text in diagnostic for text in ("xcode-select", "xcrun: error", "command line tools", "developer tools")):
            raise UpdateError("Git требует Command Line Tools. В Terminal выполните xcode-select --install, "
                              "завершите установку и повторите обновление.")
        if "pull" in args:
            raise UpdateError("git pull --ff-only не выполнен. Проверьте Changes и History в GitHub Desktop: "
                              "могли появиться изменения, конфликт или ошибка Git hook. Reset и force не применялись.")
        raise UpdateError("Команда Git не выполнена. Ничего не сбрасывайте и не используйте force. " + AUTH_HELP)
    return result


def clean_main(root):
    check = git(root, "rev-parse", "--show-toplevel", ok=(0, 128))
    if check.returncode:
        raise UpdateError("Это не клон Git. Клонируйте приватный Pulse через GitHub Desktop, затем перенесите data в клон. ZIP с сайта обновлять через Git нельзя.")
    top = Path(os.fsdecode(check.stdout).strip()).resolve()
    if top != root:
        raise UpdateError("Запустите обновлятор из корня клонированного репозитория Pulse.")
    branch = git(root, "symbolic-ref", "--quiet", "--short", "HEAD", ok=(0, 1))
    if branch.stdout.strip() != b"main":
        raise UpdateError("Открыта не ветка main. В GitHub Desktop выберите main и повторите запуск.")
    if git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all").stdout:
        raise UpdateError("Есть несохранённые в Git изменения или новые файлы. Сохраните их отдельно "
                          "или сделайте коммит в своей ветке, затем вернитесь в чистую main. Обновление отменено.")
    upstream = git(root, "rev-parse", "--abbrev-ref", "main@{upstream}", ok=(0, 128)).stdout.strip()
    if upstream != b"origin/main":
        raise UpdateError("Ветка main должна отслеживать origin/main. Проверьте настройки репозитория в GitHub Desktop.")
    remote = os.fsdecode(git(root, "config", "--get", "remote.origin.url").stdout).strip()
    if remote.startswith("git@github.com:"):
        identity = remote[len("git@github.com:"):]
    else:
        parsed = urllib.parse.urlsplit(remote)
        if parsed.hostname != "github.com" or parsed.scheme not in ("https", "ssh"):
            raise UpdateError("origin должен указывать на GitHub-репозиторий AnatoliyBurdasov/Pulse.")
        identity = parsed.path.lstrip("/")
    if identity.removesuffix(".git").lower() != "anatoliyburdasov/pulse":
        raise UpdateError("Это другой репозиторий. Нужен AnatoliyBurdasov/Pulse.")
    return git(root, "rev-parse", "HEAD").stdout.strip().decode("ascii")


@dataclass
class Process:
    pid: int
    executable: str
    args: list[str]
    cwd: Path
    started: str
    environment: dict[str, str] = field(repr=False)

    def identity(self):
        return self.pid, self.executable, self.args, self.cwd, self.started


def mac_arguments(data):
    """Decode KERN_PROCARGS2, including paths with spaces; never print the buffer."""
    if len(data) < 5:
        raise UpdateError("macOS не вернула параметры процесса. Pulse не будет остановлен.")
    argc = struct.unpack_from("=i", data)[0]
    if not 1 <= argc <= 16384:
        raise UpdateError("Невозможно однозначно прочитать команду Pulse.")
    end = data.index(b"\0", 4)
    executable = os.fsdecode(data[4:end])
    pos = end
    while pos < len(data) and data[pos] == 0:
        pos += 1
    args = []
    for _ in range(argc):
        end = data.index(b"\0", pos)
        args.append(os.fsdecode(data[pos:end]))
        pos = end + 1
    environment = {}
    for item in data[pos:].split(b"\0"):
        if b"=" in item:
            name, value = item.split(b"=", 1)
            environment[os.fsdecode(name)] = os.fsdecode(value)
    if not executable or not args or "PATH" not in environment or "HOME" not in environment:
        raise UpdateError("Не удалось сохранить окружение запуска Pulse. Закройте Pulse вручную и повторите обновление.")
    return executable, args, environment


class ProcessInspectionError(UpdateError):
    """A live process could not be inspected; never mistake this for its exit."""


def mac_process_state(pid):
    result = subprocess.run(["/bin/ps", "-p", str(pid), "-o", "stat=", "-o", "lstart="],
                            capture_output=True, timeout=5)
    if result.returncode == 1 and not result.stdout.strip():
        return None
    fields = os.fsdecode(result.stdout).strip().split(None, 1)
    if result.returncode or len(fields) != 2:
        raise ProcessInspectionError("Не удалось проверить состояние процесса через ps.")
    if fields[0].startswith("Z"):
        return None
    return fields[0], fields[1]


def mac_process_info(pid):
    initial = mac_process_state(pid)
    if initial is None:
        return None
    try:
        mib = (ctypes.c_int * 3)(1, 49, pid)  # CTL_KERN, KERN_PROCARGS2
        libc = ctypes.CDLL(None, use_errno=True)
        size = ctypes.c_size_t()
        if libc.sysctl(mib, 3, None, ctypes.byref(size), None, 0) != 0:
            raise ProcessInspectionError("macOS не разрешила прочитать параметры процесса.")
        buf = ctypes.create_string_buffer(size.value)
        if libc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) != 0:
            raise ProcessInspectionError("Процесс изменился во время чтения параметров.")
        executable, args, environment = mac_arguments(buf.raw[:size.value])
        cwd = subprocess.run(["/usr/sbin/lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"],
                             capture_output=True, timeout=5)
        paths = [os.fsdecode(line[1:]) for line in cwd.stdout.splitlines() if line.startswith(b"n")]
        if cwd.returncode or len(paths) != 1:
            raise ProcessInspectionError("Не удалось проверить рабочую папку процесса.")
        final = mac_process_state(pid)
        if final is None:
            return None
        if final[1] != initial[1]:
            raise ProcessInspectionError("PID уже принадлежит другому процессу.")
        return Process(pid, executable, args, Path(paths[0]).resolve(), initial[1], environment)
    except (UpdateError, OSError, ValueError, subprocess.SubprocessError) as error:
        # sysctl/lsof lose access while a process exits, before ps forgets its PID.
        # Recheck ps, including stat Z, instead of turning a normal exit into an error.
        if mac_process_state(pid) is None:
            return None
        raise ProcessInspectionError("Процесс ещё существует, но macOS пока не даёт его прочитать. "
                                     "Если он не завершается, проверьте доступ Terminal.") from error


def process_info(pid):
    if sys.platform == "darwin":
        return mac_process_info(pid)
    if sys.platform.startswith("linux"):
        folder = Path("/proc") / str(pid)
        try:
            stat = (folder / "stat").read_text().rsplit(")", 1)[1].split()
            if stat[0] == "Z":
                return None
            args = [os.fsdecode(a) for a in (folder / "cmdline").read_bytes().split(b"\0") if a]
            environment = dict(os.fsdecode(e).split("=", 1) for e in (folder / "environ").read_bytes().split(b"\0") if b"=" in e)
            return Process(pid, str((folder / "exe").resolve(strict=True)), args,
                           (folder / "cwd").resolve(strict=True), stat[19], environment)
        except FileNotFoundError:
            return None
    raise UpdateError("Автоматическое определение Pulse поддерживается только в macOS и Linux.")


def find_pulse(root):
    listing = subprocess.run(["ps", "-ax", "-o", "pid=,uid=,comm="], capture_output=True, timeout=10, check=True)
    found = []
    for line in listing.stdout.decode(errors="replace").splitlines():
        parts = line.split(None, 2)
        if len(parts) != 3 or int(parts[1]) != os.getuid() or int(parts[0]) == os.getpid():
            continue
        if not Path(parts[2]).name.lower().startswith("python"):
            continue
        proc = process_info(int(parts[0]))
        if proc is None:
            continue
        match = None
        for i, arg in enumerate(proc.args[1:], 1):
            if arg.endswith("server.py") and (proc.cwd / arg).resolve() == root / "server.py":
                match = i
                break
        if match is None:
            if proc.cwd == root and proc.args[1:3] == ["-m", "server"]:
                raise UpdateError("Pulse запущен через -m server. Остановите его вручную и повторите обновление.")
            continue
        if any(a not in ("-B", "-u") for a in proc.args[1:match]):
            raise UpdateError("Необычная команда запуска Pulse. Остановите Pulse вручную и повторите обновление.")
        if "--generate" in proc.args[match+1:]:  # child generator, never the listening server
            continue
        # Never replay maintenance commands such as --reset-password on restart.
        options = proc.args[match+1:]
        i = 0
        while i < len(options):
            option = options[i]
            if option in ("--tunnel", "--open") or option.startswith(("--port=", "--tunnel-provider=")):
                i += 1
            elif option in ("--port", "--tunnel-provider") and i + 1 < len(options):
                i += 2
            else:
                raise UpdateError("Это служебный или необычный запуск server.py. Дождитесь его завершения "
                                  "или остановите Pulse вручную; команда не будет повторяться автоматически.")
        data = Path(proc.environment.get("PULSE_DATA") or root / "data")
        if not data.is_absolute():
            data = proc.cwd / data
        if data.resolve() != root / "data" or "--preview" in proc.args:
            raise UpdateError("Pulse использует другую папку данных или режим preview. Остановите его "
                              "и сделайте отдельную копию этой папки; автоматическое обновление отменено.")
        found.append(proc)
    if len(found) > 1:
        raise UpdateError("Из этой папки запущено несколько серверов Pulse. Закройте их вручную перед обновлением.")
    return found[0] if found else None


def same_process(proc):
    current = process_info(proc.pid)
    return current is not None and current.identity() == proc.identity()


def stop_pulse(proc):
    if not same_process(proc):
        raise UpdateError("Процесс Pulse изменился. Он не будет остановлен; повторите обновление.")
    try:
        os.kill(proc.pid, signal.SIGTERM)  # exact checked PID; let server.py close its own tunnel
    except ProcessLookupError:
        return  # it exited between the identity check and kill
    if not wait_for_exit(proc, timeout=20):
        raise UpdateError("Pulse не завершился за 20 секунд. Принудительная остановка не применяется. "
                          "Закройте Pulse вручную и повторите обновление; Git пока не обновлялся.")


def process_birth(pid):
    """Minimal liveness/birth check: no argv, environment or lsof needed."""
    if sys.platform == "darwin":
        state = mac_process_state(pid)
        return state[1] if state is not None else None
    try:
        fields = (Path('/proc') / str(pid) / 'stat').read_text().rsplit(')', 1)[1].split()
        return None if fields[0] == 'Z' else fields[19]
    except FileNotFoundError:
        return None


def wait_for_exit(proc, timeout):
    deadline = time.monotonic() + timeout
    while True:
        try:
            if process_birth(proc.pid) != proc.started:
                return True
        except (UpdateError, OSError, subprocess.SubprocessError):
            # Do not restart over a possibly live original; ps may recover next poll.
            pass
        if time.monotonic() >= deadline:
            return False
        time.sleep(.2)


def sqlite_copy(source, target):
    deadline = time.monotonic() + 60
    def progress(*_):
        if time.monotonic() > deadline:
            raise UpdateError("База занята дольше 60 секунд. Копия не завершена, обновление отменено.")
    with contextlib.closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=5)) as src:
        with contextlib.closing(sqlite3.connect(target)) as dst:
            src.backup(dst, pages=256, progress=progress, sleep=.1)
            if dst.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise UpdateError("Проверка целостности резервной базы не прошла. Обновление отменено.")


def backup_data(root, before):
    folder = root / "PulseUpdateBackups"
    if folder.is_symlink() or git(root, "ls-files", "--", "PulseUpdateBackups").stdout:
        raise UpdateError("Папка PulseUpdateBackups должна быть локальной, вне отслеживаемых Git файлов.")
    if git(root, "check-ignore", "-q", "PulseUpdateBackups/probe", ok=(0, 1)).returncode != 0:
        raise UpdateError("PulseUpdateBackups не исключена из Git. Добавьте её в локальный .git/info/exclude и повторите запуск.")
    folder.mkdir(mode=0o700, exist_ok=True)
    folder.chmod(0o700)
    dest = folder / ("data-" + dt.datetime.now().strftime("%Y-%m-%d_%H-%M-%S-%f"))
    dest.mkdir(mode=0o700)
    status = dest / "backup-status.json"
    status.write_text(json.dumps({"complete": False, "commit": before}))
    source = root / "data"
    if source.is_symlink():
        raise UpdateError("data — символическая ссылка. Сделайте отдельную копию её назначения; обновление отменено.")
    if source.exists() and not source.is_dir():
        raise UpdateError("data не является папкой. Копия не завершена; обновление отменено.")
    target = dest / "data"
    target.mkdir(mode=0o700)
    copied, database_paths, ordinary_stats = set(), set(), {}
    if source.exists():
        for parent, dirs, files in os.walk(source, followlinks=False):
            base = Path(parent)
            out = target / base.relative_to(source)
            for name in dirs:
                if (base / name).is_symlink():
                    raise UpdateError("В data есть символическая ссылка. Копия не завершена; обновление отменено.")
                (out / name).mkdir(mode=0o700)
            databases = set()
            for name in files:
                path = base / name
                if path.is_symlink() or not path.is_file():
                    raise UpdateError("В data есть символическая ссылка или необычный файл. Копия не завершена; обновление отменено.")
                with path.open("rb") as stream:
                    header = stream.read(16)
                if header == b"SQLite format 3\0" or path.suffix in (".sqlite", ".sqlite3", ".db"):
                    databases.add(name)
            for name in files:
                path = base / name
                if any(name == db + suffix for db in databases for suffix in ("-wal", "-shm", "-journal")):
                    continue  # SQLite backup already included all committed WAL pages
                if name in databases:
                    sqlite_copy(path, out / name)
                    database_paths.add(path.relative_to(source))
                else:
                    original = path.stat()
                    shutil.copy2(path, out / name)
                    current = path.stat()
                    if (original.st_size, original.st_mtime_ns) != (current.st_size, current.st_mtime_ns):
                        raise UpdateError("Файлы data меняются во время копирования. Остановите работу с данными и повторите обновление.")
                    ordinary_stats[path.relative_to(source)] = (current.st_size, current.st_mtime_ns)
                copied.add(path.relative_to(source))
        sidecars = {Path(str(db) + suffix) for db in database_paths for suffix in ("-wal", "-shm", "-journal")}
        current_files = set()
        for parent, dirs, files in os.walk(source, followlinks=False):
            for name in dirs + files:
                path = Path(parent) / name
                if path.is_symlink():
                    raise UpdateError("Во время копирования в data появилась символическая ссылка. Обновление отменено.")
            current_files.update((Path(parent) / name).relative_to(source) for name in files)
        if current_files - sidecars != copied:
            raise UpdateError("Во время копирования изменился состав data. Копия не завершена; повторите обновление без работы с данными.")
        for name, original in ordinary_stats.items():
            current = (source / name).stat()
            if (current.st_size, current.st_mtime_ns) != original:
                raise UpdateError("Файлы data меняются во время копирования. Обновление отменено.")
    status.write_text(json.dumps({"complete": True, "commit": before, "data_existed": source.exists()}))
    print("Резервная копия:", dest)
    return dest


def process_port(proc):
    port = proc.environment.get("PORT", "3000")
    for i, arg in enumerate(proc.args):
        if arg == "--port" and i + 1 < len(proc.args):
            port = proc.args[i+1]
        elif arg.startswith("--port="):
            port = arg.split("=", 1)[1]
    try:
        port = int(port)
        if not 1 <= port <= 65535:
            raise ValueError()
    except ValueError:
        raise UpdateError("Нельзя восстановить запуск с неизвестным или случайным портом. Остановите Pulse вручную перед обновлением.") from None
    return port


def pulse_responds(port):
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with client.open(f"http://127.0.0.1:{port}/api/teacher/session", timeout=2) as reply:
            data = json.load(reply)
        return isinstance(data.get("teacher"), bool) and all(k in data for k in ("name", "urls", "preview", "remote"))
    except (OSError, ValueError):
        return False


def owns_listener(pid, port):
    if sys.platform == "darwin":
        result = subprocess.run(["/usr/sbin/lsof", "-nP", "-a", "-p", str(pid),
                                 f"-iTCP:{port}", "-sTCP:LISTEN", "-t"], capture_output=True, timeout=5)
        return str(pid).encode() in result.stdout.splitlines()
    inodes = set()
    for table in ("tcp", "tcp6"):
        for line in (Path("/proc/net") / table).read_text().splitlines()[1:]:
            fields = line.split()
            if fields[3] == "0A" and int(fields[1].split(":")[1], 16) == port:
                inodes.add("socket:[" + fields[9] + "]")
    try:
        return any(os.readlink(f) in inodes for f in (Path("/proc") / str(pid) / "fd").iterdir())
    except FileNotFoundError:
        return False


def launch_background(proc, log):
    """Portable test/Linux launch; macOS always uses the visible Terminal bridge."""
    with log.open("ab") as stream:
        return subprocess.Popen([proc.executable, *proc.args[1:]], cwd=proc.cwd, env=proc.environment,
                                stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
                                start_new_session=True)


@dataclass
class TerminalChild:
    pid: int
    started: str

    def poll(self):
        try:
            return None if process_birth(self.pid) == self.started else 0
        except (UpdateError, OSError, subprocess.SubprocessError):
            return None  # temporary inspection failure is not evidence of exit

    def terminate(self):
        if self.poll() is None and process_birth(self.pid) == self.started:
            os.kill(self.pid, signal.SIGTERM)

    def wait(self, timeout):
        deadline = time.monotonic() + timeout
        while self.poll() is None:
            if time.monotonic() >= deadline:
                raise subprocess.TimeoutExpired("Pulse", timeout)
            time.sleep(.1)
        return 0


def open_terminal(command):
    # Pass command as an AppleScript argument, never interpolate it into source.
    program = 'on run argv\ntell application "Terminal"\nactivate\ndo script (item 1 of argv)\nend tell\nend run'
    result = subprocess.run(["/usr/bin/osascript", "-e", program, command],
                            capture_output=True, timeout=15)
    if result.returncode:
        raise UpdateError("Не удалось открыть окно Terminal. Разрешите управление Terminal в "
                          "Системные настройки → Конфиденциальность и безопасность → Автоматизация. "
                          "Pulse не запускается скрыто: при необходимости откройте Start.command вручную.")


def launch_in_terminal(proc, log):
    # The socket directory is owner-only. Neither the environment nor any secrets
    # go into AppleScript, shell arguments, a .command file, or a JSON file.
    # /tmp keeps the pathname below macOS's short AF_UNIX pathname limit.
    with tempfile.TemporaryDirectory(prefix="pulse-restart-", dir="/tmp") as name:
        folder = Path(name)
        folder.chmod(0o700)
        path = folder / "launch.sock"
        client = folder / "client.py"
        client.write_text(TERMINAL_CLIENT_SOURCE, encoding="utf-8")
        client.chmod(0o600)
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
            server.bind(str(path))
            path.chmod(0o600)
            server.listen(1)
            server.settimeout(20)
            command = "umask 077; cd " + shlex.quote(str(proc.cwd)) + " && " + shlex.join([
                "/usr/bin/script", "-q", str(log), proc.executable, "-B", str(client), str(path),
            ])
            open_terminal(command)
            try:
                with server.accept()[0] as connection:
                    connection.settimeout(10)
                    with connection.makefile("rwb") as stream:
                        hello = read_bridge(stream)
                        pid = hello.get("pid")
                        if type(pid) is not int or pid <= 1 or pid == proc.pid:
                            raise UpdateError("Terminal не подтвердил новый процесс Pulse.")
                        birth = process_birth(pid)
                        if birth is None:
                            raise UpdateError("Новый процесс Terminal уже завершился.")
                        payload = dict(executable=proc.executable, args=proc.args, cwd=str(proc.cwd),
                                       environment=proc.environment)
                        stream.write(json.dumps(payload, ensure_ascii=True).encode("ascii") + b"\n")
                        stream.flush()
                        return TerminalChild(pid, birth)
            except (OSError, ValueError):
                raise UpdateError("Terminal не подтвердил запуск. Проверьте новое окно и разрешения "
                                  "Автоматизации, затем при необходимости запустите Start.command вручную.") from None


def read_bridge(stream):
    line = stream.readline(4 * 1024 * 1024 + 1)
    if not line.endswith(b"\n") or len(line) > 4 * 1024 * 1024:
        raise UpdateError("Не удалось передать параметры запуска в Terminal.")
    value = json.loads(line)
    if not isinstance(value, dict):
        raise UpdateError("Terminal получил некорректные параметры запуска.")
    return value


def terminal_restart(path):
    """Runs in the visible Terminal; replace this helper with foreground Pulse."""
    try:
        path = Path(path)
        owner = path.parent.stat()
        entry = path.lstat()
        if (owner.st_uid != os.getuid() or stat.S_IMODE(owner.st_mode) != 0o700
                or entry.st_uid != os.getuid() or not stat.S_ISSOCK(entry.st_mode)):
            raise UpdateError("Небезопасный канал запуска Terminal.")
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
            connection.settimeout(20)
            connection.connect(str(path))
            with connection.makefile("rwb") as stream:
                stream.write(json.dumps({"pid": os.getpid()}).encode("ascii") + b"\n")
                stream.flush()
                payload = read_bridge(stream)
        executable, args, environment = payload["executable"], payload["args"], payload["environment"]
        if (not isinstance(executable, str) or not Path(executable).is_absolute()
                or not isinstance(args, list) or not args or not all(isinstance(a, str) for a in args)
                or not isinstance(environment, dict)
                or not all(isinstance(k, str) and isinstance(v, str) for k, v in environment.items())):
            raise UpdateError("Неверные параметры запуска Pulse.")
        os.chdir(payload["cwd"])
        print("Pulse запускается с прежними параметрами. Для остановки нажмите Ctrl+C в этом окне.", flush=True)
        os.execve(executable, [executable, *args[1:]], environment)
    except (UpdateError, OSError, ValueError, KeyError):
        # Never print the payload: it includes the inherited private environment.
        print("Не удалось запустить Pulse в Terminal. Вернитесь к окну обновления и проверьте результат. "
              "Если Pulse не работает, откройте Start.command вручную.", flush=True)
        return 1


# Capture only static helper source NOW, before Git may replace this module. The
# original server can use a different Python version from the updater. Its small
# source-only client remains compatible and contains no environment or secrets.
TERMINAL_CLIENT_SOURCE = (
    "import json, os, socket, stat, sys\nfrom pathlib import Path\n"
    "class UpdateError(Exception):\n    pass\n\n"
    + inspect.getsource(read_bridge) + "\n" + inspect.getsource(terminal_restart)
    + "\nsys.exit(terminal_restart(sys.argv[1]))\n"
)


def port_occupied(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=2):
            return True
    except ConnectionRefusedError:
        return False


def restart_pulse(proc, log):
    port = process_port(proc)
    if port_occupied(port):
        raise UpdateError("Порт Pulse уже занят. Вторая копия не запускается; проверьте кабинет и открытые окна Terminal.")
    print("Запускаю Pulse с прежними параметрами. Журнал:", log)
    if sys.platform == "darwin":
        print("Откроется отдельное видимое окно Terminal. Чтобы остановить Pulse, нажмите в нём Ctrl+C.")
        child = launch_in_terminal(proc, log)
    else:
        child = launch_background(proc, log)
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if child.poll() is not None:
            raise UpdateError("Pulse завершился при запуске. Откройте журнал обновления, затем Start.command. Не восстанавливайте базу поверх работающего сервера.")
        try:
            if owns_listener(child.pid, port) and pulse_responds(port):
                current = process_info(child.pid)
                if current is not None and current.executable == proc.executable:
                    print(f"Pulse отвечает на порту {port}.")
                    return child
        except (UpdateError, OSError, subprocess.SubprocessError):
            pass  # exec and the initial bind can briefly make lsof/sysctl unavailable
        time.sleep(.25)
    raise UpdateError("За 30 секунд Pulse не подтвердил готовность. Он может ещё запускаться; проверьте журнал "
                      "и кабинет, прежде чем открывать Start.command повторно.")


def restore_after_update(root, proc, log, stopped):
    if not stopped:
        # A failed full inspection after SIGTERM must not short-circuit cleanup.
        stopped = wait_for_exit(proc, timeout=20)
    if not stopped:
        print("Pulse ещё завершается или его состояние не подтверждено. Вторая копия не запускается. "
              "Дождитесь завершения и при необходимости откройте Start.command.")
        return
    try:
        current = find_pulse(root)
    except (UpdateError, OSError, ValueError, subprocess.SubprocessError):
        current = None
        print("Полная проверка процессов недоступна. Pulse уже завершён; проверю свободный порт перед запуском.")
    if current is not None:
        print("Другой Pulse уже запущен из этой папки. Вторая копия не запускается; проверьте кабинет вручную.")
        return
    # restart_pulse checks the port before either visible or portable launch.
    restart_pulse(proc, log)


def link_result(restarted):
    if restarted:
        print("Pulse останавливался. Прежняя ссылка для учеников НЕ подтверждена: туннель завершался. "
              "Откройте кабинет учителя, проверьте подключение Cloudflare/ngrok (при необходимости включите его) "
              "и заново скопируйте ссылку для учеников. Даже прежний адрес может потребовать повторного открытия работы.")
    else:
        print("Pulse не перезапускался. Обновлятор не менял ссылку для учеников.")


def update(root, confirm=input):
    before = clean_main(root)
    print("Проверяю обновления main на GitHub…")
    git(root, "fetch", "--no-tags", "origin", "refs/heads/main:refs/remotes/origin/main")
    target = git(root, "rev-parse", "origin/main").stdout.strip().decode("ascii")
    if before == target:
        print("Обновлений нет. Pulse и данные не изменялись.")
        link_result(False)
        return
    if git(root, "ls-files", "--", "data").stdout or git(root, "ls-tree", "-r", "--name-only", target,
                                                         "--", "data", "PulseUpdateBackups").stdout:
        raise UpdateError("В Git обнаружены файлы данных или резервных копий. Разберите это вручную до обновления; данные не будут перезаписаны.")
    if git(root, "merge-base", "--is-ancestor", before, target, ok=(0, 1)).returncode:
        raise UpdateError("main содержит локальные коммиты или разошлась с GitHub. Обновление без слияния невозможно. "
                          "Сохраните свою работу в отдельной ветке и разберите различия через GitHub Desktop; reset не применяется.")
    changed = git(root, "diff", "--name-only", "-z", before, target).stdout.split(b"\0")
    server_changed = any(name.endswith(b".py") for name in changed if name)
    proc = find_pulse(root)
    if proc and server_changed:
        process_port(proc)  # reject an unreproducible launch before stopping anything
    print("Есть обновления:", before[:8], "→", target[:8])
    print("Серверные .py изменились: Pulse будет остановлен, если запущен." if server_changed
          else "Серверные .py не изменились: Pulse не будет остановлен или перезапущен.")
    print("ВАЖНО: не обновляйте Pulse, пока ученики проходят тест или домашнее задание. "
          "Копии содержат данные учеников и пароль учителя: не публикуйте их.")
    if confirm("Для обновления введите ДА и нажмите Enter: ").strip().casefold() != "да":
        print("Обновление отменено. Pulse и данные не изменялись.")
        return
    if clean_main(root) != before:
        raise UpdateError("Файлы или main изменились после проверки. Повторите обновление.")
    current = find_pulse(root)
    if (current.identity() if current else None) != (proc.identity() if proc else None):
        raise UpdateError("После подтверждения изменился запущенный процесс Pulse. Ничего не остановлено; повторите обновление.")
    # A private log location is prepared before stopping the only checked process.
    logdir = root / "PulseUpdateBackups"
    if logdir.is_symlink():
        raise UpdateError("PulseUpdateBackups — ссылка; обновление отменено.")
    logdir.mkdir(mode=0o700, exist_ok=True)
    log = logdir / ("restart-" + dt.datetime.now().strftime("%Y-%m-%d_%H-%M-%S-%f") + ".log")
    stopped = False
    stop_requested = False
    try:
        if proc and server_changed:
            print("Завершаю только проверенный процесс Pulse, PID", proc.pid)
            stop_requested = True
            stop_pulse(proc)
            stopped = True
        backup = backup_data(root, before)
        if clean_main(root) != before:
            raise UpdateError("Файлы изменились во время копирования. Обновление отменено.")
        if server_changed and find_pulse(root) is not None:
            raise UpdateError("Во время копирования запущен другой Pulse. Обновление отменено, этот процесс не будет остановлен.")
        # Pull precisely the reviewed, already fetched commit. A new remote commit cannot
        # sneak Python changes into an interface-only update between fetch and pull.
        git(root, "-c", "pull.autostash=false", "-c", "merge.autostash=false",
            "pull", "--ff-only", "--no-rebase", ".", target)
        if git(root, "rev-parse", "HEAD").stdout.strip().decode("ascii") != target:
            raise UpdateError("Git не подтвердил ожидаемую версию. Проверьте History в GitHub Desktop.")
        print("Обновление установлено:", target[:8], "Данные сохранены; старые копии не удалялись.")
        print("Копия до обновления:", backup)
    except (UpdateError, OSError, sqlite3.Error) as error:
        print("Обновление прервано:", str(error) if isinstance(error, UpdateError)
              else "ошибка файлов или резервной базы. Проверьте место, права доступа и backup-status.json.")
        print("Восстанавливается запуск, если Pulse был остановлен.")
        raise
    finally:
        if stop_requested:
            try:
                restore_after_update(root, proc, log, stopped)
            finally:
                link_result(True)
        else:
            link_result(False)
    if server_changed and not proc:
        print("Pulse не был запущен. Запустите его обычным Start.command, когда потребуется.")
    elif not server_changed:
        print("Чтобы увидеть новый интерфейс, обновите страницу браузера после окончания работы учеников.")


def main():
    os.umask(0o077)
    root = Path(__file__).resolve().parent
    try:
        if not shutil.which("git"):
            raise UpdateError("Не найден Git. Установите GitHub Desktop или Command Line Tools (xcode-select --install).")
        lockpath = Path(os.fsdecode(git(root, "rev-parse", "--git-path", "pulse-update.lock").stdout).strip())
        if not lockpath.is_absolute():
            lockpath = root / lockpath
        with lockpath.open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise UpdateError("Обновлятор уже запущен. Дождитесь окончания в другом окне.") from None
            update(root)
        return 0
    except (KeyboardInterrupt, EOFError):
        print("\nОперация прервана. Проверьте сообщения выше и состояние Pulse перед повторным запуском.")
    except UpdateError as exc:
        print("\nОШИБКА:", exc)
    except (OSError, sqlite3.Error, ValueError, subprocess.SubprocessError):
        print("\nОШИБКА: не удалось безопасно прочитать процесс, создать копию или выполнить запуск. "
              "Обновление остановлено. Проверьте свободное место, права Terminal на папку Pulse "
              "и журнал в PulseUpdateBackups. Незавершённую копию не используйте. "
              "Если Pulse не отвечает, запустите Start.command вручную.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
