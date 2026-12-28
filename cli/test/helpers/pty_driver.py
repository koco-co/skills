#!/usr/bin/env python3
"""Minimal POSIX pseudo-terminal driver for the TUI tests.

Spawns a command attached to a fresh PTY of a fixed size, feeds scripted keys
and waits for expected text in the output. Prints one JSON result object on
stdout. Only the Python standard library is used; this helper is POSIX-only
(the Node test skips it on Windows).
"""

import argparse
import fcntl
import json
import os
import re
import select
import signal
import struct
import sys
import termios
import time
import traceback

ANSI_RE = re.compile(
    rb"\x1b\[[0-9;?]*[ -/]*[@-~]"
    rb"|\x1b\][^\x07]*(?:\x07|\x1b\\)"
    rb"|\x1b[()][A-Za-z0-9]"
    rb"|\x1b[=>]"
)


def strip_ansi(data: bytes) -> str:
    text = ANSI_RE.sub(b"", data).decode("utf-8", errors="replace")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return text


class Session:
    def __init__(self, argv, cwd, cols, rows, log_path, timeout):
        self.argv = argv
        self.cwd = cwd
        self.cols = cols
        self.rows = rows
        self.log_path = log_path
        self.timeout = timeout
        self.master = None
        self.pid = None
        self.raw = bytearray()
        self.buf = bytearray()
        self.status = None
        self.eof = False

    def spawn(self, env):
        master, slave = os.openpty()
        fcntl.ioctl(
            slave,
            termios.TIOCSWINSZ,
            struct.pack("HHHH", self.rows, self.cols, 0, 0),
        )
        pid = os.fork()
        if pid == 0:  # child
            try:
                os.close(master)
                os.setsid()
                fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
                os.dup2(slave, 0)
                os.dup2(slave, 1)
                os.dup2(slave, 2)
                if slave > 2:
                    os.close(slave)
                os.chdir(self.cwd)
                os.execvpe(self.argv[0], self.argv, env)
            finally:
                os._exit(127)
        os.close(slave)
        self.master = master
        self.pid = pid

    def read_once(self, timeout):
        if self.master is None or self.eof:
            time.sleep(min(timeout, 0.02))
            return False
        rlist, _, _ = select.select([self.master], [], [], timeout)
        if not rlist:
            return False
        try:
            chunk = os.read(self.master, 65536)
        except OSError:
            self.eof = True
            return False
        if not chunk:
            self.eof = True
            return False
        self.raw.extend(chunk)
        self.buf.extend(chunk)
        return True

    def drain_quiet(self, seconds=0.05):
        """Consume trailing bytes from the current frame before clearing the wait buffer."""
        deadline = time.time() + seconds
        while time.time() < deadline:
            if not self.read_once(max(0.0, deadline - time.time())):
                break

    def wait_for(self, needle, timeout):
        deadline = time.time() + timeout
        while True:
            if needle in strip_ansi(bytes(self.buf)):
                return True
            if self.eof:
                # One last check after EOF.
                return needle in strip_ansi(bytes(self.buf))
            remaining = deadline - time.time()
            if remaining <= 0:
                return False
            self.read_once(min(0.05, remaining))

    def send(self, text):
        self.drain_quiet(0.06)
        os.write(self.master, text.encode("utf-8"))
        self.buf.clear()

    def poll_exit(self):
        if self.status is not None:
            return self.status
        if self.pid is None:
            return None
        try:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
        except ChildProcessError:
            self.status = {"exitCode": None, "signal": None}
            return self.status
        if pid == 0:
            return None
        if os.WIFEXITED(status):
            self.status = {"exitCode": os.WEXITSTATUS(status), "signal": None}
        elif os.WIFSIGNALED(status):
            self.status = {"exitCode": None, "signal": os.WTERMSIG(status)}
        else:
            self.status = {"exitCode": None, "signal": None}
        return self.status

    def wait_exit(self, timeout):
        deadline = time.time() + timeout
        while time.time() < deadline:
            status = self.poll_exit()
            self.read_once(0.03)
            if status is not None:
                # Drain any remaining output after process exit.
                for _ in range(50):
                    if not self.read_once(0.02):
                        break
                return status
        try:
            os.kill(self.pid, signal.SIGKILL)
        except OSError:
            pass
        return None

    def close(self):
        if self.log_path:
            try:
                with open(self.log_path, "wb") as handle:
                    handle.write(bytes(self.raw))
            except OSError:
                pass
        if self.master is not None:
            try:
                os.close(self.master)
            except OSError:
                pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cwd", required=True)
    parser.add_argument("--cols", type=int, default=80)
    parser.add_argument("--rows", type=int, default=24)
    parser.add_argument("--log", default=None)
    parser.add_argument("--steps", required=True)
    parser.add_argument("--timeout", type=float, default=20.0)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()

    command = args.command
    if command and command[0] == "--":
        command = command[1:]
    if not command:
        print(json.dumps({"ok": False, "error": "no command given"}))
        return 0

    with open(args.steps, "r", encoding="utf-8") as handle:
        steps = json.load(handle)

    env = os.environ.copy()
    env.setdefault("TERM", "xterm-256color")
    env["TERM"] = "xterm-256color"

    session = Session(command, args.cwd, args.cols, args.rows, args.log, args.timeout)
    result = {"ok": False, "exitCode": None, "signal": None, "steps": len(steps)}
    try:
        session.spawn(env)
        for index, step in enumerate(steps):
            wait = step.get("wait")
            if wait:
                timeout = float(step.get("timeout", args.timeout))
                if not session.wait_for(wait, timeout):
                    tail = strip_ansi(bytes(session.buf))[-1200:]
                    result["error"] = "timeout waiting for %r at step %d" % (wait, index)
                    result["tail"] = tail
                    return_code = session.poll_exit()
                    result["exitCode"] = return_code["exitCode"] if return_code else None
                    return_code = session.wait_exit(1.0)
                    if return_code:
                        result["exitCode"] = return_code["exitCode"]
                        result["signal"] = return_code["signal"]
                    return finish(session, result)
            send = step.get("send")
            if send:
                session.send(send)
            if step.get("sleep"):
                time.sleep(float(step["sleep"]))
        status = session.wait_exit(args.timeout)
        if status is None:
            result["error"] = "timeout waiting for process exit"
            return finish(session, result)
        result["ok"] = True
        result["exitCode"] = status["exitCode"]
        result["signal"] = status["signal"]
        return finish(session, result)
    except Exception as exc:  # noqa: BLE001 - report any driver failure as JSON
        result["error"] = "%s: %s" % (type(exc).__name__, exc)
        result["trace"] = traceback.format_exc()
        try:
            session.wait_exit(1.0)
        except Exception:  # noqa: BLE001
            pass
        return finish(session, result)


def finish(session, result):
    session.close()
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
