"""Procedural story environments and camera framing."""
import math

def _rect(draw,x0,y0,x1,y1,fill): draw.rectangle([x0,y0,x1,y1],fill=fill)

def env_hall(draw,t,W,H):
    _rect(draw,0,0,W,H,(26,24,30)); _rect(draw,0,H*.78,W,H,(40,34,31))
    for i in range(3):
        x=W*(.10+i*.30); w=W*.15
        _rect(draw,x,H*.10,x+w,H*.60,(52,58,74))
        draw.line([(x+w/2,H*.10),(x+w/2,H*.60)],fill=(26,24,30),width=4)
    glow=.55+.15*math.sin(t*math.pi*2); cx,cy=W*.5,H*.06; r=H*.05
    draw.ellipse([cx-r,cy-r,cx+r,cy+r],fill=(90,78,52))
    draw.ellipse([cx-r*2.4,cy-r*2.4,cx+r*2.4,cy+r*2.4],outline=(int(70*glow),int(60*glow),int(38*glow)),width=3)

def env_castle(draw,t,W,H):
    _rect(draw,0,0,W,H,(22,21,26)); _rect(draw,0,H*.78,W,H,(34,32,36))
    for row in range(6):
        y=H*(.10+row*.11); offset=(row%2)*W*.06
        for col in range(6):
            x=offset+col*W*.18
            draw.rectangle([x,y,x+W*.16,y+H*.09],outline=(40,39,46),width=3)
    flicker=.7+.3*math.sin(t*math.pi*9)
    for px in (.12,.88):
        cx,cy,r=W*px,H*.30,H*.035
        draw.ellipse([cx-r,cy-r,cx+r,cy+r],fill=(int(220*flicker),int(120*flicker),int(40*flicker)))

def env_street(draw,t,W,H):
    _rect(draw,0,0,W,H,(18,20,28)); _rect(draw,0,H*.72,W,H,(30,30,36))
    for i,h in enumerate((.42,.55,.36,.60,.44,.52)):
        x=W*i*.17; w=W*.15; _rect(draw,x,H*(.72-h),x+w,H*.72,(24,26,34))
        for row in range(3):
            for col in range(2):
                wx=x+w*(.18+col*.42); wy=H*(.72-h)+H*.06+row*H*.09
                draw.rectangle([wx,wy,wx+w*.22,wy+H*.05],fill=(70,62,40) if (row+col+i)%3==0 else (32,34,42))

def env_room(draw,t,W,H):
    _rect(draw,0,0,W,H,(28,26,30)); _rect(draw,0,H*.78,W,H,(44,38,34))
    _rect(draw,W*.62,H*.14,W*.88,H*.52,(58,66,84))
    draw.line([(W*.75,H*.14),(W*.75,H*.52)],fill=(28,26,30),width=5)
    draw.line([(W*.62,H*.33),(W*.88,H*.33)],fill=(28,26,30),width=5)
    _rect(draw,W*.06,H*.60,W*.34,H*.78,(52,40,32))

def env_arena(draw,t,W,H):
    _rect(draw,0,0,W,H,(14,15,20)); _rect(draw,0,H*.78,W,H,(32,30,38))
    for i in range(4):
        r=H*(.10+i*.05); cx=W*(.25+i*.17)
        draw.ellipse([cx-r,H*.02-r,cx+r,H*.02+r],fill=(34,36,46))
    beam=.5+.2*math.sin(t*math.pi*2)
    for px in (.30,.70):
        draw.polygon([(W*px,0),(W*px-W*.16,H*.78),(W*px+W*.16,H*.78)],
                     fill=(int(40*beam),int(38*beam),int(48*beam)))

def env_outdoor(draw,t,W,H):
    _rect(draw,0,0,W,H*.55,(30,38,56)); _rect(draw,0,H*.55,W,H*.78,(34,44,40)); _rect(draw,0,H*.78,W,H,(28,34,30))
    for i in range(3):
        cx=W*(.15+i*.34); r=H*(.10+i*.02)
        draw.ellipse([cx-r*2,H*.55-r,cx+r*2,H*.55+r],fill=(30,40,36))
    for i in range(4):
        x=W*(.08+i*.28); draw.line([(x,H*.55),(x,H*.36)],fill=(28,32,30),width=6)

def env_void(draw,t,W,H):
    _rect(draw,0,0,W,H,(11,13,16)); cx,cy=W*.5,H*.45
    for i in range(6):
        r=H*(.10+i*.09); shade=18+i*3
        draw.ellipse([cx-r,cy-r,cx+r,cy+r],outline=(shade,shade+2,shade+5),width=2)

ENVIRONMENTS={"hall":env_hall,"castle":env_castle,"street":env_street,"room":env_room,
              "arena":env_arena,"outdoor":env_outdoor,"void":env_void}
def draw_environment(name,draw,t,W,H): ENVIRONMENTS.get(name,env_void)(draw,t,W,H)

SHOT_SCALE={"wide":1.0,"two":1.30,"medium":1.45,"group":1.15,"close":2.10}
def camera_box(shot,focus,t,W,H):
    scale=SHOT_SCALE.get(shot,1.0)*(1.0+.08*t)
    vw,vh=W/scale,H/scale
    cx=W*min(.88,max(.12,float(focus)+(t-.5)*.035)); cy=H*(.55+.012*math.sin(t*math.pi*2))
    x0=max(0.0,min(W-vw,cx-vw/2)); y0=max(0.0,min(H-vh,cy-vh/2))
    return (int(x0),int(y0),int(x0+vw),int(y0+vh))
