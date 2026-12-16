import re,json,glob,os,sys
D="../";fsm=json.load(open(".build/fsm.json"))
dm=open("src/data-model.md").read();ERR=[]
SEC={};PUR={};SC={};secs=[]
for m in re.finditer(r"^## (\d+)\. (.+?)\n(.*?)(?=^## )",dm,flags=re.M|re.S):
    n=int(m[1]);slug=f"{n:02d}-"+re.sub(r"[^a-z]+","-",m[2].lower()).strip("-");secs.append((n,m[2],slug))
    for l in m[3].splitlines():
        q=re.match(r"\| ((?:`\w+`(?:, )?)+) \| ([GT]) \| (.*?) \|",l)
        if q:
            for x in re.findall(r"`(\w+)`",q[1]): SEC[x]=slug;SC[x]=q[2];PUR[x]=q[3]
SYS=set("membership subscription api_key sso_connection channel_account integration_connection outbox_event timer".split())
units=[];deps={};own={}
for f in sorted(glob.glob("src/milestones/0*.md")):
    for u,b in re.findall(r"^## (\d\.\d+) .*?\n(.*?)(?=^## |\Z)",open(f).read(),flags=re.M|re.S):
        units.append(u);dl=re.search(r"\*\*Depends on:\*\* (.*)",b)[1];g=re.search(r"(\d)\.(\d+) to \d\.(\d+)",dl)
        deps[u]=[f"{g[1]}.{i}" for i in range(int(g[2]),int(g[3])+1)] if g else re.findall(r"\d\.\d+",dl)
        q=re.search(r"\*\*New tables:\*\* (.*)",b)
        for x in re.findall(r"`(\w+)`",q[1]) if q else []: own[x]=u
def anc(u,s=None):
    s=set() if s is None else s
    for d in deps[u]:
        if d not in s: s.add(d);anc(d,s)
    return s
T={"u":("uuid","uuid"),"t":("text","text"),"i":("integer","integer"),"big":("bigint","bigint"),"m":("bigint","money"),"b":("boolean","boolean"),"ts":("timestamptz","timestamptz"),"d":("date","date"),"j":("jsonb","jsonb"),"n":("numeric(14,4)","numeric(14,4)"),"r":("numeric(7,4)","numeric(7,4)"),"tr":("numeric(7,6)","numeric(7,6)"),"cur":("char(3)","char(3)"),"ta":("text[]","text[]"),"ua":("uuid[]","uuid[]"),"point":("point","point"),"inet":("inet","inet"),"by":("bytea","bytea"),"range":("tstzrange","tstzrange"),"tsv":("tsvector","tsvector"),"vec":("vector(1024)","vector(1024)"),"fsm":("text","text"),"fsmof":("text","text")}
ACT="member|customer|visitor|ai|api_key|workflow|support|system"
LINE="catalog_item_id u? >catalog_item; description t; quantity n; unit_price m; discount m=0; tax_rate tr=0; total m"
def cols(tb,s):
    s=s.strip()
    if s in("-",""): return []
    out=[]
    parts=[p.strip() for p in re.split(r";(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)",s) if p.strip()]
    ex=[]
    for p in parts:
        if p=="line": ex+=LINE.split("; ")
        elif p in("subject","subject?"): q=p[7:];ex+=[f'subject_type t{q} "Table name of the record"',f'subject_id u{q} "Checked by the command, no foreign key"']
        elif p=="actor" or p.endswith(" actor"):
            pre=p[:-6]+"_" if p!="actor" else "actor_";ex+=[f"{pre}type t{{{ACT}}}",f"{pre}id u?"]
        else: ex.append(p)
    for p in ex:
        m=re.match(r"^(\w+) (\w+)(?::(\w+))?(\{[^}]*\})?(\?)?(?:=('(?:[^']*)'|[\w.]+))?(?: (>>?)(\w+))?(?: \"(.*)\")?$",p)
        if not m: ERR.append((tb,"parse",p));continue
        n,ty,arg,en,nul,df,rk,ref,note=m.groups()
        if ty not in T: ERR.append((tb,"type",p));continue
        c=dict(n=n,ty=ty,en=en[1:-1].split("|") if en else None,nul=bool(nul),df=df,ref=ref,ctl=rk==">>",note=note)
        if ty=="fsm": c["en"]=fsm[tb]["states"];c["df"]="'"+c["en"][0]+"'"
        if ty=="fsmof": c["en"]=fsm[arg]["states"];c["note"]=f"Status of `{arg}`"
        out.append(c)
    return out
def keys(tb,s):
    out=[];i=0
    while i<len(s):
        m=re.compile(r"\s*(GU|PU|PI|U|I|C|X)\(").match(s,i)
        if not m:
            if s[i:].strip(): ERR.append((tb,"key",s[i:]))
            break
        j=m.end();d=1
        while d: d+={"(":1,")":-1}.get(s[j],0);j+=1
        out.append((m[1],s[m.end():j-1]));i=j
    return out
TB={}
for l in open("src/tables.txt"):
    if not l.strip():continue
    p=l.rstrip("\n").split("||");h=p[0].split();TB[h[0]]=dict(ap=len(h)>1,c=cols(h[0],p[1]),k=keys(h[0],p[2].strip()) if len(p)>2 else [])
EX={}
for l in open("src/table-changes.txt"):
    if l.strip():
        p=l.rstrip("\n").split("||");u,t=p[0].split();EX[u,t]=dict(c=cols(t,p[1]),note=p[2].strip() if len(p)>2 else "")
isT=lambda t:SC[t]=="T"
def chk(u,t,cs):
    ok=anc(u)|{u}
    for c in cs:
        if c["ref"]:
            if c["ref"] not in TB: ERR.append((u,t,"no table",c["ref"]));continue
            if own[c["ref"]] not in ok: ERR.append((u,t,c["n"],"needs unit",own[c["ref"]]))
def coldef(t,c):
    s=f"{c['n']} {T[c['ty']][0]}"
    if c["n"]=="search" and c["ty"]=="tsv": return s+" generated always as (to_tsvector('simple', coalesce(heading, '') || ' ' || content)) stored"
    if not c["nul"]: s+=" not null"
    if c["df"]: s+=f" default {c['df']}"
    if c["en"]: s+=f" check ({c['n']} in ("+", ".join(f"'{e}'" for e in c["en"])+"))"
    return s
def fk(t,c):
    r=c["ref"]
    if isT(t) and isT(r):
        return f"foreign key (tenant_id, {c['n']}) references {r} (tenant_id, id)"+(f" on delete set null ({c['n']})" if (t,c['n'])==("ai_citation","chunk_id") else "")
    return f"foreign key ({c['n']}) references {r} (id)"
def emit(t):
    x=TB[t]
    b=["id uuid primary key"];late=[];idx=[]
    if isT(t): b.append("tenant_id uuid not null references tenant (id)")
    b+=[coldef(t,c) for c in x["c"]];b.append("created_at timestamptz not null default now()")
    if not x["ap"]: b+=["updated_at timestamptz not null default now()","version integer not null default 1"]
    if isT(t): b.append("unique (tenant_id, id)")
    nulls={c["n"] for c in x["c"] if c["nul"]};pre=["tenant_id"] if isT(t) else []
    for k,v in x["k"]:
        cond=None
        if k in("PU","PI"): v,cond=[q.strip() for q in v.split("~")]
        cl=[q.strip() for q in v.split(",") if q.strip()] if k not in("C","X") else []
        for q in cl:
            if q not in nulls and q not in [c["n"] for c in x["c"]]+["tenant_id","created_at"]: ERR.append((t,"key column",q))
        if k=="U": cl=pre+cl;b.append("unique "+("nulls not distinct " if nulls&set(cl) else "")+"("+", ".join(cl)+")")
        elif k=="GU": b.append("unique ("+", ".join(cl)+")")
        elif k=="C": b.append(f"check ({v})")
        elif k=="X":
            if v=="hnsw": idx.append(f"create index on {t} using hnsw (embedding vector_cosine_ops);");idx.append(f"create index on {t} using gin (search);")
            else: b.append(v)
        elif k=="I": idx.append(f"create index on {t} ({', '.join(pre+cl)});")
        elif k=="PU": cl=cl if "tenant_id" in cl or not isT(t) else pre+cl;idx.append(f"create unique index on {t} ({', '.join(cl)}) where {cond};")
        elif k=="PI": idx.append(f"create index on {t} ({', '.join(cl)}) where {cond};")
    for c in x["c"]:
        if c["ref"]: late.append(f"alter table {t} add {fk(t,c)};")
    s=f"create table {t} (\n  "+",\n  ".join(b)+"\n);"+("\n"+"\n".join(idx) if idx else "")
    if isT(t): s+=f"\nselect apply_tenant_policy('{t}'{', false' if t in FIXED else ''});"
    ch='' if t in FIXED else ', update, delete'
    if not isT(t):
        s+=f"\ngrant select, insert{ch} on {t} to app_system;"
        if t in("plan","plan_entitlement","integration_provider","metric_definition","tenant_domain"): s+=f"\ngrant select on {t} to app_runtime;"
    if t in SYS: s+=f"\ncreate policy system_access on {t} to app_system using (true) with check (true);\ngrant select, update on {t} to app_system;"
    if t=="tenant": s+="\nalter table tenant enable row level security;\nalter table tenant force row level security;\ncreate policy own_tenant on tenant to app_runtime\n  using (id = nullif(current_setting('app.tenant_id', true), '')::uuid);\ncreate policy system_access on tenant to app_system using (true) with check (true);\ngrant select, update on tenant to app_runtime;"
    return s,late
FIXED={"state_transition","audit_log","stock_movement","platform_audit_log","terms_acceptance"}
OPER={"tenant","tenant_placement","placement_move","tenant_job_step","contract","subscription","entitlement_override","plan","support_access_grant","platform_audit_log"}
HEAD="""-- Full schema in the order of the milestone units. Needs PostgreSQL 15 or later with btree_gist and pgvector.

create extension if not exists btree_gist;
create extension if not exists vector;

-- app_runtime works inside one company. app_system finds companies, signs people in and reads the queues.
do $$ begin create role app_runtime nologin; exception when duplicate_object then null; end $$;
do $$ begin create role app_system nologin; exception when duplicate_object then null; end $$;

create function apply_tenant_policy(t regclass, changeable boolean default true) returns void language plpgsql as $$
begin
  execute format('alter table %s enable row level security', t);
  execute format('alter table %s force row level security', t);
  execute format('create policy tenant_isolation on %s to app_runtime
    using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
    with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  execute format('grant select, insert on %s to app_runtime', t);
  if changeable then
    execute format('grant update, delete on %s to app_runtime', t);
  end if;
end $$;"""
out=[HEAD]
extra={"membership":"""alter table app_user enable row level security;
alter table app_user force row level security;
create policy system_access on app_user to app_system using (true) with check (true);
create policy colleagues on app_user for select to app_runtime
  using (exists (select 1 from membership m where m.user_id = app_user.id));
grant select on app_user to app_runtime;"""}
OPER=["tenant","subscription","contract","plan","support_access_grant","platform_audit_log"]
extra["platform_audit_log"]="do $$ begin create role app_operator nologin; exception when duplicate_object then null; end $$;\n"+"\n".join((f"create policy operator_access on {x} for select to app_operator using (true);\n" if x in("tenant","subscription","support_access_grant") else "")+f"grant select on {x} to app_operator;" for x in OPER)
for u in units:
    ts=[x for x in TB if own[x]==u];xs=[(x,e) for (uu,x),e in EX.items() if uu==u]
    o=[f"-- Unit {u}"];late=[]
    for x in ts:
        chk(u,x,TB[x]["c"]);s,l=emit(x);late+=l;o.append(s)
    for x,e in xs:
        chk(u,x,e["c"])
        if not e["c"]: continue
        o.append(f"alter table {x}\n  "+",\n  ".join("add "+coldef(x,c) for c in e["c"])+";");late+=[f"alter table {x} add {fk(x,c)};" for c in e["c"] if c["ref"]]
    if u=="6.3": late.append("alter table stock_reservation add check (num_nonnulls(order_line_id, production_order_id) = 1);")
    if u=="6.4": late.append("alter table route_stop add check (num_nonnulls(appointment_id, delivery_id) = 1);")
    if u=="2.3": late.append("create unique index on sales_order (tenant_id, quote_id) where quote_id is not null;")
    late+=[extra[x] for x in ts if x in extra]
    if late: o.append("\n".join(late))
    if len(o)>1: out.append("\n\n".join(o))
for (u,t) in EX:
    if own[t] not in anc(u) and (u,t)!=("6.4","route_stop"): ERR.append((u,"extends",t,own[t]))
os.makedirs(D+"data-model",exist_ok=True)
open(D+"data-model/schema.sql","w").write("\n\n".join(out)+"\n")
FT={"delivery":"appointment"}
TT=json.loads(json.dumps({k:v["title"].lower().replace(" ","-") for k,v in fsm.items()}))
def row(t,c,root,up):
    d=[]
    if c["ty"]=="fsm": d.append(f"State of the [workflow]({up}state-machines.md#{TT[t]}): "+", ".join(f"`{e}`" for e in c["en"]))
    elif c["en"]: d.append("One of "+", ".join(f"`{e}`" for e in c["en"]))
    if c["ref"]:
        d.append(f"→ [`{c['ref']}`]({root}{SEC[c['ref']]}.md#{c['ref']})")
    if c["note"]: d.append(c["note"])
    if c["ty"]=="m" and not d: d.append("Minor units")
    return f"| `{c['n']}` | {T[c['ty']][1]} | {'yes' if c['nul'] else 'no'} | {'`'+c['df']+'`' if c['df'] else '—'} | {'. '.join(d) or '—'} |"
H="| Column | Type | Null | Default | Description |\n|---|---|---|---|---|\n"
def rules(t):
    x=TB[t];r=[];pre="`tenant_id`, " if isT(t) else ""
    f=lambda v:", ".join(f"`{q.strip()}`" for q in v.split(",") if q.strip())
    for k,v in x["k"]:
        if k=="U": r.append(f"unique ({(pre+f(v)).rstrip(', ')})")
        elif k=="GU": r.append(f"unique across the platform ({f(v)})")
        elif k=="PU":
            a,c=v.split("~");a=f(a);a=a if "`tenant_id`" in a or not isT(t) else pre+a;r.append(f"unique ({a}) where `{c.strip()}`")
        elif k=="I": r.append(f"index ({pre+f(v)})")
        elif k=="PI": a,c=v.split("~");r.append(f"index ({f(a)}) where `{c.strip()}`")
        elif k=="C": r.append(f"check `{v}`")
        elif k=="X": r.append("vector index (HNSW) on `embedding`, text index on `search`" if v=="hnsw" else f"`{v}`")
    return r
def struct(t,root,up):
    s=H+"\n".join(row(t,c,root,up) for c in TB[t]["c"])+"\n";r=rules(t)
    return s+("\nRules: "+"; ".join(r)+".\n" if r else "")
CB={"T":"`id`, `tenant_id`, ","G":"`id`, "}
def kind(t): return ("tenant-owned" if isT(t) else "global")+(", append-only" if TB[t]["ap"] else "")
DOM={}
name={s:n for _,n,s in secs}
msf={os.path.basename(f)[1]:os.path.basename(f) for f in glob.glob("src/milestones/0*.md")}
titles={u:t for f in glob.glob("src/milestones/0*.md") for u,t in re.findall(r"^## (\d\.\d+) (.*)$",open(f).read(),flags=re.M)}
def ulink(u,up): a=f"{u} {titles[u]}";return f"[{u}]({up}milestones/{msf[u[0]]}#{re.sub(r'[^a-z0-9 -]','',a.lower()).replace(' ','-')})"
for n,nm,s in secs:
    o=[f"# {nm}","[Data model](../data-model.md), section "+str(n)+". Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here."]
    for t in [x for x in SEC if SEC[x]==s]:
        o.append(f"## {t}");o.append(f"{PUR[t].rstrip('.')}. {kind(t).capitalize()}. Created in unit {ulink(own[t],'../')}.");o.append(struct(t,"","../").strip())
        ex=[(u,e) for (u,tt),e in EX.items() if tt==t]
        for u,e in ex:
            o.append(f"**Changed in unit {ulink(u,'../')}.** {e['note']}".strip())
            if e["c"]: o.append((H+"\n".join(row(t,c,"","../") for c in e["c"])).strip())
    open(D+f"data-model/{s}.md","w").write("\n\n".join(o)+"\n")
UN={}
for u in units:
    a=[];L="../data-model/"
    nt=[t for t in TB if own[t]==u]
    xs=[(t,e) for (uu,t),e in EX.items() if uu==u]
    if nt or xs: a.append("**Data**")
    r=[]
    if nt: r.append("- New: "+"; ".join(f"[`{t}`]({L}{SEC[t]}.md#{t})" for t in nt))
    for t,e in xs:
        cs=", ".join(f"`{c['n']}`" for c in e["c"])
        r.append(f"- Changed: [`{t}`]({L}{SEC[t]}.md#{t})"+(f", adds {cs}" if cs else "")+(f". {e['note']}" if e["note"] else "."))
    if r: a.append("\n".join(r))
    UN[u]="\n\n".join(a)
json.dump(UN,open(".build/structs.json","w"))
# overview
t=dm
t=t.replace("| Entity | Scope | Purpose | Key columns |\n|---|---|---|---|","| Table | Scope | Purpose | Created in |\n|---|---|---|---|")
def ov(m):
    xs=re.findall(r"`(\w+)`",m[1]);us=[]
    for x in xs:
        if own[x] not in us: us.append(own[x])
    return f"| {', '.join(f'[`{x}`](data-model/{SEC[x]}.md#{x})' for x in xs)} | {m[2]} | {m[3]} | {', '.join(ulink(u,'') for u in us)} |"
t=re.sub(r"^\| ((?:`\w+`(?:, )?)+) \| ([GT]) \| (.*?) \| .* \|$",ov,t,flags=re.M)
for a,b in [("**G** is global platform data, **T** is tenant-owned data. Only key columns are listed.","**G** is global platform data, **T** is tenant-owned data. Each table name links to its columns, types, references and rules. The same definitions exist as [SQL](data-model/schema.sql)."),
 ("[workflows](state-machines.md) defines every `status` column marked **FSM**;","[workflows](state-machines.md) defines every `status` column;"),
 ("| Common columns | `created_at`, `updated_at`, and `version int` for optimistic locking on rows that staff edit. Not repeated below. |","| Common columns | Every table has `id` and `created_at`. Tenant-owned tables have `tenant_id`. All except append-only tables have `updated_at` and `version integer` for optimistic locking. These are not repeated in the table descriptions. |\n| Position | `point` as longitude, latitude. |"),
 ]:
    assert t.count(a)==1,a[:50];t=t.replace(a,b)
open(D+"data-model.md","w").write(t)
print("tables",len(TB),"columns",sum(len(x["c"]) for x in TB.values())+sum(len(e["c"]) for e in EX.values()));print(*ERR or ["ok"],sep="\n")

sys.exit(1 if ERR else 0)
