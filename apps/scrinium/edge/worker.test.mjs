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

test('server renewal keeps the refresh token sealed, same-origin and bound to the Access subject',async()=>{
  const e={...env,GOOGLE_CLIENT_ID:'synthetic.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'synthetic-secret'};
  const scope='https://www.googleapis.com/auth/drive.file';
  const original=globalThis.fetch,sent=[];
  let reply={access_token:'synthetic-access',expires_in:3599,scope,refresh_token:'synthetic-refresh'},status=200;
  globalThis.fetch=async(url,init)=>{
    if(String(url).endsWith('/certs'))return Response.json({keys:[jwk]});
    assert.equal(url,'https://oauth2.googleapis.com/token');
    sent.push(Object.fromEntries(new URLSearchParams(init.body)));
    return Response.json(reply,{status});
  };
  try{
    const call=(action,{jwt=valid,body,cookie,origin='https://olympus.indiolibanes.dev',target=e,method='POST'}={})=>worker.fetch(new Request(base+'/web/oauth/'+action,{method,body,headers:{'Cf-Access-Jwt-Assertion':jwt,Origin:origin,'X-Scrinium':'1',...(cookie?{Cookie:cookie}:{})}}),target);
    assert.equal((await call('refresh',{jwt:'forged'})).status,403);
    assert.equal((await call('refresh',{origin:'https://elsewhere.invalid'})).status,403);
    assert.equal((await call('refresh',{target:env})).status,409);
    assert.deepEqual(await(await call('status',{method:'GET',target:env})).json(),{enabled:false,linked:false});
    const exchanged=await call('exchange',{body:JSON.stringify({code:'synthetic-code'})});
    const set=exchanged.headers.get('Set-Cookie');
    assert.match(set,/HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(set+await exchanged.text(),/synthetic-refresh|synthetic-secret/);
    assert.equal(sent[0].redirect_uri,'https://olympus.indiolibanes.dev');
    const cookie=set.split(';')[0];
    reply={access_token:'synthetic-access-2',expires_in:3599,scope};
    assert.equal((await(await call('refresh',{cookie})).json()).access_token,'synthetic-access-2');
    assert.equal(sent[1].refresh_token,'synthetic-refresh');
    assert.equal((await call('refresh',{cookie,jwt:await token({sub:'another-user'})})).status,401);
    reply={...reply,scope:scope+' https://www.googleapis.com/auth/drive'};
    assert.equal((await call('refresh',{cookie})).status,502);
    reply={error:'invalid_grant'};status=400;
    const revoked=await call('refresh',{cookie});
    assert.equal(revoked.status,401);
    assert.match(revoked.headers.get('Set-Cookie'),/Max-Age=0/);
    assert.match((await call('forget')).headers.get('Set-Cookie'),/Max-Age=0/);
  }finally{globalThis.fetch=original;}
});
