#!/usr/bin/env python3
"""Render the three video variants for one chess job.

Reads payload.json (written by the Worker), decodes the narration audio that
travels inside the payload, draws the board with Pillow, and assembles the
MP4s with ffmpeg. Nothing is uploaded: the files stay on the runner and are
discarded when the job ends.
"""

import base64
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import chess
from PIL import Image, ImageDraw, ImageFont

LIGHT = (240, 217, 181)
DARK = (181, 136, 99)
BG = (11, 13, 16)
FG = (230, 232, 235)
MUTED = (139, 152, 165)
ACCENT = (246, 130, 31)
HIGHLIGHT = (255, 213, 79, 120)
TRACK = (30, 35, 41)

GLYPHS = {
    "k": "\u265A",
    "q": "\u265B",
    "r": "\u265C",
    "b": "\u265D",
    "n": "\u265E",
    "p": "\u265F",
}

FONTS = {
    False: [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ],
    True: [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ],
}

LEAD_IN = 2.5
GAP = 0.35
TAIL = 3.0
FPS = 30
ANIMATION_FRAMES = 8
ANIMATION_SECONDS = 0.45
MIN_VIDEO_SECONDS = 60
MAX_VIDEO_SECONDS = 180

LAYOUT = {
    "landscape": {
        "size": (1920, 1080),
        "margin": 90,
        "brand_y": 26,
        "brand_size": 22,
        "title_y": 58,
        "title_size": 46,
        "title_lines": 2,
        "sub_y": 186,
        "sub_size": 26,
        "board": 700,
        "board_y": 236,
        "cap_y": 952,
        "cap_size": 28,
        "cap_lines": 2,
    },
    "vertical": {
        "size": (1080, 1920),
        "margin": 64,
        "brand_y": 60,
        "brand_size": 24,
        "title_y": 100,
        "title_size": 48,
        "title_lines": 2,
        "sub_y": 238,
        "sub_size": 26,
        "board": 940,
        "board_y": 320,
        "cap_y": 1300,
        "cap_size": 34,
        "cap_lines": 4,
    },
}


# ---------------------------------------------------------------------------
# Shell helpers
# ---------------------------------------------------------------------------


def run(args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"{args[0]} failed:\n{result.stderr[-2000:]}")
    return result


def probe(path):
    out = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nw=1:nk=1",
            str(path),
        ]
    ).stdout.strip()
    return float(out)


# ---------------------------------------------------------------------------
# Drawing
# ---------------------------------------------------------------------------


def font(size, bold=False):
    for path in FONTS[bold]:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def draw_wrapped(draw, text, fnt, size, fill, x, y, max_width, max_lines):
    words = text.split()
    lines, current = [], ""

    for word in words:
        trial = f"{current} {word}".strip()
        if draw.textlength(trial, font=fnt) <= max_width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = word

    if current:
        lines.append(current)

    if not lines:
        return y

    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip() + "\u2026"

    step = int(size * 1.35)
    for i, line in enumerate(lines):
        draw.text((x, y + i * step), line, font=fnt, fill=fill)

    return y + len(lines) * step


def draw_board(board, size, last_move, animated_move=None, progress=1.0):
    img = Image.new("RGB", (size, size), LIGHT)
    draw = ImageDraw.Draw(img, "RGBA")
    sq = size // 8

    for rank in range(8):
        for file_index in range(8):
            x = file_index * sq
            y = rank * sq
            color = LIGHT if (file_index + rank) % 2 == 0 else DARK
            draw.rectangle([x, y, x + sq - 1, y + sq - 1], fill=color)

    if last_move is not None:
        for square in (last_move.from_square, last_move.to_square):
            f = chess.square_file(square)
            r = chess.square_rank(square)
            draw.rectangle(
                [f * sq, (7 - r) * sq, f * sq + sq - 1, (7 - r) * sq + sq - 1],
                fill=HIGHLIGHT,
            )

    glyph_font = font(int(sq * 0.78), bold=True)
    stroke = max(1, int(sq * 0.03))

    for square, piece in board.piece_map().items():
        if animated_move is not None and square in (animated_move.from_square, animated_move.to_square):
            continue
        f = chess.square_file(square)
        r = chess.square_rank(square)
        cx = f * sq + sq / 2
        cy = (7 - r) * sq + sq / 2
        glyph = GLYPHS[piece.symbol().lower()]

        if piece.color == chess.WHITE:
            fill, outline = (255, 255, 255), (20, 20, 20)
        else:
            fill, outline = (20, 20, 20), (255, 255, 255)

        draw.text(
            (cx, cy),
            glyph,
            font=glyph_font,
            fill=fill,
            stroke_width=stroke,
            stroke_fill=outline,
            anchor="mm",
        )

    if animated_move is not None:
        piece = board.piece_at(animated_move.to_square)
        if piece is not None:
            start_x = (chess.square_file(animated_move.from_square) + 0.5) * sq
            start_y = (7 - chess.square_rank(animated_move.from_square) + 0.5) * sq
            end_x = (chess.square_file(animated_move.to_square) + 0.5) * sq
            end_y = (7 - chess.square_rank(animated_move.to_square) + 0.5) * sq
            eased = progress * progress * (3 - 2 * progress)
            cx = start_x + (end_x - start_x) * eased
            cy = start_y + (end_y - start_y) * eased
            glyph = GLYPHS[piece.symbol().lower()]
            if piece.color == chess.WHITE:
                fill, outline = (255, 255, 255), (20, 20, 20)
            else:
                fill, outline = (20, 20, 20), (255, 255, 255)
            draw.text(
                (cx + sq * 0.025, cy + sq * 0.035),
                glyph,
                font=glyph_font,
                fill=(0, 0, 0, 100),
                anchor="mm",
            )
            draw.text(
                (cx, cy),
                glyph,
                font=glyph_font,
                fill=fill,
                stroke_width=stroke,
                stroke_fill=outline,
                anchor="mm",
            )

    coord_font = font(max(12, int(sq * 0.12)), bold=True)
    for file_index in range(8):
        x = file_index * sq + sq - max(5, int(sq * 0.07))
        y = size - max(4, int(sq * 0.04))
        draw.text((x, y), chess.FILE_NAMES[file_index], font=coord_font, fill=(35, 35, 35, 210), anchor="rs")
    for rank_index in range(8):
        x = max(4, int(sq * 0.04))
        y = rank_index * sq + max(4, int(sq * 0.04))
        draw.text((x, y), str(8 - rank_index), font=coord_font, fill=(35, 35, 35, 210))

    return img


def segment_frame(orientation, payload, board, last_move, caption_text, index, total, animated_move=None, progress=1.0):
    cfg = LAYOUT[orientation]
    width, height = cfg["size"]
    margin = cfg["margin"]

    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img, "RGBA")

    draw.text(
        (margin, cfg["brand_y"]),
        payload["brand"].upper(),
        font=font(cfg["brand_size"], bold=True),
        fill=ACCENT,
    )

    draw_wrapped(
        draw,
        payload["title"],
        font(cfg["title_size"], bold=True),
        cfg["title_size"],
        FG,
        margin,
        cfg["title_y"],
        width - margin * 2,
        cfg["title_lines"],
    )

    draw_wrapped(
        draw,
        payload["subtitle"],
        font(cfg["sub_size"]),
        cfg["sub_size"],
        MUTED,
        margin,
        cfg["sub_y"],
        width - margin * 2,
        1,
    )

    board_img = draw_board(board, cfg["board"], last_move, animated_move, progress)
    img.paste(board_img, ((width - cfg["board"]) // 2, cfg["board_y"]))

    draw_wrapped(
        draw,
        caption_text,
        font(cfg["cap_size"]),
        cfg["cap_size"],
        FG,
        margin,
        cfg["cap_y"],
        width - margin * 2,
        cfg["cap_lines"],
    )

    bar_y = height - 26
    draw.rectangle([margin, bar_y, width - margin, bar_y + 6], fill=TRACK)
    filled = margin + int((width - margin * 2) * ((index + 1) / max(1, total)))
    draw.rectangle([margin, bar_y, filled, bar_y + 6], fill=ACCENT)

    return img


def title_card(orientation, payload):
    cfg = LAYOUT[orientation]
    width, height = cfg["size"]
    margin = cfg["margin"]

    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img, "RGBA")

    draw.text(
        (margin, int(height * 0.32)),
        payload["brand"].upper(),
        font=font(28, bold=True),
        fill=ACCENT,
    )

    title_size = 64 if orientation == "landscape" else 60
    draw_wrapped(
        draw,
        payload["title"],
        font(title_size, bold=True),
        title_size,
        FG,
        margin,
        int(height * 0.38),
        width - margin * 2,
        3,
    )

    draw_wrapped(
        draw,
        payload["subtitle"],
        font(32),
        32,
        MUTED,
        margin,
        int(height * 0.58),
        width - margin * 2,
        2,
    )

    return img


def outro_card(orientation, payload):
    cfg = LAYOUT[orientation]
    width, height = cfg["size"]
    margin = cfg["margin"]

    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img, "RGBA")

    draw.text(
        (margin, int(height * 0.40)),
        payload["brand"].upper(),
        font=font(30, bold=True),
        fill=ACCENT,
    )

    draw_wrapped(
        draw,
        "Three new chess videos every day.",
        font(44, bold=True),
        44,
        FG,
        margin,
        int(height * 0.46),
        width - margin * 2,
        2,
    )

    draw_wrapped(
        draw,
        "Follow so you do not miss tomorrow's.",
        font(28),
        28,
        MUTED,
        margin,
        int(height * 0.56),
        width - margin * 2,
        2,
    )

    return img


# ---------------------------------------------------------------------------
# Timeline
# ---------------------------------------------------------------------------


def build_positions(payload):
    board = chess.Board(payload["startFen"]) if payload.get("startFen") else chess.Board()
    moves = payload["moves"]

    positions, last_moves = [], []
    applied = 0

    for segment in payload["segments"]:
        target = int(segment.get("moveIndex", 0))
        target = max(applied, min(target, len(moves) - 1))

        last = None
        while applied <= target:
            try:
                last = board.push_san(moves[applied])
            except ValueError as exc:
                raise RuntimeError(
                    f"illegal move at ply {applied}: {moves[applied]}"
                ) from exc
            applied += 1

        positions.append(board.copy())
        last_moves.append(last)

    return positions, last_moves


def build_frames(orientation, payload, positions, last_moves, durations, work):
    folder = work / "frames" / orientation
    folder.mkdir(parents=True, exist_ok=True)

    entries = []

    path = folder / "000_title.png"
    title_card(orientation, payload).save(path)
    entries.append((path, LEAD_IN))

    total = len(payload["segments"])
    for i, segment in enumerate(payload["segments"]):
        move = last_moves[i]
        segment_duration = durations[i] + GAP
        animation_duration = min(ANIMATION_SECONDS, max(0.0, segment_duration - 0.2))
        if move is not None and animation_duration >= 0.2:
            frame_duration = animation_duration / ANIMATION_FRAMES
            for frame_index in range(ANIMATION_FRAMES):
                progress = (frame_index + 1) / ANIMATION_FRAMES
                frame = segment_frame(
                    orientation, payload, positions[i], move, segment["text"], i, total,
                    animated_move=move, progress=progress,
                )
                path = folder / f"{i + 1:03d}_move_{frame_index:02d}.png"
                frame.save(path)
                entries.append((path, frame_duration))

            hold = segment_duration - animation_duration
            frame = segment_frame(
                orientation, payload, positions[i], move, segment["text"], i, total
            )
            path = folder / f"{i + 1:03d}_segment.png"
            frame.save(path)
            entries.append((path, hold))
        else:
            frame = segment_frame(
                orientation, payload, positions[i], move, segment["text"], i, total
            )
            path = folder / f"{i + 1:03d}_segment.png"
            frame.save(path)
            entries.append((path, segment_duration))

    path = folder / "999_outro.png"
    outro_card(orientation, payload).save(path)
    entries.append((path, TAIL))

    return entries


def write_concat(entries, path):
    lines = []
    for image_path, duration in entries:
        lines.append(f"file '{image_path.resolve().as_posix()}'")
        lines.append(f"duration {duration:.3f}")
    lines.append(f"file '{entries[-1][0].resolve().as_posix()}'")
    path.write_text("\n".join(lines) + "\n")


# ---------------------------------------------------------------------------
# Audio
# ---------------------------------------------------------------------------


def silence(path, seconds):
    run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=44100:cl=mono",
            "-t",
            f"{seconds:.3f}",
            "-c:a",
            "pcm_s16le",
            str(path),
        ]
    )
    return path


def build_audio(payload, work):
    parts = [silence(work / "audio" / "lead.wav", LEAD_IN)]

    for i in range(len(payload["segments"])):
        parts.append(work / "audio" / f"{i:02d}.wav")
        parts.append(silence(work / "audio" / f"gap{i:02d}.wav", GAP))

    parts.append(silence(work / "audio" / "tail.wav", TAIL))

    listing = work / "audio" / "audio.txt"
    listing.write_text(
        "\n".join(f"file '{p.resolve().as_posix()}'" for p in parts) + "\n"
    )

    track = work / "audio" / "track.wav"
    run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(listing),
            "-c:a",
            "pcm_s16le",
            str(track),
        ]
    )
    return track


# ---------------------------------------------------------------------------
# Encoding
# ---------------------------------------------------------------------------


def mux(entries, audio, output, work, tag):
    listing = work / f"images_{tag}.txt"
    write_concat(entries, listing)

    run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(listing),
            "-i",
            str(audio),
            "-vf",
            f"fps={FPS},format=yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "19",
            "-af",
            "loudnorm=I=-16:TP=-1.5:LRA=11",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-shortest",
            "-movflags",
            "+faststart",
            str(output),
        ]
    )


def trim(source, output, seconds):
    run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source),
            "-t",
            f"{seconds:.3f}",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            str(output),
        ]
    )


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def main():
    payload_path = Path(sys.argv[1] if len(sys.argv) > 1 else "payload.json")
    result_path = Path(sys.argv[2] if len(sys.argv) > 2 else "result.json")

    payload = json.loads(payload_path.read_text())

    work = Path("work")
    if work.exists():
        shutil.rmtree(work)
    (work / "audio").mkdir(parents=True)

    segments = payload["segments"]
    if not segments:
        raise RuntimeError("payload has no segments")

    durations = []
    for i, segment in enumerate(segments):
        mp3 = work / "audio" / f"{i:02d}.mp3"
        mp3.write_bytes(base64.b64decode(segment["audioBase64"]))
        wav = work / "audio" / f"{i:02d}.wav"
        run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(mp3),
                "-ar",
                "44100",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                str(wav),
            ]
        )
        durations.append(probe(wav))

    positions, last_moves = build_positions(payload)
    audio = build_audio(payload, work)

    landscape = work / "landscape.mp4"
    vertical = work / "vertical.mp4"

    mux(
        build_frames("landscape", payload, positions, last_moves, durations, work),
        audio,
        landscape,
        work,
        "l",
    )
    mux(
        build_frames("vertical", payload, positions, last_moves, durations, work),
        audio,
        vertical,
        work,
        "v",
    )

    total = probe(landscape)
    vertical_total = probe(vertical)
    if abs(total - vertical_total) > 0.5:
        raise RuntimeError(f"landscape and vertical durations differ: {total:.2f}s vs {vertical_total:.2f}s")
    if total < MIN_VIDEO_SECONDS or total > MAX_VIDEO_SECONDS:
        raise RuntimeError(f"rendered video duration {total:.2f}s is outside the required {MIN_VIDEO_SECONDS}-{MAX_VIDEO_SECONDS}s range")

    short = None
    max_short = float(payload.get("verticalShortMaxSec") or 175)
    if total > max_short:
        short = work / "vertical_short.mp4"
        trim(vertical, short, max_short)

    size = landscape.stat().st_size + vertical.stat().st_size
    if short:
        size += short.stat().st_size

    result = {
        "variants": {
            "landscape": "landscape.mp4",
            "vertical": "vertical.mp4",
            "verticalShort": "vertical_short.mp4" if short else None,
        },
        "files": {
            "landscape": str(landscape.resolve()),
            "vertical": str(vertical.resolve()),
            "verticalShort": str(short.resolve()) if short else None,
        },
        "durationSec": round(total, 2),
        "sizeBytes": size,
        "segmentCount": len(segments),
    }

    result_path.write_text(json.dumps(result, indent=2))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
