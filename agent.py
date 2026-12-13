"""Astraeon stdio MCP server and local CLI, sharing the editor's live project."""

from pathlib import Path
import inspect
import json
import sys
from typing import Literal
from urllib.request import build_opener, ProxyHandler, Request
from urllib.error import HTTPError
from urllib.parse import urlencode

from mcp.server.fastmcp import FastMCP
from launch import ensure_server
from studio import Operation, Selection
from score import PPQ

mcp = FastMCP("Astraeon Music Studio")
http = build_opener(ProxyHandler({}))
tools = {}


def tool(fn):
    tools[fn.__name__] = fn
    return mcp.tool()(fn)


def call(path, body=None):
    if isinstance(body, dict):
        body = json.dumps(body).encode()
    req = Request(
        "http://127.0.0.1:8731/api/" + path, data=body, headers={"Content-Type": "application/json"}
    )
    try:
        with http.open(req, timeout=600) as response:
            return json.load(response)
    except HTTPError as e:
        raise ValueError(e.read().decode()) from e


def summary(s):
    p = s["project"]
    for tr in p["tracks"]:
        tr["note_count"] = len(tr.pop("notes"))
    return {
        k: s[k]
        for k in ("revision", "key", "selection", "project", "projects", "versions", "undo", "redo")
    } | {"ppq": PPQ}


def send(action, revision, **kwargs):
    s = call("command", dict(action=action, source="ai", revision=revision, **kwargs))
    return summary(s) if "project" in s else s


@tool
def get_project() -> dict:
    """Current revision, selection, instruments, mixer, tempo map, track IDs, projects and versions. All times are absolute ticks at 960 PPQ."""
    return summary(call("state"))


@tool
def list_instruments() -> dict:
    """Available synth IDs and soundfont bank/program IDs."""
    return call("state")["presets"]


@tool
def read_score(track: str | None = None, start: int | None = None, end: int | None = None) -> dict:
    """Read note onsets in [start,end), defaulting to current GUI selection. Track '*' gets all. Each note is [tick,length,pitch,velocity]."""
    s = call("state")
    sel = s["selection"]
    a = sel["start"] if start is None else start
    b = sel["end"] if end is None else end
    key = track or sel["track"]
    notes = {
        tr["id"]: [n for n in tr["notes"] if a <= n[0] < b]
        for tr in s["project"]["tracks"]
        if key in ("*", tr["id"])
    }
    if not notes or a < 0 or a >= b:
        raise ValueError("Track or range invalid")
    return dict(revision=s["revision"], start=a, end=b, notes=notes)


@tool
def apply_edits(revision: str, changes: list[Operation]) -> dict:
    """One undoable transaction. op=project fields: name, bars, meter, tempo [[tick,bpm]], markers [[tick,label]]. op=add fields: name, instrument, optional id and notes. op=track needs track ID and fields (name,instrument,volume 0..1,pan -1..1,reverb 0..1,mute,solo). op=remove needs track ID. op=replace needs track ID, absolute start/end (exclusive) and notes [[tick,length,pitch,velocity]]. Omitted bounds replace entire track. Locked track notes cannot change."""
    return send("edit", revision, changes=[c.model_dump() for c in changes])


@tool
def replace_notes(
    revision: str, track: str, start: int, end: int, notes: list[tuple[int, int, int, int]]
) -> dict:
    """Replace only notes starting in [start,end). Format [absolute tick,duration,pitch 0..127,velocity 1..127]."""
    return send(
        "edit", revision, changes=[dict(op="replace", track=track, start=start, end=end, notes=notes)]
    )


@tool
def select_range(revision: str, track: str, start: int, end: int) -> dict:
    """Select a track and tick range in the GUI."""
    return send("select", revision, selection=dict(track=track, start=start, end=end))


@tool
def transport(revision: str, action: Literal["play", "stop"], selection: Selection | None = None) -> dict:
    """Request browser playback of the selected mix or stop. Needs an open browser with audio enabled."""
    return send(action, revision, selection=selection.model_dump() if selection else None)


@tool
def history(revision: str, action: Literal["undo", "redo"]) -> dict:
    """Undo/redo a complete edit, including manual edits."""
    return send(action, revision)


@tool
def save_version(revision: str, name: str) -> dict:
    """Persist a named snapshot. Changes revision."""
    return send("snapshot", revision, name=name)


@tool
def restore_version(revision: str, key: str) -> dict:
    """Load a snapshot as an undoable edit, including track locks and mixer state."""
    return send("restore", revision, key=key)


@tool
def create_project(revision: str, name: str) -> dict:
    """Create and activate a blank project. Current project stays on disk, undo history resets."""
    return send("new", revision, name=name)


@tool
def open_project(revision: str, key: str) -> dict:
    """Switch project by saved project key. Resets undo history."""
    return send("open", revision, key=key)


@tool
def import_midi(revision: str, path: str) -> dict:
    """Import a local standard MIDI into a new project."""
    file = Path(path)
    if file.suffix.lower() not in (".mid", ".midi") or file.stat().st_size > 16 * 1024 * 1024:
        raise ValueError("Expected .mid/.midi up to 16 MB")
    return summary(call("midi?" + urlencode(dict(name=file.stem, revision=revision)), file.read_bytes()))


@tool
def render_preview(revision: str, start: int, end: int, stem: str | None = None) -> dict:
    """Render a WAV audition for the mix or a single track, with peak and RMS in dBFS. Returns local file path."""
    return call("export", dict(revision=revision, format="wav", start=start, end=end, stem=stem))


@tool
def export_music(revision: str, format: Literal["mid", "wav", "mp3"], stem: str | None = None) -> dict:
    """Export a complete score as MIDI, or a full mix or single audio track. Returns local path. MIDI includes all tracks."""
    return call("export", dict(revision=revision, format=format, stem=stem))


if __name__ == "__main__":
    if sys.argv[1:] != ["--help"]:
        ensure_server()
    if len(sys.argv) == 1:
        mcp.run(transport="stdio")
    elif sys.argv[1] == "--help":
        for name, fn in tools.items():
            print(name, inspect.signature(fn))
    else:
        fn = tools[sys.argv[1]]
        arg = sys.argv[2] if len(sys.argv) > 2 else "{}"
        values = json.load(sys.stdin) if arg == "-" else json.loads(arg)
        from pydantic import validate_call

        print(json.dumps(validate_call(fn)(**values), ensure_ascii=False, indent=2))
