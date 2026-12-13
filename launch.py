"""Start the loopback service once, optionally opening the editor."""

import json
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import build_opener, ProxyHandler
from urllib.error import URLError
import webbrowser

BASE = Path(__file__).resolve().parent
URL = "http://127.0.0.1:8731/"
client = build_opener(ProxyHandler({}))


def online():
    try:
        with client.open(URL + "api/state", timeout=3) as response:
            state = json.load(response)
            return bool(state["project"]["tracks"] and state["revision"])
    except URLError as error:
        if isinstance(error.reason, ConnectionRefusedError):
            return False
        raise


def ensure_server():
    if online():
        return
    log = BASE / "studio.log"
    with log.open("wb") as out:
        server = subprocess.Popen(
            [sys.executable, "-B", str(BASE / "server.py")],
            cwd=BASE,
            stdout=out,
            stderr=out,
            stdin=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        )
    until = time.monotonic() + 35
    while not online():
        if server.poll() is not None or time.monotonic() > until:
            raise RuntimeError(f"Startup failed. See {log}")
        time.sleep(0.2)


if __name__ == "__main__":
    ensure_server()
    print(URL)
    if "--headless" not in sys.argv:
        webbrowser.open(URL)
