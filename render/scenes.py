"""Composable stickman stage.

The LLM supplies a stage direction per segment: which actors, where they stand,
how they hold themselves, and what props are on stage. This module turns that
direction into a drawing at a normalised time t (0.0 to 1.0).

Coordinates are relative to the frame, so the same stage works at 1920x1080
and 1080x1920.
"""
import math

FG = (230, 232, 235)
DIM = (120, 132, 145)
ACCENT = (246, 130, 31)
FLOOR = (34, 39, 46)
WOOD = (58, 44, 34)
LIGHT_SQ = (240, 217, 181)
DARK_SQ = (181, 136, 99)
MAX_ACTORS = 3

POSES = {
    "stand": {"lean": 0, "hip": 0.00, "leg": 13},
    "sit": {"lean": 0, "hip": 0.45, "leg": 78},
    "lean": {"lean": 18, "hip": 0.00, "leg": 13},
    "slump": {"lean": 26, "hip": 0.15, "leg": 10},
    "cheer": {"lean": -6, "hip": 0.00, "leg": 18},
}
ARMS = {
    "down": (20, -20), "reach": (75, 75), "up": (160, -160),
    "crossed": (55, -55), "chin": (150, -15), "point": (95, -15),
}


def limb(draw, x, y, length, angle_deg, color, width):
    rad = math.radians(angle_deg)
    draw.line([(x, y), (x + length * math.sin(rad), y + length * math.cos(rad))],
              fill=color, width=width)


def draw_stick(draw, cx, cy, scale, pose, color=FG):
    w = max(4, int(scale * 0.11))
    lean = pose.get("lean", 0)
    torso = scale * 1.15
    shoulder = (cx + torso * math.sin(math.radians(lean)),
                cy - torso * math.cos(math.radians(lean)))
    draw.line([(cx, cy), shoulder], fill=color, width=w)
    head_r = scale * 0.30
    head = (shoulder[0], shoulder[1] - head_r * 1.15)
    draw.ellipse([head[0]-head_r, head[1]-head_r, head[0]+head_r, head[1]+head_r],
                 outline=color, width=w)
    arm = scale * 0.85
    limb(draw, shoulder[0], shoulder[1], arm, pose.get("arm_l", 22), color, w)
    limb(draw, shoulder[0], shoulder[1], arm, pose.get("arm_r", -22), color, w)
    leg = scale * 1.05
    limb(draw, cx, cy, leg, pose.get("leg_l", 13), color, w)
    limb(draw, cx, cy, leg, pose.get("leg_r", -13), color, w)


def floor_line(draw, W, H, y_ratio=0.80):
    y = H * y_ratio
    draw.line([(0, y), (W, y)], fill=FLOOR, width=max(2, int(H * 0.004)))
    return y


def arm_angles(name, face):
    left, right = ARMS.get(name, ARMS["down"])
    return (-left, -right) if face == "left" else (left, right)


def motion_offset(name, t, scale):
    if name == "bob":
        return 0.0, math.sin(t * math.pi * 4) * scale * 0.06
    if name == "sway":
        return math.sin(t * math.pi * 2) * scale * 0.10, 0.0
    if name == "hop":
        return 0.0, -abs(math.sin(t * math.pi * 5)) * scale * 0.35
    if name == "tremble":
        return math.sin(t * math.pi * 40) * scale * 0.02, 0.0
    return 0.0, 0.0


def draw_actor(draw, actor, t, W, H, ground):
    scale = H * 0.105 * float(actor.get("scale", 1.0))
    pose = POSES.get(actor.get("pose", "stand"), POSES["stand"])
    face = actor.get("face", "right")
    motion = actor.get("motion", "still")
    x = W * float(actor.get("x", 0.5))
    y = ground + scale * pose["hip"]
    dx, dy = motion_offset(motion, t, scale)
    x += dx
    y += dy
    stride = 0.0
    if motion == "walk":
        x = W * (0.12 + 0.76 * t)
        stride = 26 * math.sin(t * math.pi * 12)
        y -= abs(math.sin(t * math.pi * 12)) * scale * 0.06
    lean = pose["lean"] * (-1 if face == "left" else 1)
    leg = pose["leg"]
    arm_l, arm_r = arm_angles(actor.get("arms", "down"), face)
    draw_stick(draw, x, y, scale, {
        "lean": lean, "arm_l": arm_l, "arm_r": arm_r,
        "leg_l": leg + stride, "leg_r": -leg - stride,
    })


def draw_prop(draw, name, t, W, H, ground):
    if name == "table":
        w, h = W * 0.28, H * 0.028
        draw.rectangle([W/2-w/2, ground-h, W/2+w/2, ground], fill=WOOD)
    elif name == "board":
        size = H * 0.11
        x0, y0 = W/2-size/2, ground-size-H*0.030
        draw.rectangle([x0, y0, x0+size, y0+size], fill=LIGHT_SQ)
        cell = size/8
        for row in range(8):
            for col in range(8):
                if (row+col)%2:
                    draw.rectangle([x0+col*cell, y0+row*cell,
                                    x0+(col+1)*cell, y0+(row+1)*cell], fill=DARK_SQ)
    elif name == "clock":
        cx, cy, r = W*0.78, H*0.34, H*0.14
        draw.ellipse([cx-r,cy-r,cx+r,cy+r], outline=ACCENT, width=max(3,int(H*0.006)))
        draw.ellipse([cx-r*0.06,cy-r*0.06,cx+r*0.06,cy+r*0.06], fill=ACCENT)
        minute, hour = math.radians(t*720), math.radians(t*180)
        draw.line([(cx,cy),(cx+r*0.62*math.sin(minute),cy-r*0.62*math.cos(minute))],
                  fill=FG,width=max(3,int(H*0.005)))
        draw.line([(cx,cy),(cx+r*0.40*math.sin(hour),cy-r*0.40*math.cos(hour))],
                  fill=FG,width=max(4,int(H*0.007)))
    elif name == "crowd":
        scale, sway = H*0.075, math.sin(t*math.pi*3)*4
        for i, px in enumerate((0.16,0.84)):
            draw_stick(draw,W*px,ground+(sway if i==0 else -sway),scale,
                       {"arm_l":20,"arm_r":-20,"leg_l":12,"leg_r":-12},color=DIM)
    elif name == "bubble":
        cx, cy = W*0.5, H*0.30
        pulse = 1+0.06*math.sin(t*math.pi*4)
        for ratio in (0.10,0.16,0.22):
            r = H*ratio*pulse
            draw.ellipse([cx-r,cy-r,cx+r,cy+r],outline=DIM,width=max(2,int(H*0.004)))
            cy -= H*0.055


def draw_stage(draw, stage, t, W, H):
    ground = floor_line(draw, W, H, 0.80)
    for prop in (stage.get("props") or [])[:3]:
        if prop in ("table","board","clock","crowd","bubble"):
            draw_prop(draw, prop, t, W, H, ground)
    for actor in (stage.get("actors") or [])[:MAX_ACTORS]:
        if isinstance(actor, dict):
            draw_actor(draw, actor, t, W, H, ground)
