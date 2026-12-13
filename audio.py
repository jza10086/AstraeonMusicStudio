"""One time base and renderer for transport, offline export and individual stems."""

import io
import math
import subprocess
import threading
import wave
from functools import lru_cache

import numpy as np
from numpy import exp, sin, pi
from tinysoundfont import Synth

from score import ROOT, Clock, BUILTINS, Project, midi_export

RATE = 44100
SOUNDS = ROOT / "data/sounds"
presets = {key: title for key, (title, _) in BUILTINS.items()}
sf_lock = threading.Lock()
synth = Synth(samplerate=RATE)
font = None


def load_font():
    global font
    SOUNDS.mkdir(parents=True, exist_ok=True)
    files = sorted(SOUNDS.glob("*.sf2"))
    if files:
        font = synth.sfload(files[0].read_bytes())
        for bank in (0, 128):
            for program in range(128):
                name = synth.sfpreset_name(font, bank, program)
                if name:
                    presets[f"sf:{bank}:{program}"] = name
        return files[0].name


def drum(m, t):
    noise = np.random.default_rng(m).standard_normal(len(t), dtype=np.float32)
    bright = np.diff(noise, prepend=np.float32(0))
    if m in (35, 36):
        return 0.29 * np.tanh(1.7 * sin(2 * pi * (48 * t + 2.6 * (1 - exp(-28 * t))))) * exp(-9 * t)
    if m in (38, 40):
        return (0.13 * sin(1210 * t) + 0.082 * noise) * exp(-16 * t)
    if m in (42, 44, 46, 49, 51, 57, 70):
        decay = {46: 10, 49: 3, 51: 6, 57: 4, 70: 24}.get(m, 42)
        return 0.033 * bright * exp(-decay * t) * (1 - exp(-520 * t))
    f = 375 * 2 ** ((m - 55) / 25)
    return (0.115 * sin(2 * pi * f * t) + 0.052 * sin(2 * pi * f * 2.35 * t) + 0.053 * noise) * exp(
        -(42 if m >= 60 else 27) * t
    )


def oscillator(kind, m, length, t):
    if kind == "drums":
        return drum(m, t)
    a = 2 * pi * 440 * 2 ** ((m - 69) / 12) * t
    if kind == "keys":
        x = (
            0.117
            * (sin(a + 1.23 * sin(2 * a) * exp(-5 * t)) + 0.17 * sin(a * 2.002) * exp(-2 * t))
            * exp(-0.95 * t)
        )
    elif kind == "bell":
        x = 0.142 * (sin(a) + 0.21 * sin(2.003 * a) + 0.19 * sin(4.09 * a) * exp(-6 * t)) * exp(-1.35 * t)
    elif kind == "guitar":
        x = (
            0.158
            * (sin(a) + 0.43 * sin(2 * a) * exp(-2 * t) + 0.17 * sin(3.005 * a) * exp(-5 * t))
            * exp(-2.2 * t)
        )
    elif kind == "bass":
        x = (
            0.22
            * np.tanh(1.45 * sin(a) + 0.37 * sin(2 * a) + 0.19 * sin(3 * a) * exp(-2 * t))
            * exp(-0.57 * t)
        )
    elif kind in ("pad", "strings"):
        a += 0.24 * sin(4 * t)
        x = 0.044 * (
            sin(a * 0.9973) + sin(a * 1.003) + 0.38 * sin(2 * a) + 0.22 * sin(3 * a) + 0.13 * sin(5 * a)
        )
    elif kind == "flute":
        a += 0.27 * sin(32 * t) * np.minimum(1, t * 3)
        x = 0.116 * (sin(a) + 0.22 * sin(2 * a) + 0.11 * sin(3 * a))
    elif kind == "lead":
        x = 0.096 * np.tanh(1.4 * sin(a) + 0.41 * sin(3 * a) + 0.32 * sin(a * 1.004))
    else:
        x = (
            0.11
            * (
                sin(a)
                + 0.4 * sin(2.001 * a)
                + 0.25 * sin(3.002 * a)
                + 0.19 * sin(a * 1.003)
                + 0.13 * sin(5.008 * a) * exp(-3 * t)
            )
            * exp(-1.04 * t)
        )
    attack, release = {
        "strings": (0.054, 0.14),
        "pad": (0.13, 0.21),
        "flute": (0.017, 0.065),
        "bell": (0.002, 0.18),
        "bass": (0.005, 0.047),
    }.get(kind, (0.003, 0.095))
    return x * (1 - exp(-t / attack)) * exp(-np.maximum(t - length, 0) / release)


@lru_cache(maxsize=160)
def sample(inst, pitch, velocity, frames):
    tail = int(1.15 * RATE)
    if inst.startswith("sf:"):
        _, bank, number = inst.split(":")
        with sf_lock:
            synth.sounds_off()
            synth.generate_simple(2048)
            synth.program_select(0, font, int(bank), int(number), bank == "128")
            synth.noteon(0, pitch, velocity)
            held = synth.generate_simple(frames)
            synth.noteoff(0, pitch)
            final = synth.generate_simple(tail)
        x = np.concatenate([np.frombuffer(v, "<f4").reshape(-1, 2) for v in (held, final)])
        x *= 1.5
    else:
        t = np.arange(frames + tail, dtype="f") / RATE
        x = (oscillator(inst, pitch, frames / RATE, t) * (velocity / 100))[:, None]
    x[-220:] *= np.linspace(1, 0, 220, dtype="f")[:, None]
    return x


def render(p: Project, start, end, stem=None, tail=False):
    if not 0 <= start < end <= p.end:
        raise ValueError("无效的渲染范围")
    clock = Clock(p)
    first = round(clock.seconds(start) * RATE)
    last = round(clock.seconds(end) * RATE)
    length = last - first + (int(1.4 * RATE) if tail else 0)
    if length > RATE * 720:
        raise ValueError("一次渲染请控制在 12 分钟以内，可选择较短的范围")
    pre = round(0.56 * RATE)
    mix = np.zeros((length, 2), dtype="f")
    room = np.zeros((length + pre, 2), dtype="f")
    solos = any(tr.solo for tr in p.tracks)
    for tr in p.tracks:
        if stem is None and (tr.mute or (solos and not tr.solo)):
            continue
        if stem is not None and tr.id != stem:
            continue
        gains = np.array([math.sqrt(1 - tr.pan), math.sqrt(1 + tr.pan)], dtype="f") * tr.volume
        part = np.zeros_like(room)
        for s, d, m, v in tr.notes:
            if s >= end:
                break
            off = round(clock.seconds(s + d) * RATE)
            if off + RATE * 1.75 <= first:
                continue
            on = round(clock.seconds(s) * RATE)
            frames = max(1, off - on)
            if frames > RATE * 90:
                raise ValueError("单音时长上限为 90 秒")
            if tr.instrument == "drums":
                frames = 4096
            wavelet = (
                sample(tr.instrument, m, v, frames)
                if frames < 4 * RATE
                else sample.__wrapped__(tr.instrument, m, v, frames)
            )
            offset = on - first + pre
            lo, hi = max(0, offset), min(len(part), offset + len(wavelet))
            if hi > lo:
                part[lo:hi] += wavelet[lo - offset : hi - offset]
        part *= gains
        mix += part[pre:]
        room += part * tr.reverb
    for delay, gain, side in [
        (0.053, 0.42, 0.45),
        (0.089, 0.33, -0.55),
        (0.153, 0.25, 0.6),
        (0.233, 0.22, -0.48),
        (0.324, 0.17, 0.23),
        (0.437, 0.115, -0.26),
        (0.56, 0.08, 0.51),
    ]:
        idx = pre - round(delay * RATE)
        mix += room[idx : idx + length] * np.array([gain * (1 + side), gain * (1 - side)], dtype="f")
    mix *= 1.47
    np.tanh(mix, out=mix)
    if tail:
        mix[-RATE // 3 :] *= np.linspace(1, 0, RATE // 3)[:, None]
    return mix


def wav_bytes(x):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setparams((2, 2, RATE, 0, "NONE", ""))
        f.writeframes((x * 31300).astype("<i2").tobytes())
    return buf.getvalue()


def export(p, fmt, start, end, stem=None):
    if fmt == "mid":
        if (start, end, stem) != (0, p.end, None):
            raise ValueError("MIDI 导出包含完整工程")
        return midi_export(p), {}
    if fmt not in ("wav", "mp3"):
        raise ValueError("未知音频格式")
    if stem:
        p.track(stem)
    x = render(p, start, end, stem, tail=True)

    def db(x):
        return round(20 * math.log10(max(1.0e-6, x * 31300 / 32768)), 2)

    stats = dict(
        seconds=round(len(x) / RATE, 3),
        peak_db=db(float(abs(x).max())),
        rms_db=db(float(np.sqrt(np.mean(x * x, dtype="d")))),
    )
    data = wav_bytes(x)
    if fmt == "mp3":
        result = subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-i",
                "pipe:0",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "320k",
                "-f",
                "mp3",
                "pipe:1",
            ],
            input=data,
            capture_output=True,
        )
        if result.returncode:
            raise RuntimeError(result.stderr.decode(errors="replace"))
        data = result.stdout
    return data, stats
