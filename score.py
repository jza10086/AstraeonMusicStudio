"""A score uses absolute integer ticks. Notes are (start, length, pitch, velocity)."""

from bisect import bisect_right
from collections import defaultdict, deque
from io import BytesIO
from pathlib import Path
from typing import Annotated
from uuid import uuid4

import mido
from pydantic import BaseModel, ConfigDict, Field, model_validator

PPQ = 960
ROOT = Path(__file__).resolve().parent
Tick = Annotated[int, Field(ge=0, le=100_000_000)]
Length = Annotated[int, Field(gt=0, le=100_000_000)]
Pitch = Annotated[int, Field(ge=0, le=127)]
Velocity = Annotated[int, Field(ge=1, le=127)]
Level = Annotated[float, Field(ge=0, le=1)]
Name = Annotated[str, Field(min_length=1, max_length=96)]
Note = tuple[Tick, Length, Pitch, Velocity]
BUILTINS = {
    "piano": ("原声钢琴", 0),
    "keys": ("柔和电钢琴", 4),
    "bell": ("玻璃钟琴", 10),
    "guitar": ("尼龙吉他", 24),
    "bass": ("指弹贝斯", 33),
    "strings": ("弦乐合奏", 48),
    "flute": ("长笛", 73),
    "lead": ("模拟主音", 80),
    "pad": ("暖色铺底", 89),
    "drums": ("原声鼓组", 0),
}


def uid():
    return uuid4().hex[:16]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Track(Model):
    id: str = Field(default_factory=uid, pattern=r"^[a-zA-Z0-9_-]{1,48}$")
    name: Name
    instrument: str = "piano"
    volume: Level = 0.75
    pan: float = Field(0, ge=-1, le=1)
    reverb: Level = 0.15
    mute: bool = False
    solo: bool = False
    locked: bool = False
    notes: list[Note] = Field(default_factory=list)

    @model_validator(mode="after")
    def ordered(self):
        self.notes.sort()
        return self


class Project(Model):
    name: Name
    bars: int = Field(16, ge=1, le=4096)
    meter: tuple[int, int] = (4, 4)
    tempo: list[tuple[Tick, Annotated[float, Field(ge=10, le=500)]]] = [(0, 100.0)]
    markers: list[tuple[Tick, Name]] = []
    tracks: list[Track] = Field(min_length=1, max_length=64)

    @property
    def bar(self):
        n, d = self.meter
        return PPQ * 4 * n // d

    @property
    def end(self):
        return self.bar * self.bars

    def track(self, key: str):
        for track in self.tracks:
            if track.id == key:
                return track
        raise ValueError(f"找不到轨道 {key}")

    @model_validator(mode="after")
    def validate_score(self):
        n, d = self.meter
        if not (1 <= n <= 32 and d in (1, 2, 4, 8, 16, 32)):
            raise ValueError("不支持该拍号")
        ticks = [t for t, _ in self.tempo]
        if not ticks or ticks[0] != 0 or ticks != sorted(set(ticks)) or ticks[-1] >= self.end:
            raise ValueError("速度图必须从 0 开始、递增且在工程范围内")
        if len(set(t.id for t in self.tracks)) != len(self.tracks):
            raise ValueError("轨道 ID 重复")
        if any(s + d > self.end for t in self.tracks for s, d, _, _ in t.notes):
            raise ValueError("音符超出工程，请先增加小节数")
        if any(t >= self.end for t, _ in self.markers):
            raise ValueError("段落标记超出工程")
        self.markers.sort()
        return self


class Clock:
    def __init__(self, project: Project):
        self.ticks = []
        self.times = []
        self.rates = []
        for tick, bpm in project.tempo:
            self.times.append(self.seconds(tick) if tick else 0)
            self.ticks.append(tick)
            self.rates.append(60 / (bpm * PPQ))

    def seconds(self, tick):
        i = bisect_right(self.ticks, tick) - 1
        return self.times[i] + (tick - self.ticks[i]) * self.rates[i]


def midi_import(data, name, presets):
    song = mido.MidiFile(file=BytesIO(data), charset="utf8", clip=True)
    if song.type == 2 or song.ticks_per_beat <= 0:
        raise ValueError("只支持按拍计时的标准 MIDI 0 / 1")
    tracks, markers, tempo, meter = [], {}, {0: 120}, (4, 4)
    end = 0
    for part in song.tracks:
        channels, programs, controls = {}, {}, {}
        active = defaultdict(deque)
        tick = 0
        for msg in part:
            tick += msg.time
            t = round(tick * PPQ / song.ticks_per_beat)
            end = max(end, t)
            if msg.type == "set_tempo":
                tempo[t] = round(mido.tempo2bpm(msg.tempo), 4)
            elif msg.type == "time_signature":
                if t and meter != (msg.numerator, msg.denominator):
                    raise ValueError("当前仅支持固定拍号，文件中有拍号变化")
                meter = msg.numerator, msg.denominator
            elif msg.type == "marker" and msg.text.strip():
                markers[t] = msg.text
            elif msg.type == "program_change":
                programs[msg.channel] = msg.program
            elif msg.type == "control_change":
                controls.setdefault((msg.channel, msg.control), msg.value)
            elif msg.type in ("note_on", "note_off"):
                c, pitch = msg.channel, msg.note
                if msg.type == "note_on" and msg.velocity:
                    gm = programs.get(c, 0)
                    key = (c, gm)
                    if key not in channels:
                        inst = (
                            "drums"
                            if c == 9
                            else (
                                next((k for k, (_, p) in BUILTINS.items() if p == gm), None)
                                or [
                                    "piano",
                                    "bell",
                                    "keys",
                                    "guitar",
                                    "bass",
                                    "strings",
                                    "strings",
                                    "lead",
                                    "flute",
                                    "flute",
                                    "lead",
                                    "pad",
                                    "pad",
                                    "guitar",
                                    "bell",
                                    "pad",
                                ][gm // 8]
                            )
                        )
                        sf = "sf:128:0" if c == 9 else f"sf:0:{gm}"
                        if sf in presets:
                            inst = sf
                        channels[key] = Track(
                            name=part.name.strip() or f"轨道 {len(tracks) + len(channels) + 1}",
                            instrument=inst,
                            volume=controls.get((c, 7), 95) / 127,
                            pan=(controls.get((c, 10), 64) - 64) / 64,
                            reverb=controls.get((c, 91), 19) / 127,
                        )
                    active[c, pitch].append((channels[key], t, msg.velocity))
                elif active[c, pitch]:
                    tr, start, vel = active[c, pitch].popleft()
                    tr.notes.append((start, max(1, t - start), pitch, vel))
                    end = max(end, start + 1)
        if any(active.values()):
            raise ValueError("存在没有结束事件的 MIDI 音符")
        tracks.extend(channels.values())
    if not tracks:
        raise ValueError("MIDI 中没有音符")
    bar = PPQ * 4 * meter[0] // meter[1]
    bars = max(1, (end + bar - 1) // bar)
    return Project(
        name=name,
        bars=bars,
        tracks=tracks,
        meter=meter,
        markers=[(t, v) for t, v in markers.items() if t < bars * bar],
        tempo=sorted((t, v) for t, v in tempo.items() if t < bars * bar),
    )


def midi_export(project: Project):
    song = mido.MidiFile(type=1, ticks_per_beat=PPQ, charset="utf8")

    def write(name, events):
        track = song.add_track(name)
        last = 0
        for tick, msg in sorted(events, key=lambda x: x[0]):
            track.append(msg.copy(time=tick - last))
            last = tick
        track.append(mido.MetaMessage("end_of_track", time=project.end - last))

    events = [
        (0, mido.MetaMessage("time_signature", numerator=project.meter[0], denominator=project.meter[1]))
    ]
    events += [(t, mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(v))) for t, v in project.tempo]
    events += [(t, mido.MetaMessage("marker", text=v)) for t, v in project.markers]
    write(project.name, events)
    channels = [i for i in range(16) if i != 9]
    melodic = 0
    for tr in project.tracks:
        if tr.instrument in BUILTINS:
            program = BUILTINS[tr.instrument][1]
            drum = tr.instrument == "drums"
        else:
            _, bank, number = tr.instrument.split(":")
            program = int(number)
            drum = int(bank) == 128
        if not drum and melodic >= len(channels):
            events_port = melodic // 15
        else:
            events_port = 0
        channel = 9 if drum else channels[melodic % 15]
        melodic += int(not drum)
        events = [(0, mido.Message("program_change", channel=channel, program=program))]
        if events_port:
            events.insert(0, (0, mido.MetaMessage("midi_port", port=events_port)))
        for cc, val in [(7, tr.volume), (10, (tr.pan + 1) / 2), (91, tr.reverb)]:
            events.append(
                (0, mido.Message("control_change", channel=channel, control=cc, value=round(127 * val)))
            )
        for t, d, n, v in tr.notes:
            events += [
                (t, mido.Message("note_on", channel=channel, note=n, velocity=v)),
                (t + d, mido.Message("note_off", channel=channel, note=n, velocity=0)),
            ]
        write(tr.name, events)
    out = BytesIO()
    song.save(file=out)
    return out.getvalue()
