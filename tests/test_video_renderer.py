import importlib.util
import math
import sys
import tempfile
import wave
from pathlib import Path
import unittest
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
RENDER_DIR = ROOT / "render"
sys.path.insert(0, str(RENDER_DIR))
SPEC = importlib.util.spec_from_file_location("video_renderer", RENDER_DIR / "render.py")
renderer = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(renderer)


class VideoRendererTests(unittest.TestCase):
    def test_video_duration_policy_is_one_to_five_minutes(self):
        self.assertEqual(renderer.MIN_VIDEO_DURATION, 60.0)
        self.assertEqual(renderer.MAX_VIDEO_DURATION, 300.0)

    def test_narration_caption_is_never_silently_truncated(self):
        image = Image.new("RGB", (1920, 1080))
        draw = ImageDraw.Draw(image)
        narration = (
            "The challenger studied the position carefully before choosing a quiet move. "
            "The decision changed the balance and gave the opponent a difficult problem."
        )
        body, lines = renderer.fit_narration_text(draw, narration, 1740, 3, 44)
        self.assertLessEqual(len(lines), 3)
        self.assertEqual(" ".join(lines), narration)
        self.assertGreaterEqual(body.size, 28)

    def test_caption_that_cannot_fit_is_rejected_instead_of_cut(self):
        image = Image.new("RGB", (1920, 1080))
        draw = ImageDraw.Draw(image)
        narration = " ".join(["unusuallylongword" * 8] * 100)
        with self.assertRaisesRegex(RuntimeError, "cannot fit without truncation"):
            renderer.fit_narration_text(draw, narration, 1740, 3, 44)

    def test_single_unbroken_caption_word_cannot_overflow_the_frame(self):
        image = Image.new("RGB", (1920, 1080))
        draw = ImageDraw.Draw(image)
        narration = "unusuallylongword" * 100
        with self.assertRaisesRegex(RuntimeError, "cannot fit without truncation"):
            renderer.fit_narration_text(draw, narration, 1740, 3, 44)

    def test_silence_is_detected(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "silence.wav"
            with wave.open(str(path), "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(22050)
                wav.writeframes(bytes(22050 * 2))
            self.assertEqual(renderer.audio_rms(path), 0.0)

    def test_non_silent_audio_has_nonzero_rms(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "tone.wav"
            samples = bytearray()
            for i in range(22050):
                value = int(9000 * math.sin(2 * math.pi * 440 * i / 22050))
                samples.extend(value.to_bytes(2, "little", signed=True))
            with wave.open(str(path), "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(22050)
                wav.writeframes(samples)
            self.assertGreater(renderer.audio_rms(path), 0.1)

    def test_empty_narration_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, "Narration segment is empty"):
                renderer.synthesize_segment("   ", Path(tmp) / "empty.wav", Path("voice.onnx"))

    def test_public_domain_voice_model_card_is_accepted(self):
        with tempfile.TemporaryDirectory() as tmp:
            card = Path(tmp) / "MODEL_CARD"
            card.write_text("# Voice\n* License: public domain\n", encoding="utf-8")
            renderer.validate_voice_model_card(card)

    def test_non_public_domain_voice_model_card_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            card = Path(tmp) / "MODEL_CARD"
            card.write_text("# Voice\n* License: CC-BY 4.0\n", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "not verified as Public Domain"):
                renderer.validate_voice_model_card(card)

    def test_missing_voice_license_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            card = Path(tmp) / "MODEL_CARD"
            card.write_text("# Voice without license\n", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "not verified as Public Domain"):
                renderer.validate_voice_model_card(card)

    def test_piper_output_is_checked_before_rendering(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "voice.wav"
            original_run, original_probe = renderer.run, renderer.probe

            def fake_run(args):
                with wave.open(str(output), "wb") as wav:
                    wav.setnchannels(1)
                    wav.setsampwidth(2)
                    wav.setframerate(22050)
                    wav.writeframes(bytes([1, 0]) * 22050)
                return None

            renderer.run = fake_run
            renderer.probe = lambda _path: 1.0
            try:
                result = renderer.synthesize_segment("A complete narration sentence.", output, Path("voice.onnx"))
                self.assertEqual(result, output)
                self.assertTrue(output.stat().st_size >= 4096)
            finally:
                renderer.run, renderer.probe = original_run, original_probe


if __name__ == "__main__":
    unittest.main()
