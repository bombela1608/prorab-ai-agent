import fs from 'fs';
import { parse, validate, buildASTSchema } from 'graphql';
const D = '../api/graphql/staff/';
const schema = buildASTSchema(parse(fs.readdirSync(D).sort().map((f) => fs.readFileSync(D + f, 'utf8')).join('\n')));
let bad = 0, n = 0;
for (const f of ['../api/README.md', '../ui/README.md'])
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/```graphql\n([\s\S]*?)```/g)) {
    n++;
    for (const e of validate(schema, parse(m[1]))) { bad++; console.log(f, e.message); }
  }
console.log('graphql examples', n, 'errors', bad);
process.exit(bad ? 1 : 0);
