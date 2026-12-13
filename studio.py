"""Shared GUI and AI edit history. Every edit creates a newly validated document."""

from collections import deque
from pathlib import Path
import json
from score import Model, Project, Track, Tick, Note, Name, uid, ROOT
import audio


class Selection(Model):
    track: str
    start: Tick
    end: Tick


class Operation(Model):
    op: str
    track: str = ""
    fields: dict = {}
    start: Tick = 0
    end: Tick | None = None
    notes: list[Note] = []


def edit(project, changes):
    doc = project.model_dump()
    for change in changes:
        tr = next((t for t in doc["tracks"] if t["id"] == change.track), None)
        if change.op == "project":
            if "tracks" in change.fields:
                raise ValueError("请使用轨道编辑操作")
            doc.update(change.fields)
        elif change.op == "add":
            doc["tracks"].append(Track.model_validate(change.fields).model_dump())
        elif not tr:
            raise ValueError("轨道不存在")
        elif change.op == "track":
            if {"notes", "id"} & change.fields.keys():
                raise ValueError("请用 replace 编辑音符，ID 不能修改")
            tr.update(change.fields)
        elif tr["locked"]:
            raise ValueError("轨道已锁定")
        elif change.op == "remove":
            doc["tracks"].remove(tr)
        elif change.op == "replace":
            start, end = change.start, change.end
            if end is None:
                end = 100_000_001
            if end <= start or any(not start <= n[0] < end for n in change.notes):
                raise ValueError("音符起点必须在替换范围内")
            tr["notes"] = [n for n in tr["notes"] if not start <= n[0] < end] + change.notes
        else:
            raise ValueError(f"未知操作 {change.op}")
    return Project.model_validate(doc)


class Command(Model):
    action: str
    revision: str
    changes: list[Operation] = []
    name: Name | None = None
    key: str = ""
    selection: Selection | None = None
    source: str = "gui"


def atomic(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf8")
    tmp.replace(path)


def read(path):
    return Project.model_validate_json(path.read_bytes())


class Studio:
    def __init__(self, base: Path):
        self.base = base
        self.projects = base / "projects"
        self.active = base / "active.txt"
        self.revision = uid()
        self.undo = deque(maxlen=50)
        self.redo = deque(maxlen=50)
        self.transport = None
        self.agent = None
        if self.active.exists():
            key = self.active.read_text().strip()
            self.open(key, read(self.path(key)))
        else:
            self.open(uid(), read(ROOT / "demo.json"))

    def path(self, key):
        if len(key) != 16 or any(c not in "abcdef0123456789" for c in key):
            raise ValueError("工程编号无效")
        return self.projects / key / "project.json"

    @property
    def versions(self):
        return self.path(self.key).parent / "versions"

    def commit(self, doc):
        for track in doc.tracks:
            if track.instrument not in audio.presets:
                raise ValueError(f"不可用的音色 {track.instrument}，请检查本地音源")
        atomic(self.path(self.key), doc.model_dump_json(indent=2))
        self.doc = doc
        self.revision = uid()
        if self.selection.end > doc.end or all(t.id != self.selection.track for t in doc.tracks):
            self.reset_selection(doc)

    def reset_selection(self, doc):
        self.selection = Selection(track=doc.tracks[0].id, start=0, end=min(doc.end, doc.bar * 4))

    def open(self, key, doc):
        for tr in doc.tracks:
            if tr.instrument not in audio.presets:
                raise ValueError(f"缺少音色 {tr.instrument}")
        path = self.path(key)
        if not path.exists():
            atomic(path, doc.model_dump_json(indent=2))
        atomic(self.active, key)
        self.key = key
        self.doc = doc
        self.revision = uid()
        self.reset_selection(doc)
        self.undo.clear()
        self.redo.clear()
        self.transport = None

    def info(self):
        return dict(
            key=self.key,
            revision=self.revision,
            undo=bool(self.undo),
            redo=bool(self.redo),
            selection=self.selection.model_dump(),
            transport=self.transport,
            agent=self.agent,
        )

    def state(self):
        return dict(
            **self.info(),
            project=self.doc.model_dump(),
            projects=[
                dict(key=f.parent.name, name=json.loads(f.read_text(encoding="utf8"))["name"])
                for f in self.projects.glob("*/project.json")
            ],
            versions=[
                dict(key=f.stem, name=json.loads(f.read_text(encoding="utf8"))["name"])
                for f in sorted(
                    self.versions.glob("*.json"), key=lambda f: f.stat().st_mtime, reverse=True
                )
            ],
        )

    def check(self, revision):
        if self.revision != revision:
            raise ValueError("工程已更新，请先读取最新版本")

    def apply(self, c: Command):
        self.check(c.revision)
        a = c.action
        if c.selection:
            self.doc.track(c.selection.track)
            if not 0 <= c.selection.start < c.selection.end <= self.doc.end:
                raise ValueError("选区超出工程")
        if a == "select":
            if c.selection is None:
                raise ValueError("缺少选区")
            self.selection = c.selection
        elif a in ("play", "stop"):
            self.transport = dict(
                id=uid(), action=a, selection=(c.selection or self.selection).model_dump()
            )
        elif a == "open":
            self.open(c.key, read(self.path(c.key)))
        elif a == "new":
            self.open(uid(), Project(name=c.name, tracks=[Track(name="钢琴")]))
        elif a == "demo":
            self.open(uid(), read(ROOT / "demo.json"))
        elif a == "snapshot":
            if not c.name:
                raise ValueError("请输入版本名")
            atomic(
                self.versions / (uid() + ".json"),
                json.dumps(dict(name=c.name, score=self.doc.model_dump()), ensure_ascii=False),
            )
            self.revision = uid()
        elif a in ("undo", "redo"):
            src, dst = (self.undo, self.redo) if a == "undo" else (self.redo, self.undo)
            if not src:
                raise ValueError("没有可恢复的操作")
            prev = self.doc
            self.commit(src[-1])
            src.pop()
            dst.append(prev)
        elif a in ("edit", "restore"):
            if a == "restore":
                if not c.key.isalnum():
                    raise ValueError("版本编号无效")
                doc = Project.model_validate(
                    json.loads((self.versions / (c.key + ".json")).read_text(encoding="utf8"))["score"]
                )
            else:
                if not c.changes:
                    raise ValueError("没有修改")
                if c.source == "ai" and any(
                    op.op == "track" and "locked" in op.fields for op in c.changes
                ):
                    raise ValueError("请在编辑器中调整轨道锁")
                doc = edit(self.doc, c.changes)
            before = self.doc
            self.commit(doc)
            self.undo.append(before)
            self.redo.clear()
        else:
            raise ValueError("未知指令")
        if c.source == "ai":
            self.agent = dict(id=uid(), action=a)
        return self.info() if a in ("select", "play", "stop") else self.state()
