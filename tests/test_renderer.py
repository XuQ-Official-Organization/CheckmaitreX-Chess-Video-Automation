import importlib.util
from pathlib import Path
import unittest

import chess

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("chess_video_renderer", ROOT / "render" / "render.py")
renderer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(renderer)


class RendererQualityTests(unittest.TestCase):
    def test_segment_positions_replay_legal_moves(self):
        payload = {
            "startFen": None,
            "moves": ["e4", "e5", "Nf3"],
            "segments": [{"moveIndex": 0}, {"moveIndex": 2}],
        }
        positions, last_moves = renderer.build_positions(payload)
        self.assertEqual(len(positions), 2)
        self.assertEqual(last_moves[0], chess.Move.from_uci("e2e4"))
        self.assertEqual(last_moves[1], chess.Move.from_uci("g1f3"))
        self.assertIsNone(positions[-1].piece_at(chess.G1))
        self.assertEqual(positions[-1].piece_at(chess.F3), chess.Piece(chess.KNIGHT, chess.WHITE))

    def test_move_animation_frame_renders_at_expected_size(self):
        board = chess.Board()
        move = board.parse_san("e4")
        board.push(move)
        frame = renderer.draw_board(board, 512, move, animated_move=move, progress=0.5)
        self.assertEqual(frame.size, (512, 512))

    def test_renderer_enforces_one_to_three_minute_duration(self):
        self.assertEqual(renderer.MIN_VIDEO_SECONDS, 60)
        self.assertEqual(renderer.MAX_VIDEO_SECONDS, 180)
        self.assertGreater(renderer.ANIMATION_FRAMES, 1)


if __name__ == "__main__":
    unittest.main()
