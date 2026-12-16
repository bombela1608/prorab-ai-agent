import fs from 'fs'; import {createRequire} from 'module';
const D='../api/graphql/'; 
import {parse,print,buildASTSchema,validateSchema} from 'graphql';
const fsm=JSON.parse(fs.readFileSync('.build/fsm.json')); const errs=[]; const ops=[]; const used={};
const common=fs.readFileSync('src/common.gql','utf8'), commonStaff=fs.readFileSync('src/common-staff.gql','utf8');
fs.rmSync(D,{recursive:true,force:true}); fs.mkdirSync(D+'staff',{recursive:true});
function run(name,src){
  const staff=name==='staff'; const files=[]; let file,unit; const conn=new Set(),pay=new Set(); let desc='';
  const add=s=>{unit.push(s)}; const auto=[];
  const op=(kind,l)=>{const m=l.match(/^(\w+)(\(.*\))?: ([^|]+?) \| ([\w.]+)(?: \| (\w+)\.(\w+))?$/); if(!m){errs.push(['parse',l]);return}
    let [,n,args='',ret,perm,mach,ev]=m; 
    if(kind==='Query'&&ret[0]==='*'){const T=ret.slice(1); args=args?args.replace(/\)$/,', first: Int = 50, after: String)'):'(first: Int = 50, after: String)'; ret=T+'Connection!'; if(!conn.has(T)){conn.add(T);auto.push(`type ${T}Connection { nodes: [${T}!]!, pageInfo: PageInfo!, totalCount: Int }`)}}
    if(kind==='Mutation'&&ret!=='DeletePayload!'){if(!pay.has(ret)){pay.add(ret);const f=ret[0].toLowerCase()+ret.slice(1);auto.push(`type ${ret}Payload { ${f}: ${ret}, errors: [UserError!]! }`)} ret+='Payload!'; if(/^\(id: ID!?[,)]/.test(args))args=args.replace(/\)$/,', version: Int)')}
    if(mach){if(!fsm[mach]?.events.includes(ev))errs.push(['event',n,mach,ev]);(used[mach]??=new Set()).add(ev)}
    ops.push({schema:name,file:file.name,unit:unit.id,kind,name:n,perm,mach,ev});
    add(`extend type ${kind} { ${desc} ${n}${args}: ${ret} @auth(permission: "${perm}")${mach?` @transition(machine: "${mach}", event: "${ev}")`:''} }`); desc=''};
  for(const l of src.split('\n')){ if(!l.trim())continue;
    if(l.startsWith('%file')){file={name:l.slice(6),units:[]};files.push(file)}
    else if(l.startsWith('%unit')){unit=[];unit.id=l.slice(6);file.units.push(unit)}
    else if(l.startsWith('"')){desc=l+'\n'; }
    else if(l.startsWith('%t ')){const m=l.match(/^%t (\w+) \{ (.*) \}$/); add(`${desc}type ${m[1]} implements Node { id: ID!, createdAt: DateTime!, updatedAt: DateTime!, version: Int!, ${m[2]} }`);desc=''}
    else if(l.startsWith('%status')){const [,t,m]=l.split(' ');if(!fsm[m])errs.push(['machine',m]);add(`enum ${t}Status { ${fsm[m].states.map(s=>s.toUpperCase()).join(' ')} }`)}
    else if(l.startsWith('%q '))op('Query',l.slice(3)); else if(l.startsWith('%m '))op('Mutation',l.slice(3));
    else if(l.startsWith('%s '))op('Subscription',l.slice(3));
    else if(l.startsWith('%d '))op('Mutation',l.slice(3).replace(' | ',': DeletePayload! | '));
    else {add(desc+l);desc=''}
    while(auto.length)add(auto.shift());
  }
  // merge consecutive extends inside a unit
  const fmt=u=>{const isOp=x=>/^extend type (Query|Mutation|Subscription) /.test(x);const types=u.filter(x=>!isOp(x)); const by={Query:[],Mutation:[],Subscription:[]};
    for(const x of u.filter(isOp)){const m=x.match(/^extend type (\w+) \{([\s\S]*)\}$/);by[m[1]].push(m[2])}
    const e=Object.entries(by).filter(([,v])=>v.length).map(([k,v])=>`extend type ${k} {\n${v.join('\n')}\n}`);
    return `# Unit ${u.id}\n\n`+print(parse([...types,...e].join('\n')))};
  let all=common+(staff?commonStaff:(src.includes('%s ')?'type Subscription\n':'')); 
  const usedScalars=all; const bodyText=files.map(f=>f.units.map(fmt).join('\n\n')).join('\n'); let hd=parse(all); if(!staff){for(let ch=true;ch;){ch=false;hd={...hd,definitions:hd.definitions.filter(d=>{const n=d.name.value;if(/^(Query|Mutation|Subscription|auth|transition)$/.test(n))return true;const rest=hd.definitions.filter(x=>x!==d).map(print).join('\n')+bodyText;const k=new RegExp(`\\b${n}\\b`).test(rest);if(!k)ch=true;return k})}}} let head=print(hd);
  const outs=[]; const body=files.map(f=>f.units.map(fmt).join('\n\n')+'\n');
  if(staff){fs.writeFileSync(D+'staff/00-common.graphql',head+'\n');files.forEach((f,i)=>fs.writeFileSync(D+`staff/${f.name}.graphql`,body[i]))}
  else fs.writeFileSync(D+name+'.graphql',head+'\n\n'+body.join('\n'));
  if(staff)for(let i=1;i<=body.length;i++){try{validateSchema(buildASTSchema(parse(head+'\n'+body.slice(0,i).join('\n')))).forEach(e=>errs.push(['cumulative',i,e.message]))}catch(e){errs.push(['cumulative',i,e.message.slice(0,600)])}}
  try{const sch=buildASTSchema(parse(head+'\n'+body.join('\n')));const v=validateSchema(sch);v.forEach(e=>errs.push([name,e.message]))
   const refs=head+body.join('\n'); for(const t of Object.keys(sch.getTypeMap())){if(/^__|^(String|Int|Float|Boolean|ID|Query|Mutation|Subscription|Node)$/.test(t))continue; const c=(refs.match(new RegExp(`\\b${t}\\b`,'g'))||[]).length; if(c<2)console.log('unused',name,t)}
   console.log(name,'types',Object.keys(sch.getTypeMap()).length)}
  catch(e){errs.push([name,e.message.slice(0,1500)])}
}
for(const n of ['staff','portal','account','operator'])run(n,fs.readFileSync('src/'+n+'.src','utf8'));
const un={};for(const m in fsm)un[m]=fsm[m].events.filter(e=>!used[m]?.has(e));
fs.writeFileSync('.build/ops.json',JSON.stringify(ops)); fs.writeFileSync('.build/system-events.json',JSON.stringify(un));
console.log('ops',ops.length); console.log(errs.length?errs:'ok'); for(const m in un)console.log(m,'->',un[m].join(' '));

if(errs.length)process.exit(1);
