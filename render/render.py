#!/usr/bin/env python3
"""Render story variants with frame-by-frame composable stickman animation."""
import base64
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from scenes import draw_stage

BG = (11, 13, 16)
FG = (230, 232, 235)
MUTED = (139, 152, 165)
ACCENT = (246, 130, 31)
TRACK = (30, 35, 41)
BAND = (8, 10, 13)
FONTS = {
    False: ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"],
    True: ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
           "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"],
}
LEAD_IN, GAP, TAIL, FPS = 2.5, 0.35, 3.0, 20
LAYOUT = {
    "landscape": {"size":(1920,1080),"margin":90,"brand_y":40,"brand_size":24,
                  "stage_ratio":0.90,"band_y":0.74,"body_size":44,"body_lines":3,
                  "title_size":78,"sub_size":34},
    "vertical": {"size":(1080,1920),"margin":70,"brand_y":70,"brand_size":26,
                 "stage_ratio":0.82,"band_y":0.68,"body_size":46,"body_lines":6,
                 "title_size":74,"sub_size":32},
}


def run(args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"{args[0]} failed:\n{result.stderr[-2000:]}")
    return result


def probe(path):
    out = run(["ffprobe","-v","error","-show_entries","format=duration",
               "-of","default=nw=1:nk=1",str(path)]).stdout.strip()
    return float(out)


def font(size, bold=False):
    for path in FONTS[bold]:
        if os.path.exists(path):
            return ImageFont.truetype(path,size)
    return ImageFont.load_default()


def wrap_lines(draw,text,fnt,max_width):
    words=text.split()
    lines,current=[], ""
    for word in words:
        trial=f"{current} {word}".strip()
        if draw.textlength(trial,font=fnt)<=max_width:
            current=trial
        else:
            if current: lines.append(current)
            current=word
    if current: lines.append(current)
    return lines


def brand_mark(draw,cfg,brand):
    draw.text((cfg["margin"],cfg["brand_y"]),brand.upper(),
              font=font(cfg["brand_size"],True),fill=ACCENT)


def story_frame(orientation,payload,segment,t,index,total):
    cfg=LAYOUT[orientation]
    W,H=cfg["size"]
    img=Image.new("RGB",(W,H),BG)
    draw=ImageDraw.Draw(img,"RGBA")
    stage_h=int(H*cfg["stage_ratio"])
    draw_stage(draw,segment,t,W,stage_h)
    band_y=int(H*cfg["band_y"])
    draw.rectangle([0,band_y,W,H],fill=BAND)
    body_font=font(cfg["body_size"],True)
    lines=wrap_lines(draw,segment.get("text",""),body_font,W-cfg["margin"]*2)
    if len(lines)>cfg["body_lines"]:
        lines=lines[:cfg["body_lines"]]
        lines[-1]=lines[-1].rstrip()+"…"
    step=int(cfg["body_size"]*1.35)
    block=len(lines)*step
    y=band_y+(H-band_y-block)//2
    for i,line in enumerate(lines):
        draw.text((cfg["margin"],y+i*step),line,font=body_font,fill=FG)
    brand_mark(draw,cfg,payload["brand"])
    bar_y=H-22
    draw.rectangle([cfg["margin"],bar_y,W-cfg["margin"],bar_y+5],fill=TRACK)
    filled=cfg["margin"]+int((W-cfg["margin"]*2)*((index+1)/max(1,total)))
    draw.rectangle([cfg["margin"],bar_y,filled,bar_y+5],fill=ACCENT)
    return img


def title_card(orientation,payload):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]
    img=Image.new("RGB",(W,H),BG); draw=ImageDraw.Draw(img,"RGBA")
    brand_mark(draw,cfg,payload["brand"])
    title_font=font(cfg["title_size"],True)
    lines=wrap_lines(draw,payload["title"],title_font,W-cfg["margin"]*2)[:4]
    if lines and len(lines)==4: lines[-1]=lines[-1].rstrip()+"…"
    step=int(cfg["title_size"]*1.3); block=len(lines)*step
    y=(H-block)//2-40
    for i,line in enumerate(lines):
        draw.text((cfg["margin"],y+i*step),line,font=title_font,fill=FG)
    if payload.get("subtitle"):
        sub_font=font(cfg["sub_size"])
        sub_lines=wrap_lines(draw,payload["subtitle"],sub_font,W-cfg["margin"]*2)[:2]
        sub_y=y+block+40
        for i,line in enumerate(sub_lines):
            draw.text((cfg["margin"],sub_y+i*int(cfg["sub_size"]*1.4)),
                      line,font=sub_font,fill=MUTED)
    return img


def outro_card(orientation,payload):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]
    img=Image.new("RGB",(W,H),BG); draw=ImageDraw.Draw(img,"RGBA")
    brand_mark(draw,cfg,payload["brand"])
    big=font(58,True)
    lines=wrap_lines(draw,"Four new chess stories every day.",big,W-cfg["margin"]*2)
    step=int(58*1.3); y=(H-len(lines)*step)//2-30
    for i,line in enumerate(lines):
        draw.text((cfg["margin"],y+i*step),line,font=big,fill=FG)
    small=font(32)
    sub=wrap_lines(draw,"Follow so you do not miss tomorrow's.",small,W-cfg["margin"]*2)
    for i,line in enumerate(sub):
        draw.text((cfg["margin"],y+len(lines)*step+30+i*46),line,font=small,fill=MUTED)
    return img


def silence(path,seconds):
    run(["ffmpeg","-y","-f","lavfi","-i","anullsrc=r=44100:cl=mono","-t",
         f"{seconds:.3f}","-c:a","pcm_s16le",str(path)])
    return path


def build_audio(payload,work):
    parts=[silence(work/"audio"/"lead.wav",LEAD_IN)]
    for i in range(len(payload["segments"])):
        parts.extend([work/"audio"/f"{i:02d}.wav",
                      silence(work/"audio"/f"gap{i:02d}.wav",GAP)])
    parts.append(silence(work/"audio"/"tail.wav",TAIL))
    listing=work/"audio"/"audio.txt"
    listing.write_text("\n".join(f"file '{p.resolve().as_posix()}'" for p in parts)+"\n")
    track=work/"audio"/"track.wav"
    run(["ffmpeg","-y","-f","concat","-safe","0","-i",str(listing),
         "-c:a","pcm_s16le",str(track)])
    return track


def render_video(orientation,payload,durations,audio,output,work,tag):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]
    err_path=work/f"ffmpeg_{tag}.log"
    with open(err_path,"wb") as err_file:
        proc=subprocess.Popen([
            "ffmpeg","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}",
            "-r",str(FPS),"-i","-","-i",str(audio),
            "-c:v","libx264","-preset","veryfast","-crf","23","-pix_fmt","yuv420p",
            "-c:a","aac","-b:a","128k","-ar","44100","-ac","2","-shortest",
            "-movflags","+faststart",str(output)],
            stdin=subprocess.PIPE,stderr=err_file)
        try:
            def emit(img):
                proc.stdin.write(img.tobytes())
            title=title_card(orientation,payload)
            for _ in range(int(LEAD_IN*FPS)): emit(title)
            total=len(payload["segments"])
            for i,segment in enumerate(payload["segments"]):
                frames=max(1,int(round((durations[i]+GAP)*FPS)))
                for f in range(frames):
                    t=f/max(1,frames-1)
                    emit(story_frame(orientation,payload,segment,t,i,total))
            outro=outro_card(orientation,payload)
            for _ in range(int(TAIL*FPS)): emit(outro)
            proc.stdin.close()
            code=proc.wait()
        except Exception:
            if proc.stdin and not proc.stdin.closed: proc.stdin.close()
            proc.kill()
            proc.wait()
            raise
    if code:
        detail=err_path.read_text(errors="replace")[-2000:]
        raise RuntimeError(f"ffmpeg failed for {orientation}:\n{detail}")


def trim(source,output,seconds):
    run(["ffmpeg","-y","-i",str(source),"-t",f"{seconds:.3f}",
         "-c:v","libx264","-preset","veryfast","-crf","23",
         "-c:a","aac","-b:a","128k","-movflags","+faststart",str(output)])


def main():
    payload_path=Path(sys.argv[1] if len(sys.argv)>1 else "payload.json")
    result_path=Path(sys.argv[2] if len(sys.argv)>2 else "result.json")
    payload=json.loads(payload_path.read_text())
    work=Path("work")
    if work.exists(): shutil.rmtree(work)
    (work/"audio").mkdir(parents=True)
    segments=payload["segments"]
    if not segments: raise RuntimeError("payload has no segments")
    durations=[]
    for i,segment in enumerate(segments):
        mp3=work/"audio"/f"{i:02d}.mp3"
        mp3.write_bytes(base64.b64decode(segment["audioBase64"]))
        wav=work/"audio"/f"{i:02d}.wav"
        run(["ffmpeg","-y","-i",str(mp3),"-ar","44100","-ac","1",
             "-c:a","pcm_s16le",str(wav)])
        durations.append(probe(wav))
    audio=build_audio(payload,work)
    landscape=work/"landscape.mp4"; vertical=work/"vertical.mp4"
    render_video("landscape",payload,durations,audio,landscape,work,"l")
    render_video("vertical",payload,durations,audio,vertical,work,"v")
    total=probe(landscape)
    short=None
    max_short=float(payload.get("verticalShortMaxSec") or 175)
    if total>max_short:
        short=work/"vertical_short.mp4"; trim(vertical,short,max_short)
    size=landscape.stat().st_size+vertical.stat().st_size
    if short: size+=short.stat().st_size
    result={"variants":{"landscape":"landscape.mp4","vertical":"vertical.mp4",
             "verticalShort":"vertical_short.mp4" if short else None},
            "files":{"landscape":str(landscape.resolve()),"vertical":str(vertical.resolve()),
             "verticalShort":str(short.resolve()) if short else None},
            "durationSec":round(total,2),"sizeBytes":size,"segmentCount":len(segments)}
    result_path.write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))


if __name__=="__main__": main()
