import {JSDOM} from 'jsdom'; import fs from 'fs'; import path from 'path';
const w=new JSDOM('').window; globalThis.window=w; globalThis.document=w.document;
const m=(await import('mermaid')).default; const D='../';
const slug=h=>h.toLowerCase().replace(/[^\w\- ]/g,'').replace(/ /g,'-'); const T={},A={};const ex=p=>fs.existsSync(D+p);
for(const f of fs.readdirSync(D,{recursive:true}).filter(f=>f.endsWith('.md')&&!f.startsWith('tools/'))){T[f]=fs.readFileSync(D+f,'utf8');A[f]=new Set([...T[f].matchAll(/^#+ (.+)$/gm)].map(x=>slug(x[1])))}
for(const f in T){let n=0,bad=0;for(const x of T[f].matchAll(/```mermaid\n([\s\S]*?)```/g)){n++;try{await m.parse(x[1])}catch(e){bad++;process.exitCode=1;console.log(f,e.message)}}
for(const x of T[f].matchAll(/\]\(([^)]*)\)/g)){if(/^https?:\/\//.test(x[1]))continue;const [p,h]=x[1].split('#');const t=p?path.posix.normalize(path.posix.join(path.posix.dirname(f),p)):f;if((!T[t]&&!ex(t))||(h&&!A[t].has(h)))process.exitCode=1,console.log('BAD LINK',f,x[1])}
let cols=0;for(const l of T[f].split('\n')){if(l.startsWith('|')){const c=l.split('|').length;if(cols&&c!==cols)(process.exitCode=1,console.log('BAD ROW',f,l));cols=c}else cols=0}
console.log(f,'diagrams',n,'bad',bad,'lines',T[f].split('\n').length)}
