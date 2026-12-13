"""Run with python -B -m unittest discover -s tmp/test."""

from pathlib import Path
import tempfile
import unittest
from io import BytesIO

import mido
import numpy as np

from audio import render
from score import Clock, Project, Track, midi_export, midi_import
from studio import Command, Studio


class Editing(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        self.addCleanup(tmp.cleanup)
        self.session = Studio(Path(tmp.name))

    def apply(self, action, **kw):
        self.session.apply(Command(action=action, revision=self.session.revision, **kw))

    def test_locked_edit_is_atomic(self):
        self.apply("edit", changes=[dict(op="track", track="bell", fields=dict(locked=True))])
        revision = self.session.revision
        with self.assertRaisesRegex(ValueError, "锁定"):
            self.apply(
                "edit",
                source="ai",
                changes=[dict(op="remove", track="bass"), dict(op="replace", track="bell", notes=[])],
            )
        self.assertEqual(self.session.revision, revision)
        self.assertEqual(self.session.doc.track("bass").name, "指弹贝斯")

    def test_selection_boundary_and_undo(self):
        self.apply("new", name="测试")
        s = self.session
        key = s.doc.tracks[0].id
        self.apply(
            "edit", changes=[dict(op="replace", track=key, notes=[[0, 960, 60, 80], [960, 480, 64, 90]])]
        )
        previous = s.revision
        self.apply(
            "edit",
            changes=[
                dict(op="replace", track=key, start=0, end=960, notes=[[240, 480, 62, 70]]),
                dict(op="track", track=key, fields=dict(volume=0.5)),
            ],
        )
        self.assertEqual(s.doc.track(key).notes, [(240, 480, 62, 70), (960, 480, 64, 90)])
        with self.assertRaisesRegex(ValueError, "更新"):
            s.apply(Command(action="undo", revision=previous))
        self.apply("undo")
        self.assertEqual(s.doc.track(key).notes[0], (0, 960, 60, 80))
        self.assertEqual(s.doc.track(key).volume, 0.75)


class Timing(unittest.TestCase):
    def test_midi_and_tempo(self):
        p = Project(
            name="测试",
            tempo=[(0, 120), (1920, 60)],
            bars=2,
            tracks=[
                Track(name="旋律", notes=[(0, 960, 60, 100), (1920, 960, 63, 90)]),
                Track(name="鼓", instrument="drums", notes=[(0, 240, 36, 99)]),
            ],
        )
        self.assertAlmostEqual(Clock(p).seconds(3840), 3)
        data = midi_export(p)
        midi = mido.MidiFile(file=BytesIO(data), charset="utf8")
        self.assertAlmostEqual(midi.length, 7)
        self.assertEqual(next(m for m in midi.tracks[2] if m.type == "note_on").channel, 9)
        result = midi_import(data, "测试", {})
        self.assertEqual(result.tracks[0].notes, p.tracks[0].notes)
        self.assertEqual(result.tempo, p.tempo)

    def test_chunk_boundary(self):
        p = Project(
            name="试听", tracks=[Track(name="钢琴", notes=[(0, 2000, 63, 80), (1800, 480, 67, 92)])]
        )
        x = render(p, 0, 3840)
        self.assertGreater(float(abs(x).max()), 0.02)
        np.testing.assert_allclose(
            np.concatenate((render(p, 0, 1920), render(p, 1920, 3840))), x, atol=1.0e-6
        )
