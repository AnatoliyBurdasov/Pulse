"""Updater safety checks with real local Git remotes, live HTTP servers and WAL databases.

No GitHub access, real classroom data, or macOS applications are used.
"""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import pulse_update as U


SERVER = '''import argparse,json,os,signal,sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
VERSION = {version!r}
p=argparse.ArgumentParser();p.add_argument('--port',type=int);p.add_argument('--tunnel',action='store_true');a=p.parse_args()
with Path('launches.jsonl').open('a') as f:f.write(json.dumps(dict(argv=sys.argv[1:],marker=os.getenv('PULSE_TEST_MARKER')))+'\\n')
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  body=json.dumps(dict(teacher=False,name='Fixture',urls=[],preview=False,remote=a.tunnel,version=VERSION)).encode()
  self.send_response(200);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 def log_message(self,*args):pass
signal.signal(signal.SIGTERM,lambda *args:sys.exit(0))
with ThreadingHTTPServer(('127.0.0.1',a.port),Handler) as httpd:httpd.serve_forever()
'''


class UpdateTests(unittest.TestCase):
    def run_git(self, cwd, *args):
        env = {**os.environ, 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_TERMINAL_PROMPT': '0',
               'GIT_AUTHOR_NAME': 'Updater test', 'GIT_AUTHOR_EMAIL': 'test@example.invalid',
               'GIT_COMMITTER_NAME': 'Updater test', 'GIT_COMMITTER_EMAIL': 'test@example.invalid'}
        return subprocess.check_output(['git', '-c', 'init.defaultBranch=main', *args], cwd=cwd,
                                       env=env, stderr=subprocess.DEVNULL).decode().strip()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='pulse-updater-')
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.remote = self.base/'remote.git'
        self.run_git(self.base, 'init', '--bare', str(self.remote))
        self.writer = self.base/'writer'
        self.run_git(self.base, 'clone', str(self.remote), str(self.writer))
        (self.writer/'.gitignore').write_text('/data/\n/PulseUpdateBackups/\n/launches.jsonl\n/__pycache__/\n')
        (self.writer/'server.py').write_text(SERVER.format(version='old'))
        (self.writer/'page.html').write_text('old UI')
        for name in ('pulse_update.py','Обновить Pulse.command'):
            shutil.copy2(Path(__file__).resolve().parent/name,self.writer/name)
        self.run_git(self.writer, 'add', '.')
        self.run_git(self.writer, 'commit', '-m', 'initial')
        self.run_git(self.writer, 'push', 'origin', 'main')
        self.root = self.base/'Pulse with spaces'
        self.run_git(self.base, 'clone', str(self.remote), str(self.root))
        # Keep the configured GitHub identity, but route actual Git operations to a
        # disposable bare repository. No authentication or network is bypassed in production.
        self.run_git(self.root, 'remote', 'set-url', 'origin', 'https://github.com/AnatoliyBurdasov/Pulse.git')
        self.run_git(self.root, 'config', f'url.file://{self.remote}.insteadOf', 'https://github.com/AnatoliyBurdasov/Pulse.git')
        self.before = self.run_git(self.root, 'rev-parse', 'HEAD')
        self.children = []
        self.original_restart = U.restart_pulse
        # Other tasks may run Python in a different sandbox on this Linux host;
        # its /proc/environ is intentionally unreadable. Isolate inventory to the
        # real child processes created by this fixture; do not mock their identity,
        # environment, signals, sockets, or restart.
        original_run = subprocess.run
        def inventory(args, *a, **kw):
            if args == ['ps', '-ax', '-o', 'pid=,uid=,comm=']:
                rows = ''.join(f'{p.pid} {os.getuid()} {sys.executable}\n' for p in self.children if p.poll() is None)
                return subprocess.CompletedProcess(args, 0, rows.encode(), b'')
            return original_run(args, *a, **kw)
        patcher = patch.object(U.subprocess, 'run', side_effect=inventory)
        patcher.start();self.addCleanup(patcher.stop)
        self.addCleanup(self.stop_children)
        self.output = io.StringIO()
        self.stdout = contextlib.redirect_stdout(self.output)
        self.stdout.__enter__()
        self.addCleanup(self.stdout.__exit__, None, None, None)

    def stop_children(self):
        for child in reversed(self.children):
            if child.poll() is None:
                child.terminate()
            child.wait(timeout=5)

    def publish(self, name='page.html', text='new UI'):
        (self.writer/name).write_text(text)
        self.run_git(self.writer, 'add', name)
        self.run_git(self.writer, 'commit', '-m', 'update')
        self.run_git(self.writer, 'push', 'origin', 'main')
        return self.run_git(self.writer, 'rev-parse', 'HEAD')

    def head(self):
        return self.run_git(self.root, 'rev-parse', 'HEAD')

    def server(self, root=None):
        root = root or self.root
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
        proc = subprocess.Popen([sys.executable, '-B', 'server.py', '--tunnel', '--port', str(port)],
                                cwd=root, env={**os.environ, 'PULSE_TEST_MARKER': 'launch preserved',
                                               'PULSE_DATA': str(root/'data')},
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.children.append(proc)
        deadline = time.monotonic()+5
        while time.monotonic() < deadline:
            if U.pulse_responds(port):
                return proc,port
            if proc.poll() is not None:
                self.fail('Fixture server exited')
            time.sleep(.03)
        self.fail('Fixture server timeout')

    def restart(self, proc, log):
        child = self.original_restart(proc, log)
        self.children.append(child)
        return child

    def test_no_update_or_cancel_has_no_backup_or_stop(self):
        with patch.object(U, 'find_pulse') as find:
            U.update(self.root, confirm=lambda _:self.fail('No confirmation without update'))
            find.assert_not_called()
        self.assertIn('Обновлений нет', self.output.getvalue())
        self.publish()
        with patch.object(U, 'stop_pulse') as stop:
            U.update(self.root, confirm=lambda _:'нет')
            stop.assert_not_called()
        self.assertEqual(self.head(), self.before)
        self.assertFalse((self.root/'PulseUpdateBackups').exists())

    def test_dirty_tracked_and_untracked_files_are_not_removed(self):
        (self.root/'page.html').write_text('my local changes')
        self.publish()
        with self.assertRaisesRegex(U.UpdateError, 'несохранённые'):
            U.update(self.root)
        self.assertEqual((self.root/'page.html').read_text(), 'my local changes')
        (self.root/'page.html').write_text('old UI')
        (self.root/'notes.txt').write_text('keep me')
        with self.assertRaisesRegex(U.UpdateError, 'несохранённые'):
            U.update(self.root)
        self.assertTrue((self.root/'notes.txt').exists())
        self.assertEqual(self.head(), self.before)

    def test_wrong_branch_and_diverged_main_stop_before_confirmation(self):
        self.run_git(self.root, 'switch', '-c', 'my-work')
        with self.assertRaisesRegex(U.UpdateError, 'не ветка main'):
            U.update(self.root)
        self.run_git(self.root, 'switch', 'main')
        (self.root/'local.txt').write_text('local commit')
        self.run_git(self.root, 'add', 'local.txt');self.run_git(self.root, 'commit', '-m', 'local')
        local=self.head();self.publish()
        with self.assertRaisesRegex(U.UpdateError, 'локальные коммиты'):
            U.update(self.root)
        self.assertEqual(self.head(), local)

    def test_auth_failure_explains_setup_without_printing_remote_credentials(self):
        self.run_git(self.root, 'config', f'url.file://{self.remote}.insteadOf', 'unused')
        original=subprocess.run
        with patch.object(U.subprocess, 'run', wraps=subprocess.run) as run:
            def fail_fetch(args, **kwargs):
                if 'fetch' in args:
                    return subprocess.CompletedProcess(args,128,b'',b'Authentication failed TOKEN_SHOULD_NOT_APPEAR')
                return original(args,**kwargs)
            run.side_effect=fail_fetch
            with self.assertRaisesRegex(U.UpdateError,'gh auth login') as err:
                U.update(self.root)
        self.assertNotIn('TOKEN_SHOULD_NOT_APPEAR',str(err.exception))
        self.assertEqual(self.head(), self.before)
        with patch.object(U.subprocess,'run',return_value=subprocess.CompletedProcess(['git'],69,b'',b'xcrun: error: invalid active developer path')):
            with self.assertRaisesRegex(U.UpdateError,'xcode-select --install'):
                U.git(self.root,'fetch','origin')

    def test_live_interface_update_keeps_pid_and_backs_up_data(self):
        proc,port=self.server();target=self.publish()
        with patch.object(U,'stop_pulse') as stop,patch.object(U,'restart_pulse') as restart:
            U.update(self.root,confirm=lambda _:'ДА')
            stop.assert_not_called();restart.assert_not_called()
        self.assertIsNone(proc.poll());self.assertTrue(U.pulse_responds(port));self.assertEqual(self.head(),target)
        copies=list((self.root/'PulseUpdateBackups').glob('data-*'))
        self.assertEqual(len(copies),1);self.assertTrue(json.loads((copies[0]/'backup-status.json').read_text())['complete'])
        self.assertFalse(U.git(self.root,'status','--porcelain').stdout)

    def test_python_update_restarts_exact_launch_and_leaves_foreign_server_running(self):
        proc,port=self.server()
        foreign=self.base/'Foreign';foreign.mkdir();(foreign/'server.py').write_text(SERVER.format(version='foreign'))
        other,_=self.server(foreign)
        target=self.publish('server.py',SERVER.format(version='new'))
        with patch.object(U,'restart_pulse',side_effect=self.restart):
            U.update(self.root,confirm=lambda _:'да')
        proc.wait(timeout=5)
        self.assertIsNone(other.poll());self.assertEqual(self.head(),target)
        self.assertTrue(U.pulse_responds(port));self.assertTrue(U.owns_listener(self.children[-1].pid,port))
        launches=[json.loads(line) for line in (self.root/'launches.jsonl').read_text().splitlines()]
        self.assertEqual(launches[0],launches[1]);self.assertEqual(launches[1]['marker'],'launch preserved')
        self.assertIn('Прежняя ссылка для учеников НЕ подтверждена',self.output.getvalue())

    def test_backup_failure_prevents_pull_and_restarts_old_server(self):
        proc,port=self.server();self.publish('server.py',SERVER.format(version='new'))
        original=U.restart_pulse
        def restart(proc, log):
            child=original(proc,log);self.children.append(child);return child
        with patch.object(U,'backup_data',side_effect=U.UpdateError('Копия не удалась')),patch.object(U,'restart_pulse',side_effect=restart):
            with self.assertRaisesRegex(U.UpdateError,'Копия не удалась'):
                U.update(self.root,confirm=lambda _:'да')
        proc.wait(timeout=5);self.assertEqual(self.head(),self.before);self.assertTrue(U.pulse_responds(port))

    def test_pull_failure_keeps_backup_and_restarts_old_server(self):
        proc,port=self.server();self.publish('server.py',SERVER.format(version='new'))
        original_git=U.git;original_restart=U.restart_pulse
        def reject(root,*args,**kwargs):
            if 'pull' in args:raise U.UpdateError('git pull --ff-only не выполнен')
            return original_git(root,*args,**kwargs)
        def restart(proc,log):
            child=original_restart(proc,log);self.children.append(child);return child
        with patch.object(U,'git',side_effect=reject),patch.object(U,'restart_pulse',side_effect=restart):
            with self.assertRaisesRegex(U.UpdateError,'pull'):
                U.update(self.root,confirm=lambda _:'да')
        proc.wait(timeout=5);self.assertEqual(self.head(),self.before);self.assertTrue(U.pulse_responds(port))
        self.assertEqual(len(list((self.root/'PulseUpdateBackups').glob('data-*'))),1)

    def test_pins_reviewed_commit_even_if_remote_advances_after_confirmation(self):
        proc,_=self.server();reviewed=self.publish()
        def confirm(_):
            self.publish('server.py',SERVER.format(version='later server update'))
            return 'да'
        U.update(self.root,confirm=confirm)
        self.assertEqual(self.head(),reviewed);self.assertIsNone(proc.poll())
        self.assertIn('old', (self.root/'server.py').read_text())

    def test_dirty_after_confirmation_prevents_backup_and_pull(self):
        self.publish()
        def confirm(_):
            (self.root/'page.html').write_text('edited during confirmation');return 'да'
        with self.assertRaisesRegex(U.UpdateError,'несохранённые'):
            U.update(self.root,confirm=confirm)
        self.assertEqual(self.head(),self.before);self.assertFalse((self.root/'PulseUpdateBackups').exists())

    def test_live_wal_backup_is_consistent_and_retains_other_files_and_old_copies(self):
        data=self.root/'data';data.mkdir();(data/'teacher.txt').write_text('fixture secret')
        db=data/'pulse.sqlite3';conn=sqlite3.connect(db)
        conn.execute('PRAGMA journal_mode=WAL');conn.execute('CREATE TABLE pairs(a,b)')
        conn.execute('INSERT INTO pairs VALUES(0,0)');conn.commit()
        stop=threading.Event();errors=[]
        def writer():
            try:
                with sqlite3.connect(db) as live:
                    n=0
                    while not stop.is_set():
                        n+=1;live.execute('UPDATE pairs SET a=?,b=?',(n,n));live.commit();time.sleep(.002)
            except Exception as exc:errors.append(exc)
        thread=threading.Thread(target=writer);thread.start()
        try:
            one=U.backup_data(self.root,self.before)
            with sqlite3.connect(one/'data/pulse.sqlite3') as copy:
                self.assertEqual(copy.execute('PRAGMA integrity_check').fetchone()[0],'ok')
                a,b=copy.execute('SELECT a,b FROM pairs').fetchone();self.assertEqual(a,b)
            self.assertEqual((one/'data/teacher.txt').read_text(),'fixture secret')
            two=U.backup_data(self.root,self.before);self.assertNotEqual(one,two);self.assertTrue(one.exists())
            self.assertFalse(U.git(self.root,'status','--porcelain').stdout)
        finally:
            stop.set();thread.join();conn.close()
        self.assertEqual(errors,[])

    def test_corrupt_database_prevents_update_and_marks_copy_incomplete(self):
        data=self.root/'data';data.mkdir();(data/'pulse.sqlite3').write_bytes(b'broken database')
        self.publish()
        with self.assertRaises(sqlite3.DatabaseError):
            U.update(self.root,confirm=lambda _:'да')
        self.assertEqual(self.head(),self.before)
        statuses=list((self.root/'PulseUpdateBackups').glob('data-*/backup-status.json'))
        self.assertEqual(len(statuses),1);self.assertFalse(json.loads(statuses[0].read_text())['complete'])

    def test_new_data_file_during_copy_prevents_update(self):
        data=self.root/'data';data.mkdir();(data/'note.txt').write_text('original')
        self.publish();original=shutil.copy2
        def changing(source,target):
            result=original(source,target)
            (data/'new-upload.txt').write_text('arrived during backup')
            return result
        with patch.object(U.shutil,'copy2',side_effect=changing):
            with self.assertRaisesRegex(U.UpdateError,'изменился состав'):
                U.update(self.root,confirm=lambda _:'да')
        self.assertEqual(self.head(),self.before);self.assertTrue((data/'new-upload.txt').exists())

    def test_symlink_and_git_tracked_backups_are_refused(self):
        data=self.root/'data';data.mkdir();(data/'external').symlink_to(self.base/'outside')
        with self.assertRaisesRegex(U.UpdateError,'ссылка'):
            U.backup_data(self.root,self.before)
        (data/'external').unlink()
        (self.root/'PulseUpdateBackups'/'tracked.txt').write_text('not private')
        self.run_git(self.root,'add','-f','PulseUpdateBackups/tracked.txt')
        with self.assertRaisesRegex(U.UpdateError,'вне отслеживаемых'):
            U.backup_data(self.root,self.before)

    def test_pid_reuse_is_not_signalled(self):
        proc=U.Process(123,'/python',['python','server.py'],self.root,'old',{})
        changed=U.Process(123,'/python',['python','server.py'],self.root,'new',{})
        with patch.object(U,'process_info',return_value=changed),patch.object(U.os,'kill') as kill:
            with self.assertRaisesRegex(U.UpdateError,'изменился'):
                U.stop_pulse(proc)
            kill.assert_not_called()

    def test_maintenance_command_is_never_replayed(self):
        child,_=self.server()
        proc=U.process_info(child.pid)
        proc.args=[sys.executable,'server.py','--reset-password']
        with patch.object(U,'process_info',return_value=proc),patch.object(U.os,'kill') as kill:
            with self.assertRaisesRegex(U.UpdateError,'служебный'):
                U.find_pulse(self.root)
            kill.assert_not_called()

    def test_mac_argv_parser_preserves_spaces_and_empty_arguments(self):
        executable='/Applications/Python Folder/Python'
        args=['python3','/Users/teacher/Pulse with spaces/server.py','--tunnel','--port','3000','']
        raw=struct.pack('=i',len(args))+os.fsencode(executable)+b'\0\0\0'
        raw+=b'\0'.join(os.fsencode(a) for a in args)+b'\0PATH=/usr/bin\0HOME=/Users/teacher\0PULSE_MAC_KEYCHAIN=1\0\0'
        exe,parsed,env=U.mac_arguments(raw)
        self.assertEqual(exe,executable);self.assertEqual(parsed,args);self.assertEqual(env['PULSE_MAC_KEYCHAIN'],'1')

    def test_command_entry_point_in_folder_with_spaces(self):
        result=subprocess.run([str(self.root/'Обновить Pulse.command')],cwd=self.base,
                              stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=15)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        self.assertIn('Обновлений нет',result.stdout)
        self.assertIn('Окно оставлено открытым',result.stdout)
        self.assertFalse((self.root/'PulseUpdateBackups').exists())

    def test_process_started_during_confirmation_is_not_stopped(self):
        self.publish('server.py',SERVER.format(version='new'))
        def confirm(_):
            self.server();return 'да'
        with patch.object(U,'stop_pulse') as stop:
            with self.assertRaisesRegex(U.UpdateError,'изменился запущенный процесс'):
                U.update(self.root,confirm=confirm)
            stop.assert_not_called()
        self.assertIsNone(self.children[0].poll());self.assertEqual(self.head(),self.before)

    def test_multiple_servers_or_custom_data_require_manual_handling(self):
        self.server();self.server()
        with self.assertRaisesRegex(U.UpdateError,'несколько серверов'):
            U.find_pulse(self.root)
        self.stop_children()
        port=12345
        child=subprocess.Popen([sys.executable,'-B','server.py','--tunnel','--port',str(port)],cwd=self.root,
                               env={**os.environ,'PULSE_DATA':str(self.base/'custom')},
                               stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        self.children.append(child)
        # /proc/cmdline is available immediately; the HTTP listener is irrelevant.
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            try:
                with self.assertRaisesRegex(U.UpdateError,'другую папку данных'):
                    U.find_pulse(self.root)
                break
            except AssertionError:
                time.sleep(.03)
        else:self.fail('Could not inspect custom-data process')


if __name__ == '__main__':
    unittest.main()
