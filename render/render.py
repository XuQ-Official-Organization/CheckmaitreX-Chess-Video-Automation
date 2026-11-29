#!/usr/bin/env python3
"""Render three video variants for one chess story using text cards only."""
import base64
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

BG = (11, 13, 16)
FG = (230, 232, 235)
MUTED = (139, 152, 165)
ACCENT = (246, 130, 31)
TRACK = (30, 35, 41)
FONTS = {
    False: ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"],
    True: ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
           "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"],
}
LEAD_IN, GAP, TAIL, FPS = 2.5, 0.35, 3.0, 30
LAYOUT = {
    "landscape": {"size": (1920,1080), "margin":150, "brand_y":72, "brand_size":26,
                  "body_size":62, "body_lines":7, "title_size":78, "sub_size":34},
    "vertical": {"size": (1080,1920), "margin":80, "brand_y":110, "brand_size":28,
                 "body_size":68, "body_lines":12, "title_size":74, "sub_size":32},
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

def wrap_lines(draw, text, fnt, max_width):
    words = text.split()
    lines, current = [], ""
    for word in words:
        trial = f"{current} {word}".strip()
        if draw.textlength(trial,font=fnt) <= max_width:
            current = trial
        else:
            if current: lines.append(current)
            current = word
    if current: lines.append(current)
    return lines

def draw_centered_block(draw, lines, fnt, size, fill, width, height, max_lines):
    if not lines: return
    if len(lines)>max_lines:
        lines=lines[:max_lines]
        lines[-1]=lines[-1].rstrip()+"…"
    step=int(size*1.45)
    y=(height-len(lines)*step)//2
    for i,line in enumerate(lines):
        draw.text(((width-draw.textlength(line,font=fnt))/2,y+i*step),line,font=fnt,fill=fill)

def brand_mark(draw,cfg,brand):
    margin,y=cfg["margin"],cfg["brand_y"]
    draw.text((margin,y),brand.upper(),font=font(cfg["brand_size"],True),fill=ACCENT)
    draw.rectangle([margin,y+42,margin+64,y+45],fill=ACCENT)

def progress_bar(draw,cfg,width,height,index,total):
    margin=cfg["margin"]; y=height-30
    draw.rectangle([margin,y,width-margin,y+6],fill=TRACK)
    filled=margin+int((width-margin*2)*((index+1)/max(1,total)))
    draw.rectangle([margin,y,filled,y+6],fill=ACCENT)

def story_frame(orientation,payload,text,index,total):
    cfg=LAYOUT[orientation]; width,height=cfg["size"]
    img=Image.new("RGB",(width,height),BG); draw=ImageDraw.Draw(img,"RGBA")
    brand_mark(draw,cfg,payload["brand"])
    body_font=font(cfg["body_size"],True)
    lines=wrap_lines(draw,text,body_font,width-cfg["margin"]*2)
    draw_centered_block(draw,lines,body_font,cfg["body_size"],FG,width,height,cfg["body_lines"])
    progress_bar(draw,cfg,width,height,index,total)
    return img

def title_card(orientation,payload):
    cfg=LAYOUT[orientation]; width,height=cfg["size"]
    img=Image.new("RGB",(width,height),BG); draw=ImageDraw.Draw(img,"RGBA")
    brand_mark(draw,cfg,payload["brand"])
    title_font=font(cfg["title_size"],True)
    title_lines=wrap_lines(draw,payload["title"],title_font,width-cfg["margin"]*2)
    if len(title_lines)>4:
        title_lines=title_lines[:4]; title_lines[-1]=title_lines[-1].rstrip()+"…"
    step=int(cfg["title_size"]*1.3); block=len(title_lines)*step
    y=(height-block)//2-40
    for i,line in enumerate(title_lines):
        draw.text(((width-draw.textlength(line,font=title_font))/2,y+i*step),line,font=title_font,fill=FG)
    if payload.get("subtitle"):
        sub_font=font(cfg["sub_size"])
        sub_lines=wrap_lines(draw,payload["subtitle"],sub_font,width-cfg["margin"]*2)[:2]
        sub_y=y+block+40
        for i,line in enumerate(sub_lines):
            draw.text(((width-draw.textlength(line,font=sub_font))/2,
                       sub_y+i*int(cfg["sub_size"]*1.4)),line,font=sub_font,fill=MUTED)
    return img

def outro_card(orientation,payload):
    cfg=LAYOUT[orientation]; width,height=cfg["size"]
    img=Image.new("RGB",(width,height),BG); draw=ImageDraw.Draw(img,"RGBA")
    brand_mark(draw,cfg,payload["brand"])
    draw_centered_block(draw,["Four new chess stories every day."],font(58,True),58,FG,width,height,2)
    # Place the follow line in a visible band below the main message.
    fnt=font(32); line="Follow so you do not miss tomorrow's."
    draw.text(((width-draw.textlength(line,font=fnt))/2,height//2+95),line,font=fnt,fill=MUTED)
    return img

def build_frames(orientation,payload,durations,work):
    folder=work/"frames"/orientation; folder.mkdir(parents=True,exist_ok=True)
    entries=[]
    path=folder/"000_title.png"; title_card(orientation,payload).save(path); entries.append((path,LEAD_IN))
    total=len(payload["segments"])
    for i,segment in enumerate(payload["segments"]):
        path=folder/f"{i+1:03d}_segment.png"
        story_frame(orientation,payload,segment["text"],i,total).save(path)
        entries.append((path,durations[i]+GAP))
    path=folder/"999_outro.png"; outro_card(orientation,payload).save(path); entries.append((path,TAIL))
    return entries

def write_concat(entries,path):
    lines=[]
    for image_path,duration in entries:
        lines.extend([f"file '{image_path.resolve().as_posix()}'",f"duration {duration:.3f}"])
    lines.append(f"file '{entries[-1][0].resolve().as_posix()}'")
    path.write_text("\n".join(lines)+"\n")

def silence(path,seconds):
    run(["ffmpeg","-y","-f","lavfi","-i","anullsrc=r=44100:cl=mono","-t",
         f"{seconds:.3f}","-c:a","pcm_s16le",str(path)])
    return path

def build_audio(payload,work):
    parts=[silence(work/"audio"/"lead.wav",LEAD_IN)]
    for i in range(len(payload["segments"])):
        parts.append(work/"audio"/f"{i:02d}.wav")
        parts.append(silence(work/"audio"/f"gap{i:02d}.wav",GAP))
    parts.append(silence(work/"audio"/"tail.wav",TAIL))
    listing=work/"audio"/"audio.txt"
    listing.write_text("\n".join(f"file '{p.resolve().as_posix()}'" for p in parts)+"\n")
    track=work/"audio"/"track.wav"
    run(["ffmpeg","-y","-f","concat","-safe","0","-i",str(listing),"-c:a","pcm_s16le",str(track)])
    return track

def mux(entries,audio,output,work,tag):
    listing=work/f"images_{tag}.txt"; write_concat(entries,listing)
    run(["ffmpeg","-y","-f","concat","-safe","0","-i",str(listing),"-i",str(audio),
         "-vf",f"fps={FPS},format=yuv420p","-c:v","libx264","-preset","veryfast","-crf","23",
         "-c:a","aac","-b:a","128k","-ar","44100","-ac","2","-shortest","-movflags",
         "+faststart",str(output)])

def trim(source,output,seconds):
    run(["ffmpeg","-y","-i",str(source),"-t",f"{seconds:.3f}","-c:v","libx264",
         "-preset","veryfast","-crf","23","-c:a","aac","-b:a","128k","-movflags",
         "+faststart",str(output)])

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
        run(["ffmpeg","-y","-i",str(mp3),"-ar","44100","-ac","1","-c:a","pcm_s16le",str(wav)])
        durations.append(probe(wav))
    audio=build_audio(payload,work)
    landscape=work/"landscape.mp4"; vertical=work/"vertical.mp4"
    mux(build_frames("landscape",payload,durations,work),audio,landscape,work,"l")
    mux(build_frames("vertical",payload,durations,work),audio,vertical,work,"v")
    total=probe(landscape); short=None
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
    result_path.write_text(json.dumps(result,indent=2)); print(json.dumps(result,indent=2))

if __name__=="__main__": main()
