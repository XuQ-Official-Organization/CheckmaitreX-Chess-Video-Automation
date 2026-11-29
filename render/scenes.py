"""Composable stickman stage with reusable character identities."""
import math
from functools import lru_cache
from PIL import ImageFont

FG=(230,232,235); DIM=(120,132,145); ACCENT=(246,130,31)
FLOOR=(34,39,46); WOOD=(58,44,34); LIGHT_SQ=(240,217,181); DARK_SQ=(181,136,99)
MAX_ACTORS=3
POSES={"stand":{"lean":0,"hip":0.0,"leg":13},"sit":{"lean":0,"hip":0.45,"leg":78},
       "lean":{"lean":18,"hip":0.0,"leg":13},"slump":{"lean":26,"hip":0.15,"leg":10},
       "cheer":{"lean":-6,"hip":0.0,"leg":18}}
ARMS={"down":(20,-20),"reach":(75,75),"up":(160,-160),"crossed":(55,-55),"chin":(150,-15),"point":(95,-15)}

def hex_color(value, fallback=FG):
    if not isinstance(value,str) or len(value)!=7 or not value.startswith("#"): return fallback
    try: return tuple(int(value[i:i+2],16) for i in (1,3,5))
    except ValueError: return fallback

def limb(draw,x,y,length,angle_deg,color,width):
    rad=math.radians(angle_deg)
    draw.line([(x,y),(x+length*math.sin(rad),y+length*math.cos(rad))],fill=color,width=width)

def draw_stick(draw,cx,cy,scale,pose,color=FG):
    w=max(3,int(scale*0.11)); lean=pose.get("lean",0); torso=scale*1.15
    shoulder=(cx+torso*math.sin(math.radians(lean)),cy-torso*math.cos(math.radians(lean)))
    draw.line([(cx,cy),shoulder],fill=color,width=w)
    r=scale*0.30; head=(shoulder[0],shoulder[1]-r*1.15)
    draw.ellipse([head[0]-r,head[1]-r,head[0]+r,head[1]+r],outline=color,width=w)
    eye_x=head[0]+r*.30*(1 if pose.get("face","right")=="right" else -1)
    eye_y=head[1]-r*.08
    dot=max(2,int(r*.13))
    if pose.get("blink"):
        draw.line([(eye_x-dot,eye_y),(eye_x+dot,eye_y)],fill=color,width=max(2,int(r*.10)))
    else:
        draw.ellipse([eye_x-dot,eye_y-dot,eye_x+dot,eye_y+dot],fill=color)
    mouth_y=head[1]+r*.38
    if pose.get("expression")=="smile":
        draw.arc([head[0]-r*.35,mouth_y-r*.15,head[0]+r*.35,mouth_y+r*.35],start=5,end=175,fill=color,width=max(2,w//2))
    elif pose.get("expression")=="concern":
        draw.arc([head[0]-r*.30,mouth_y-r*.05,head[0]+r*.30,mouth_y+r*.28],start=190,end=350,fill=color,width=max(2,w//2))
    else:
        draw.line([(head[0]-r*.22,mouth_y),(head[0]+r*.22,mouth_y)],fill=color,width=max(2,w//2))
    arm=scale*0.85
    limb(draw,*shoulder,arm,pose.get("arm_l",22),color,w)
    limb(draw,*shoulder,arm,pose.get("arm_r",-22),color,w)
    leg=scale*1.05
    limb(draw,cx,cy,leg,pose.get("leg_l",13),color,w)
    limb(draw,cx,cy,leg,pose.get("leg_r",-13),color,w)

def floor_line(draw,W,H,y_ratio=0.80):
    y=H*y_ratio
    draw.line([(0,y),(W,y)],fill=FLOOR,width=max(2,int(H*0.004)))
    return y

def arm_angles(name,face):
    left,right=ARMS.get(name,ARMS["down"])
    return (-left,-right) if face=="left" else (left,right)

def motion_offset(name,t,scale):
    if name=="bob": return 0.0,math.sin(t*math.pi*4)*scale*0.06
    if name=="sway": return math.sin(t*math.pi*2)*scale*0.10,0.0
    if name=="hop": return 0.0,-abs(math.sin(t*math.pi*5))*scale*0.35
    if name=="tremble": return math.sin(t*math.pi*40)*scale*0.02,0.0
    return 0.0,0.0

def draw_actor(draw,actor,identity,t,W,H,ground):
    height=float(identity.get("height",1.0) or 1.0)
    scale=H*0.105*min(1.5,max(0.65,height))
    pose=POSES.get(actor.get("pose","stand"),POSES["stand"])
    face=actor.get("face","right"); motion=actor.get("motion","still")
    x=W*float(actor.get("x",0.5)); y=ground-scale*pose["hip"]
    dx,dy=motion_offset(motion,t,scale); x+=dx; y+=dy
    stride=0.0
    if motion=="walk":
        direction=1 if face=="right" else -1
        x=W*(0.12+0.76*t if direction==1 else 0.88-0.76*t)
        stride=26*math.sin(t*math.pi*12)*direction
        y-=abs(math.sin(t*math.pi*12))*scale*0.06
    lean=pose["lean"]*(-1 if face=="left" else 1)
    if motion in ("bob","sway"): lean += math.sin(t*math.pi*2)*2.5
    leg=pose["leg"]; arm_l,arm_r=arm_angles(actor.get("arms","down"),face)
    gesture=math.sin(t*math.pi*2)*7 if actor.get("arms") in ("reach","up","point") else 0
    arm_l += gesture; arm_r -= gesture
    shadow_w=scale*.75
    draw.ellipse([x-shadow_w,ground-scale*.035,x+shadow_w,ground+scale*.12],fill=(15,17,21))
    expression="smile" if actor.get("pose")=="cheer" else "concern" if actor.get("pose")=="slump" else "neutral"
    blink=(.42 <= t <= .46) or (.86 <= t <= .90)
    draw_stick(draw,x,y,scale,{"lean":lean,"arm_l":arm_l,"arm_r":arm_r,
        "leg_l":leg+stride,"leg_r":-leg-stride,"face":face,"expression":expression,"blink":blink},hex_color(identity.get("color")))

@lru_cache(maxsize=8)
def piece_font(size):
    return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",size)

def draw_prop(draw,name,t,W,H,ground,fen=None):
    if name=="table":
        w,h=W*0.38,H*0.035
        draw.rectangle([W/2-w/2,ground-h,W/2+w/2,ground],fill=WOOD)
    elif name=="board":
        size=H*(0.32 if W>H else 0.20); x0,y0=W/2-size/2,ground-size-H*0.04
        draw.rectangle([x0,y0,x0+size,y0+size],fill=LIGHT_SQ); cell=size/8
        for row in range(8):
            for col in range(8):
                if (row+col)%2==0: draw.rectangle([x0+col*cell,y0+row*cell,x0+(col+1)*cell,y0+(row+1)*cell],fill=DARK_SQ)
        if isinstance(fen,str) and fen:
            rows=fen.split()[0].split("/")
            glyphs={"K":"♔","Q":"♕","R":"♖","B":"♗","N":"♘","P":"♙",
                    "k":"♚","q":"♛","r":"♜","b":"♝","n":"♞","p":"♟"}
            piece_face=piece_font(max(12,int(cell*.82)))
            for row,rank in enumerate(rows[:8]):
                col=0
                for symbol in rank:
                    if symbol.isdigit():
                        col+=int(symbol)
                        continue
                    if symbol not in glyphs or col>=8:
                        continue
                    glyph=glyphs[symbol]
                    box=draw.textbbox((0,0),glyph,font=piece_face,stroke_width=max(1,int(cell*.035)))
                    gx=x0+col*cell+(cell-(box[2]-box[0]))/2-box[0]
                    gy=y0+row*cell+(cell-(box[3]-box[1]))/2-box[1]
                    white=symbol.isupper()
                    draw.text((gx,gy),glyph,font=piece_face,fill=(250,248,240) if white else (35,38,43),
                              stroke_width=max(1,int(cell*.035)),stroke_fill=(70,56,43) if white else (240,226,204))
                    col+=1
    elif name=="clock":
        cx,cy,r=W*0.78,H*0.34,H*0.14
        draw.ellipse([cx-r,cy-r,cx+r,cy+r],outline=ACCENT,width=max(3,int(H*0.006)))
        minute,hour=math.radians(t*720),math.radians(t*180)
        draw.line([(cx,cy),(cx+r*.62*math.sin(minute),cy-r*.62*math.cos(minute))],fill=FG,width=max(3,int(H*.005)))
        draw.line([(cx,cy),(cx+r*.4*math.sin(hour),cy-r*.4*math.cos(hour))],fill=FG,width=max(4,int(H*.007)))
    elif name=="crowd":
        scale,sway=H*.075,math.sin(t*math.pi*3)*4
        for i,px in enumerate((.16,.84)):
            draw_stick(draw,W*px,ground+(sway if i==0 else -sway),scale,
                {"arm_l":20,"arm_r":-20,"leg_l":12,"leg_r":-12},DIM)
    elif name=="bubble":
        cx,cy=W*.5,H*.30; pulse=1+.06*math.sin(t*math.pi*4)
        for ratio in (.10,.16,.22):
            r=H*ratio*pulse
            draw.ellipse([cx-r,cy-r,cx+r,cy+r],outline=DIM,width=max(2,int(H*.004)))
            cy-=H*.055

def draw_stage(draw,stage,t,W,H,cast=None,fen=None):
    cast=cast or {}
    ground=floor_line(draw,W,H,.80)
    for prop in (stage.get("props") or [])[:3]:
        if prop in ("table","board","clock","crowd","bubble"): draw_prop(draw,prop,t,W,H,ground,fen)
    for actor in (stage.get("actors") or [])[:MAX_ACTORS]:
        if isinstance(actor,dict):
            actor_id=actor.get("id","narrator")
            identity=cast.get(actor_id,{"color":"#e6e8eb","height":1.0})
            draw_actor(draw,actor,identity,t,W,H,ground)
