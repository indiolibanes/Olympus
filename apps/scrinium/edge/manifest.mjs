import {readFileSync,readdirSync} from 'node:fs';
import {join,extname,relative} from 'node:path';
import {blake3} from '@noble/hashes/blake3';
const root=process.argv[2];
function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(join(dir,x.name)):[join(dir,x.name)]);}
const manifest=Object.fromEntries(walk(root).map(file=>{const bytes=readFileSync(file);const hash=Buffer.from(blake3(Buffer.from(bytes.toString('base64')+extname(file).slice(1)))).toString('hex').slice(0,32);return ['/'+relative(root,file),{hash,size:bytes.length}];}));
console.log(JSON.stringify(manifest));
