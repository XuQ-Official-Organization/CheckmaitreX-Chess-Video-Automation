#!/usr/bin/env python3
"""Render story-specific environments, consistent cast, camera moves and transitions."""
import base64,json,os,shutil,subprocess,sys,wave,math,struct
from urllib.request import urlopen
from fractions import Fraction
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
from scenes import draw_stage
from environments import draw_environment,camera_box

BG=(11,13,16); FG=(230,232,235); MUTED=(139,152,165); ACCENT=(246,130,31)
TRACK=(30,35,41); BAND=(8,10,13); DEFAULT_FPS=30; MIN_VIDEO_DURATION=60.0; MAX_VIDEO_DURATION=300.0; LEAD_IN,GAP,TAIL=2.5,.35,3.0; SUPER=1.5
FONTS={False:["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf","/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"],
True:["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf","/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"]}
LAYOUT={"landscape":{"size":(1920,1080),"margin":90,"brand_y":40,"brand_size":24,"band_y":.74,"body_size":44,"body_lines":3,"title_size":78,"sub_size":34},
"vertical":{"size":(1080,1920),"margin":70,"brand_y":70,"brand_size":26,"band_y":.68,"body_size":46,"body_lines":6,"title_size":74,"sub_size":32}}

def run(args):
    result=subprocess.run(args,capture_output=True,text=True)
    if result.returncode: raise RuntimeError(f"{args[0]} failed:\n{result.stderr[-2000:]}")
    return result
def probe(path):
    return float(run(["ffprobe","-v","error","-show_entries","format=duration","-of","default=nw=1:nk=1",str(path)]).stdout.strip())
def verify_video(path, expected_size, expected_fps, expected_duration=None):
    data=json.loads(run(["ffprobe","-v","error","-show_streams","-show_format","-of","json",str(path)]).stdout)
    video=next((s for s in data.get("streams",[]) if s.get("codec_type")=="video"),None)
    audio=next((s for s in data.get("streams",[]) if s.get("codec_type")=="audio"),None)
    if not video: raise RuntimeError(f"{path}: missing video stream")
    if not audio: raise RuntimeError(f"{path}: missing audio stream")
    actual_size=(int(video.get("width",0)),int(video.get("height",0)))
    if actual_size != expected_size: raise RuntimeError(f"{path}: expected {expected_size}, got {actual_size}")
    rate=Fraction(video.get("avg_frame_rate","0/1"))
    actual_fps=float(rate)
    if abs(actual_fps-expected_fps)>0.05: raise RuntimeError(f"{path}: expected {expected_fps} fps, got {actual_fps:.3f}")
    duration=float(data["format"]["duration"])
    if expected_duration is not None and abs(duration-expected_duration)>0.75:
        raise RuntimeError(f"{path}: duration differs from audio timeline by {abs(duration-expected_duration):.2f}s")
    if Path(path).stat().st_size <= 0: raise RuntimeError(f"{path}: empty output")
    return {"width":actual_size[0],"height":actual_size[1],"fps":round(actual_fps,3),"durationSec":round(duration,2),"audio":True}
def font(size,bold=False):
    for path in FONTS[bold]:
        if os.path.exists(path): return ImageFont.truetype(path,size)
    return ImageFont.load_default()
def wrap_lines(draw,text,fnt,max_width):
    lines=[]; current=""
    for word in text.split():
        trial=f"{current} {word}".strip()
        if draw.textlength(trial,font=fnt)<=max_width: current=trial
        else:
            if current: lines.append(current)
            current=word
    if current: lines.append(current)
    return lines
def brand_mark(draw,cfg,brand):
    draw.text((cfg["margin"],cfg["brand_y"]),brand.upper(),font=font(cfg["brand_size"],True),fill=ACCENT)
def fit_narration_text(draw,text,max_width,max_lines,base_size,min_size=28):
    for size in range(base_size,min_size-1,-2):
        body=font(size,True)
        lines=wrap_lines(draw,text,body,max_width)
        if len(lines)<=max_lines and all(draw.textlength(line,font=body)<=max_width for line in lines):
            return body,lines
    raise RuntimeError(
        f"Narration caption cannot fit without truncation: {len(wrap_lines(draw,text,font(min_size,True),max_width))} lines "
        f"at minimum font size {min_size}; maximum is {max_lines}"
    )

def text_band(img,orientation,payload,segment,index,total):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]; draw=ImageDraw.Draw(img,"RGBA")
    band_y=int(H*cfg["band_y"]); draw.rectangle([0,band_y,W,H],fill=BAND)
    body,lines=fit_narration_text(
        draw,segment.get("text",""),W-cfg["margin"]*2,cfg["body_lines"],cfg["body_size"]
    )
    step=int(body.size*1.35); y=band_y+(H-band_y-len(lines)*step)//2
    for i,line in enumerate(lines): draw.text((cfg["margin"],y+i*step),line,font=body,fill=FG)
    brand_mark(draw,cfg,payload["brand"])
    bar_y=H-22; draw.rectangle([cfg["margin"],bar_y,W-cfg["margin"],bar_y+5],fill=TRACK)
    fill=cfg["margin"]+int((W-cfg["margin"]*2)*(index+1)/max(1,total))
    draw.rectangle([cfg["margin"],bar_y,fill,bar_y+5],fill=ACCENT)
    return img
def title_card(orientation,payload):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]; img=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(img)
    brand_mark(d,cfg,payload["brand"]); f=font(cfg["title_size"],True)
    lines=wrap_lines(d,payload["title"],f,W-cfg["margin"]*2)[:4]
    if len(lines)==4: lines[-1]=lines[-1].rstrip()+"…"
    step=int(cfg["title_size"]*1.3); y=(H-len(lines)*step)//2-40
    for i,line in enumerate(lines): d.text((cfg["margin"],y+i*step),line,font=f,fill=FG)
    if payload.get("subtitle"):
        sf=font(cfg["sub_size"]); sub=wrap_lines(d,payload["subtitle"],sf,W-cfg["margin"]*2)[:2]
        for i,line in enumerate(sub): d.text((cfg["margin"],y+len(lines)*step+40+i*int(cfg["sub_size"]*1.4)),line,font=sf,fill=MUTED)
    return img
def outro_card(orientation,payload):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]; img=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(img)
    brand_mark(d,cfg,payload["brand"]); f=font(58,True)
    lines=wrap_lines(d,"Chess Stories. Human Minds.",f,W-cfg["margin"]*2); step=76; y=(H-len(lines)*step)//2-30
    for i,line in enumerate(lines): d.text((cfg["margin"],y+i*step),line,font=f,fill=FG)
    sf=font(32)
    for i,line in enumerate(wrap_lines(d,"Extraordinary Games.",sf,W-cfg["margin"]*2)):
        d.text((cfg["margin"],y+len(lines)*step+30+i*46),line,font=sf,fill=MUTED)
    return img
def story_frame(orientation,payload,segment,t,index,total,cast):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]; SW,SH=int(W*SUPER),int(H*SUPER)
    canvas=Image.new("RGB",(SW,SH),BG); d=ImageDraw.Draw(canvas)
    draw_environment(segment.get("environment","void"),d,t,SW,SH)
    stage_height=int(SH*(0.90 if orientation=="landscape" else 0.82))
    draw_stage(d,segment,t,SW,stage_height,cast,segment.get("fen") or payload.get("startFen"))
    cam=segment.get("camera") or {}; box=camera_box(cam.get("shot","wide"),cam.get("focus",.5),t,SW,SH)
    frame=canvas.crop(box).resize((W,H),Image.Resampling.LANCZOS)
    return text_band(frame,orientation,payload,segment,index,total)
def silence(path,seconds):
    run(["ffmpeg","-y","-f","lavfi","-i","anullsrc=r=44100:cl=mono","-t",f"{seconds:.3f}","-c:a","pcm_s16le",str(path)])
    return path
def build_audio(payload,work):
    parts=[silence(work/"audio"/"lead.wav",LEAD_IN)]
    for i in range(len(payload["segments"])):
        parts.extend([work/"audio"/f"{i:02d}.wav",silence(work/"audio"/f"gap{i:02d}.wav",GAP)])
    parts.append(silence(work/"audio"/"tail.wav",TAIL)); listing=work/"audio"/"audio.txt"
    listing.write_text("\n".join(f"file '{p.resolve().as_posix()}'" for p in parts)+"\n")
    track=work/"audio"/"track.wav"
    run(["ffmpeg","-y","-f","concat","-safe","0","-i",str(listing),"-c:a","pcm_s16le",str(track)])
    return track
def render_video(orientation,payload,durations,audio,output,work,tag,fps):
    cfg=LAYOUT[orientation]; W,H=cfg["size"]; err=work/f"ffmpeg_{tag}.log"
    cast={item["id"]:item for item in payload.get("cast",[]) if isinstance(item,dict) and isinstance(item.get("id"),str)}
    with open(err,"wb") as log:
        proc=subprocess.Popen(["ffmpeg","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}","-r",str(fps),"-i","-","-i",str(audio),"-c:v","libx264","-preset","veryfast","-crf","23","-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-ar","44100","-ac","2","-shortest","-movflags","+faststart",str(output)],stdin=subprocess.PIPE,stderr=log)
        try:
            def emit(img): proc.stdin.write(img.tobytes())
            title=title_card(orientation,payload)
            for _ in range(int(LEAD_IN*fps)): emit(title)
            total=len(payload["segments"]); previous=None; fade_frames=max(1,int(.45*fps))
            for i,segment in enumerate(payload["segments"]):
                frames=max(1,int(round((durations[i]+GAP)*fps))); first=None; last=None
                for f in range(frames):
                    t=f/max(1,frames-1)
                    current=story_frame(orientation,payload,segment,t,i,total,cast)
                    if first is None: first=current
                    if previous is not None and f<fade_frames:
                        current=Image.blend(previous, current, (f+1)/fade_frames)
                    emit(current); last=current
                previous=last
            outro=outro_card(orientation,payload)
            for f in range(int(TAIL*fps)):
                frame=Image.blend(previous,outro,min(1,(f+1)/max(1,int(.5*fps)))) if f<int(.5*fps) else outro
                emit(frame)
            proc.stdin.close(); code=proc.wait()
        except Exception:
            if proc.stdin and not proc.stdin.closed: proc.stdin.close()
            proc.kill(); proc.wait(); raise
    if code: raise RuntimeError(f"ffmpeg failed for {orientation}:\n{err.read_text(errors='replace')[-2000:]}")
def trim(source,output,seconds):
    run(["ffmpeg","-y","-i",str(source),"-t",f"{seconds:.3f}","-c:v","libx264","-preset","veryfast","-crf","23","-c:a","aac","-b:a","128k","-movflags","+faststart",str(output)])

PIPER_VOICE = "en_US-ljspeech-high"

def validate_voice_model_card(model_card):
    if not model_card.is_file() or model_card.stat().st_size == 0:
        raise RuntimeError("Piper voice model card is missing or empty")
    license_lines = [
        line.split(":", 1)[1].strip().lower()
        for line in model_card.read_text(encoding="utf-8").splitlines()
        if line.strip().lower().startswith("* license:")
    ]
    if license_lines != ["public domain"]:
        raise RuntimeError(
            f"Piper voice license is not verified as Public Domain: {license_lines or 'missing license field'}"
        )


def ensure_piper_voice(work):
    voice_dir = work / "voice-models"
    voice_dir.mkdir(parents=True, exist_ok=True)
    model = voice_dir / f"{PIPER_VOICE}.onnx"
    config = voice_dir / f"{PIPER_VOICE}.onnx.json"
    if not model.is_file() or model.stat().st_size == 0 or not config.is_file() or config.stat().st_size == 0:
        run([sys.executable, "-m", "piper.download_voices", PIPER_VOICE, "--download-dir", str(voice_dir)])
    if not model.is_file() or model.stat().st_size < 1_000_000 or not config.is_file():
        raise RuntimeError("Piper voice download did not produce a complete model and config")
    model_card = voice_dir / "MODEL_CARD.en_US-ljspeech-high"
    if not model_card.is_file() or model_card.stat().st_size == 0:
        card_url = "https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/ljspeech/high/MODEL_CARD"
        try:
            with urlopen(card_url, timeout=30) as response:
                model_card.write_bytes(response.read())
        except Exception as exc:
            raise RuntimeError(f"Could not verify and retain the Piper voice MODEL_CARD: {exc}") from exc
    validate_voice_model_card(model_card)
    return model

def synthesize_segment(text, output, model):
    if not isinstance(text, str) or not text.strip():
        raise RuntimeError("Narration segment is empty; refusing to render silent audio")
    run([sys.executable, "-m", "piper", "--model", str(model), "--output_file", str(output),
         "--sentence-silence", "0.12", "--", text.strip()])
    if not output.is_file() or output.stat().st_size < 4096:
        raise RuntimeError(f"Piper produced a missing or empty WAV file for {output.name}")
    duration = probe(output)
    if duration < 0.25:
        raise RuntimeError(f"Piper produced an implausibly short narration segment ({duration:.2f}s)")
    return output

def audio_rms(path):
    total_samples = 0
    sum_squares = 0
    with wave.open(str(path), "rb") as source:
        if source.getsampwidth() != 2:
            raise RuntimeError(f"{path}: expected 16-bit PCM audio")
        while True:
            frames = source.readframes(65536)
            if not frames:
                break
            if len(frames) % 2:
                raise RuntimeError(f"{path}: incomplete 16-bit PCM sample")
            count = len(frames) // 2
            samples = struct.unpack("<" + "h" * count, frames)
            sum_squares += sum(sample * sample for sample in samples)
            total_samples += count
    if total_samples == 0:
        return 0.0
    return math.sqrt(sum_squares / total_samples) / 32768.0

def main():
    pp=Path(sys.argv[1] if len(sys.argv)>1 else "payload.json"); rp=Path(sys.argv[2] if len(sys.argv)>2 else "result.json")
    payload=json.loads(pp.read_text())
    fps=int(payload.get("fps") or DEFAULT_FPS)
    if fps < 15 or fps > 60: raise RuntimeError(f"fps must be between 15 and 60, got {fps}")
    work=Path("work")
    if work.exists(): shutil.rmtree(work)
    (work/"audio").mkdir(parents=True); segments=payload["segments"]
    if not segments: raise RuntimeError("payload has no segments")
    if len(segments) < 8 or len(segments) > 40:
        raise RuntimeError(f"Video requires 8 to 40 narration segments; got {len(segments)}")
    if any(not isinstance(seg,dict) or not isinstance(seg.get("text"),str) or not seg["text"].strip() for seg in segments):
        raise RuntimeError("Every video segment must contain non-empty narration text")
    durations=[]
    piper_model = None
    if any(not seg.get("audioBase64") for seg in segments):
        piper_model = ensure_piper_voice(work)
    for i,seg in enumerate(segments):
        wav=work/"audio"/f"{i:02d}.wav"
        if seg.get("audioBase64"):
            source=work/"audio"/f"{i:02d}.mp3"
            source.write_bytes(base64.b64decode(seg["audioBase64"]))
            run(["ffmpeg","-y","-i",str(source),"-ar","44100","-ac","1","-c:a","pcm_s16le",str(wav)])
        else:
            synthesize_segment(seg.get("text"),wav,piper_model)
            normalized=work/"audio"/f"{i:02d}_normalized.wav"
            run(["ffmpeg","-y","-i",str(wav),"-ar","44100","-ac","1","-c:a","pcm_s16le",str(normalized)])
            normalized.replace(wav)
        if audio_rms(wav) < 0.003:
            raise RuntimeError(f"Narration segment {i + 1} is silent or too quiet")
        durations.append(probe(wav))
    audio=build_audio(payload,work); landscape=work/"landscape.mp4"; vertical=work/"vertical.mp4"
    render_video("landscape",payload,durations,audio,landscape,work,"l",fps)
    render_video("vertical",payload,durations,audio,vertical,work,"v",fps)
    total=probe(landscape)
    if total < MIN_VIDEO_DURATION or total > MAX_VIDEO_DURATION:
        raise RuntimeError(f"Video duration must be between 1 and 5 minutes; got {total:.2f}s")
    landscape_meta=verify_video(landscape,(1920,1080),fps,total)
    vertical_meta=verify_video(vertical,(1080,1920),fps,total)
    short=None; limit=float(payload.get("verticalShortMaxSec") or 175)
    if total>limit:
        short=work/"vertical_short.mp4"
        trim(vertical,short,limit)
        short_meta=verify_video(short,(1080,1920),fps)
        if short_meta["durationSec"] > limit + 0.5: raise RuntimeError("vertical short exceeds configured duration limit")
    else:
        short_meta=None
    size=landscape.stat().st_size+vertical.stat().st_size+(short.stat().st_size if short else 0)
    result={"variants":{"landscape":"landscape.mp4","vertical":"vertical.mp4","verticalShort":"vertical_short.mp4" if short else None},
      "files":{"landscape":str(landscape.resolve()),"vertical":str(vertical.resolve()),"verticalShort":str(short.resolve()) if short else None},
      "durationSec":round(total,2),"sizeBytes":size,"segmentCount":len(segments),
      "fps":fps,"quality":{"status":"PASS","landscape":landscape_meta,"vertical":vertical_meta,"verticalShort":short_meta}}
    rp.write_text(json.dumps(result,indent=2)); print(json.dumps(result,indent=2))
if __name__=="__main__": main()
