import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{authorized} from './worker.mjs';
const base='https://olympus.indiolibanes.dev/rhea/scrinium';
const issuer='https://synthetic.cloudflareaccess.com';
const env={ACCESS_ISSUER:issuer,ACCESS_AUD:'qa-test-audience'};
const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...(await crypto.subtle.exportKey('jwk',keys.publicKey)),kid:'qa-key'};
const b64=x=>Buffer.from(x).toString('base64url');
async function token(p={},h={}){
  const payload={iss:issuer,aud:[env.ACCESS_AUD],exp:Math.floor(Date.now()/1000)+600,sub:'synthetic-user',type:'app',...p};
  const head={alg:'RS256',kid:'qa-key',...h};
  const body=b64(JSON.stringify(head))+'.'+b64(JSON.stringify(payload));
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(body));
  return body+'.'+b64(signature);
}
const fetcher=async url=>{assert.equal(url,issuer+'/cdn-cgi/access/certs');return Response.json({keys:[jwk]})};
const req=(path='',jwt,options={})=>new Request(base+path,{...options,headers:jwt?{'Cf-Access-Jwt-Assertion':jwt}:{}});
let valid;
test('valid signature and application audience, fail closed on forged/expired/mismatched JWT',async()=>{
  valid=await token();
  assert.equal(await authorized(req('/',valid),env,fetcher),true);
  for(const jwt of [undefined,await token({aud:['other']}),await token({iss:'https://elsewhere.invalid'}),await token({exp:0}),await token({nbf:Date.now()/1000+600}),await token({type:'service'}),await token({},{alg:'none'}),valid.slice(0,valid.lastIndexOf('.')+1)+b64('forged')]){
    assert.equal(await authorized(req('/',jwt),env,fetcher),false);
  }
  assert.equal(await authorized(req('/',valid),{...env,ACCESS_AUD:''},fetcher),false);
});
test('only approved host, paths and read methods; auth required before asset lookup',async()=>{
  let calls=0;
  const e={...env,ASSETS:{async fetch(r){calls++;assert.equal(r.headers.has('Cf-Access-Jwt-Assertion'),false);assert.equal(new URL(r.url).search,'');return new Response('test',{headers:{'Content-Type':'text/html'}})}}};
  for(const [url,status] of [['https://elsewhere.invalid/rhea/scrinium/',404],[base+'-other/',404],[base+'/web/',403]]){
    assert.equal((await worker.fetch(new Request(url),e)).status,status);
  }
  assert.equal((await worker.fetch(req('/web/',valid,{method:'POST'}),e)).status,405);
  assert.equal(calls,0);
  for(const path of ['', '/web'])assert.equal((await worker.fetch(req(path,valid),e)).status,308);
  for(const path of ['/', '/web/', '/web/runtime.js?x=1', '/web/licenses/age-encryption.txt']){
    const res=await worker.fetch(req(path,valid),e);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('Cache-Control'),'private, no-store');
    assert.match(res.headers.get('X-Robots-Tag'),/noindex/);
    assert.match(res.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
    assert.doesNotMatch(res.headers.get('Content-Security-Policy'),/unsafe-inline|blob:/);
    if(path.startsWith('/web/'))assert.match(res.headers.get('Content-Security-Policy'),/https:\/\/www.googleapis.com/);
  }
  for(const path of ['/web/fixture.js','/web/../../secret','/web/horologiarius.html','/private/'])assert.equal((await worker.fetch(req(path,valid),e)).status,404);
  assert.equal(calls,4);
});
