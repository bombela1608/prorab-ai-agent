import os,json,glob
from html import escape
from PIL import ImageFont
D="../wireframes/"; os.makedirs(D,exist_ok=True)
for f in glob.glob(D+"*.svg"): os.remove(f)
import subprocess
FP=subprocess.check_output(["fc-match","-f","%{file}","Liberation Sans"]).decode()
F={}
def tw(s,z): F.setdefault(z,ImageFont.truetype(FP,z)); return F[z].getlength(s)
def fit(s,w,z=12):
    s=str(s)
    if tw(s,z)<=w: return s
    while s and tw(s+"…",z)>w: s=s[:-1]
    return s+"…"
L="#9aa3ad";T="#2b3440";G="#eef1f4";A="#cfe9e6";AD="#0f766e"
class C:
    def __init__(s): s.o=[]
    def r(s,x,y,w,h,f="#fff",st=L,rx=4): s.o.append(f'<rect x="{x:.0f}" y="{y:.0f}" width="{w:.0f}" height="{h:.0f}" rx="{rx}" fill="{f}" stroke="{st}"/>')
    def t(s,x,y,v,z=12,w=None,b=False,c=T,a="start"):
        if w: v=fit(v,w,z)
        s.o.append(f'<text x="{x:.0f}" y="{y:.0f}" font-size="{z}" fill="{c}" text-anchor="{a}"{" font-weight=%s600%s"%(chr(34),chr(34)) if b else ""}>{escape(str(v))}</text>')
    def l(s,x1,y1,x2,y2,c=L,d=""): s.o.append(f'<line x1="{x1:.0f}" y1="{y1:.0f}" x2="{x2:.0f}" y2="{y2:.0f}" stroke="{c}"{" stroke-dasharray=%s4 3%s"%(chr(34),chr(34)) if d else ""}/>')
def wrap(s,w,z=12):
    out=[];cur=""
    for k in s.split():
        n=(cur+" "+k).strip()
        if tw(n,z)>w and cur: out.append(cur);cur=k
        else: cur=n
    return out+[cur]
def btn(c,x,y,v,p=False):
    w=tw(v,12)+22; c.r(x,y,w,26,AD if p else "#fff",AD if p else L); c.t(x+11,y+17,v,c="#fff" if p else T); return w
def block(c,b,x,y,w):
    k=b[0]
    if k=="kpi":
        n=len(b[1]);cw=(w-10*(n-1))/n
        for i,(a,v) in enumerate(b[1]):
            X=x+i*(cw+10);c.r(X,y,cw,56);c.t(X+10,y+20,a,11,cw-18,c="#66717d");c.t(X+10,y+43,v,17,cw-18,True)
        return 56
    if k=="h": c.t(x,y+14,b[1],14,w,True); return 18
    if k=="p":
        ls=wrap(b[1],w)
        for i,l in enumerate(ls): c.t(x,y+12+i*17,l,c="#4b5661")
        return 17*len(ls)
    if k=="note":
        ls=wrap(b[1],w-20);h=17*len(ls)+12;c.r(x,y,w,h,A,AD)
        for i,l in enumerate(ls): c.t(x+10,y+19+i*17,l)
        return h
    if k=="table":
        cols,rows=b[1],b[2];n=len(cols);ws=b[3] if len(b)>3 else [1]*n;tot=sum(ws);ws=[w*q/tot for q in ws]
        c.r(x,y,w,26*(len(rows)+1));c.r(x,y,w,26,G)
        for j,row in enumerate([cols]+rows):
            X=x
            for q,v in zip(ws,row): c.t(X+8,y+26*j+17,v,w=q-12,b=j==0);X+=q
            if j: c.l(x,y+26*j,x+w,y+26*j)
        return 26*(len(rows)+1)
    if k=="board":
        n=len(b[1]);cw=(w-8*(n-1))/n;m=max(len(q[1]) for q in b[1]);h=32+m*50
        for i,(a,cs) in enumerate(b[1]):
            X=x+i*(cw+8);c.r(X,y,cw,h,G);c.t(X+8,y+19,a,w=cw-14,b=True)
            for j,s in enumerate(cs):
                c.r(X+6,y+28+j*50,cw-12,44)
                for q,l in enumerate(s.split("|")[:2]): c.t(X+13,y+46+j*50+q*16,l,w=cw-26,c=T if not q else "#66717d")
        return h
    if k=="tabs":
        X=x
        for i,v in enumerate(b[1]):
            q=tw(v,12)+20;c.t(X+10,y+17,v,b=i==0);
            if i==0: c.r(X,y+23,q,2,AD,AD,0)
            X+=q+(6 if i==0 else 0)
        c.l(x,y+25,x+w,y+25);return 26
    if k=="filters":
        X=x
        for v in b[1]:
            q=tw(v,12)+32
            if X+q>x+w: break
            c.r(X,y,q,26);c.t(X+10,y+17,v);c.t(X+q-16,y+17,"▾",10);X+=q+8
        return 26
    if k=="btns":
        X=x;Y=y
        for i,v in enumerate(b[1]):
            q=tw(v,12)+22
            if X+q>x+w and X>x: X=x;Y+=32
            btn(c,X,Y,v,i==0);X+=q+8
        return Y-y+26
    if k=="form":
        n=b[2] if len(b)>2 else 1;cw=(w-12*(n-1))/n
        for i,(a,v) in enumerate(b[1]):
            X=x+(i%n)*(cw+12);Y=y+(i//n)*50;c.t(X,Y+11,a,11,cw,c="#66717d");c.r(X,Y+16,cw,26);c.t(X+8,Y+33,v,w=cw-14)
        return 50*((len(b[1])+n-1)//n)-8
    if k=="list":
        for i,v in enumerate(b[1]):
            a,*r=v.split("|");c.r(x,y+i*46,w,40);c.t(x+10,y+i*46+(17 if r else 25),a,w=w-20,b=bool(r))
            if r: c.t(x+10,y+i*46+33,r[0],11,w-20,c="#66717d")
        return 46*len(b[1])-6
    if k=="check":
        for i,(v,on) in enumerate(b[1]):
            c.r(x,y+i*26+3,15,15,A if on else "#fff",AD if on else L,2)
            if on: c.t(x+3,y+i*26+15,"✓",11)
            c.t(x+24,y+i*26+15,v,w=w-26)
        return 26*len(b[1])-4
    if k=="chat":
        Y=y
        for who,s in b[1]:
            mw=w*.76;ls=wrap(s,mw-20);q=max([tw(l,12) for l in ls]+[tw(who,10)])+20;h=17*len(ls)+24;me=who.startswith(">")
            X=x+w-q if me else x;c.r(X,Y,q,h,A if me else G,AD if me else L,8);c.t(X+10,Y+14,who.lstrip(">"),10,c="#66717d")
            for i,l in enumerate(ls): c.t(X+10,Y+30+i*17,l)
            Y+=h+8
        return Y-y-8
    if k=="chart":
        h=b[3] if len(b)>3 else 150;c.r(x,y,w,h);c.t(x+10,y+19,b[1],w=w-20,b=True);bx=x+16;bw=w-32;by=y+h-14;hh=h-50;vals=[.45,.6,.5,.7,.62,.82,.78,.9]
        if b[2]=="bar":
            for i,v in enumerate(vals): q=bw/8;c.r(bx+i*q+4,by-hh*v,q-8,hh*v,A,AD,1)
        else:
            q=bw/7;pts=[(bx+i*q,by-hh*v*.85) for i,v in enumerate(vals)]
            if b[2]=="range":
                up=[(pts[i][0],pts[i][1]-(i-4)*7) for i in range(4,8)];dn=[(pts[i][0],pts[i][1]+(i-4)*7) for i in range(7,3,-1)]
                c.o.append('<polygon points="'+" ".join(f"{a:.0f},{d:.0f}" for a,d in up+dn)+f'" fill="{A}"/>')
            c.o.append('<polyline points="'+" ".join(f"{a:.0f},{d:.0f}" for a,d in pts)+f'" fill="none" stroke="{AD}" stroke-width="2"/>')
        c.l(bx,by,bx+bw,by);return h
    if k=="cal":
        cols,rows,ev=b[1],b[2],b[3];lw=52;cw=(w-lw)/len(cols);rh=30;h=26+rh*len(rows);c.r(x,y,w,h);c.r(x,y,w,26,G)
        for i,v in enumerate(cols): c.t(x+lw+i*cw+8,y+17,v,w=cw-12,b=True);c.l(x+lw+i*cw,y,x+lw+i*cw,y+h)
        for j,v in enumerate(rows): c.t(x+6,y+26+j*rh+19,v,11,lw-8,c="#66717d");c.l(x,y+26+j*rh,x+w,y+26+j*rh)
        for ci,r0,n,s in ev: c.r(x+lw+ci*cw+3,y+26+r0*rh+3,cw-6,n*rh-6,A,AD);c.t(x+lw+ci*cw+9,y+26+r0*rh+19,s,11,cw-16)
        return h
    if k=="gantt":
        cols,rows=b[1],b[2];lw=110;cw=(w-lw)/len(cols);h=26+32*len(rows);c.r(x,y,w,h);c.r(x,y,w,26,G)
        for i,v in enumerate(cols): c.t(x+lw+i*cw+6,y+17,v,11,cw-8,True);c.l(x+lw+i*cw,y,x+lw+i*cw,y+h)
        for j,(v,es) in enumerate(rows):
            Y=y+26+32*j;c.l(x,Y,x+w,Y);c.t(x+8,Y+20,v,w=lw-12)
            for a,n,s in es: c.r(x+lw+a*cw+2,Y+4,n*cw-4,24,A,AD);c.t(x+lw+a*cw+8,Y+20,s,11,n*cw-14)
        return h
    if k=="map":
        h=b[2];c.r(x,y,w,h,"#f5f7f2");
        for i in (.3,.62): c.l(x,y+h*i,x+w,y+h*(i+.08),"#d5dbd0")
        for i in (.25,.6,.85): c.l(x+w*i,y,x+w*(i-.07),y+h,"#d5dbd0")
        p=[(.14,.72),(.36,.4),(.6,.6),(.82,.26)];c.o.append('<polyline points="'+" ".join(f"{x+w*a:.0f},{y+h*d:.0f}" for a,d in p)+f'" fill="none" stroke="{AD}" stroke-width="2" stroke-dasharray="5 4"/>')
        for i,(a,d) in enumerate(p): c.o.append(f'<circle cx="{x+w*a:.0f}" cy="{y+h*d:.0f}" r="10" fill="{AD}"/>');c.t(x+w*a,y+h*d+4,i+1,11,c="#fff",a="middle")
        c.t(x+10,y+h-10,b[1],11,w-20,c="#66717d");return h
    if k=="flow":
        n=len(b[1]);cw=min(150,(w-26*(n-1))/n);cur=next((i for i,(a,_) in enumerate(b[1]) if a=="Now" or " of " in a),next((i for i,(a,_) in enumerate(b[1]) if a.startswith("Step 2")),0))
        for i,(a,s) in enumerate(b[1]):
            X=x+i*(cw+26);c.r(X,y,cw,52,A if i==cur else "#fff",AD if i==cur else L);c.t(X+8,y+18,a,10,cw-14,c="#66717d");c.t(X+8,y+37,s,w=cw-14,b=True)
            if i<n-1: c.l(X+cw,y+26,X+cw+22,y+26);c.t(X+cw+15,y+30,"›",14)
        return 52
    if k=="cols":
        ws=b[2] if len(b)>2 else [1]*len(b[1]);tot=sum(ws);X=x;m=0;av=w-18*(len(ws)-1)
        for bs,q in zip(b[1],ws): cw=av*q/tot;m=max(m,stack(c,bs,X,y,cw));X+=cw+18
        return m
    raise Exception(k)
def stack(c,bs,x,y,w):
    Y=y
    for b in bs: Y+=block(c,b,x,Y,w)+14
    return Y-y-14
NAV=["Dashboard","Inbox","Leads","Quotes","Orders","Calendar","Invoices","Customers","Catalog","Stock","Marketing","Team","Analytics","Workflows","Settings"]
IDX=[]
def save(id,unit,title,c,w,h):
    n=f"{id}.svg";open(D+n,"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h:.0f}" viewBox="0 0 {w} {h:.0f}" font-family="Liberation Sans, Arial, Helvetica, sans-serif" role="img" aria-label="{escape(title)}"><rect width="{w}" height="{h:.0f}" fill="#fff"/>'+"".join(c.o)+"</svg>\n");IDX.append((unit,n,title))
def web(unit,id,title,nav,acts,bs,plain=False):
    c=C();W=960;x0=20 if plain else 168;y=64;bw=W-x0-20;h=stack(c,bs,x0,y,bw);H=max(y+h+20,0 if plain else 450)
    f=C();f.r(.5,.5,W-1,H-1,"#fff",L,6)
    if not plain:
        f.r(.5,.5,148,H-1,G,L,6);f.t(14,26,"Company ▾",13,b=True)
        for i,v in enumerate(NAV):
            if v==nav: f.r(8,41+i*26,132,24,A,A)
            f.t(18,57+i*26,v,b=v==nav)
    f.t(x0,36,title,17,b=True);X=W-20
    for i,v in reversed(list(enumerate(acts))): q=tw(v,12)+22;X-=q;btn(f,X,18,v,i==0);X-=8
    f.l(x0 if not plain else 0,52,W,52);f.o+=c.o;save(id,unit,title,f,W,H)
def mob(unit,id,title,bs,nav=None):
    c=C();W=320;h=stack(c,bs,16,62,288);H=max(62+h+(64 if nav else 20),420);f=C();f.r(.5,.5,W-1,H-1,"#fff",L,18);f.t(160,32,title,15,280,True,a="middle");f.l(0,48,W,48);f.o+=c.o
    if nav:
        f.l(0,H-44,W,H-44)
        for i,v in enumerate(nav): f.t(W/len(nav)*(i+.5),H-18,v,11,b=i==0,a="middle",c=AD if i==0 else T)
    save(id,unit,title,f,W,H)
exec(open("src/screens.py").read())
json.dump(IDX,open(".build/wf.json","w"));print(len(IDX))
