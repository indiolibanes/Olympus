const base='/rhea/scrinium';
const host='olympus.indiolibanes.dev';
const editorCsp="default-src 'none'; font-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; img-src 'self'; connect-src 'self' https://www.googleapis.com https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const landingCsp="default-src 'none'; font-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const webFiles=new Set(['index.html','theme.js','scriptorium.css','runtime.js','session.js','blocks.js','editor.js','real-transport.js','google-config.js','editorial.js','scriptorium-editor.js','scriptorium-inspector.js','scriptorium.js','vault.js','olympus.css',...['atkinson-bold.woff','atkinson-regular.woff','eb-garamond-latin-400-italic.woff2','eb-garamond-latin-400-normal.woff2','eb-garamond-latin-ext-400-italic.woff2','eb-garamond-latin-ext-400-normal.woff2','ibm-plex-mono-latin-400-normal.woff2','ibm-plex-mono-latin-ext-400-normal.woff2'].map(x=>'fonts/'+x),...['noble-curves','scure-base','yaml','RHEA','age-encryption','noble-post-quantum','noble-ciphers','noble-hashes','fflate','atkinson-OFL','eb-garamond-OFL','ibm-plex-mono-OFL'].map(x=>'licenses/'+x+'.txt')]);
function headers(editor=false){
  return new Headers({'Content-Security-Policy':editor?editorCsp:landingCsp,'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive, nosnippet','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Cross-Origin-Opener-Policy':'same-origin-allow-popups','Permissions-Policy':'camera=(), microphone=(), geolocation=()'});
}
function reply(status,body='',extra={}){
  const h=headers();for(const [k,v] of Object.entries(extra))h.set(k,v);
  return new Response(body,{status,headers:h});
}
const decoder=new TextDecoder();
function bytes(part){
  if(!/^[A-Za-z0-9_-]+$/.test(part))throw Error('Invalid encoding');
  return Uint8Array.from(atob(part.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
let cache;
export async function authorized(request,env,fetcher=(input,init)=>globalThis.fetch(input,init),now=Date.now()/1000){
  try{
    const token=request.headers.get('Cf-Access-Jwt-Assertion');
    const issuer=env.ACCESS_ISSUER,aud=env.ACCESS_AUD;
    if(!token||token.length>16384||!aud||issuer!=='https://synthetic.cloudflareaccess.com')return false;
    const p=token.split('.');if(p.length!==3)return false;
    const h=JSON.parse(decoder.decode(bytes(p[0]))),c=JSON.parse(decoder.decode(bytes(p[1])));
    if(h.alg!=='RS256'||typeof h.kid!=='string'||c.iss!==issuer||!Array.isArray(c.aud)||!c.aud.includes(aud)||!Number.isFinite(c.exp)||c.exp<=now||typeof c.sub!=='string'||!c.sub||c.type!=='app'||(c.nbf!==undefined&&(!Number.isFinite(c.nbf)||c.nbf>now)))return false;
    if(!cache||cache.issuer!==issuer||cache.until<now||!cache.keys.some(k=>k.kid===h.kid)){
      const response=await fetcher(issuer+'/cdn-cgi/access/certs',{redirect:'manual'});
      if(!response.ok)return false;
      const certs=await response.json();if(!Array.isArray(certs.keys))return false;
      cache={issuer,until:now+300,keys:certs.keys};
    }
    const jwk=cache.keys.find(k=>k.kid===h.kid&&k.kty==='RSA');
    if(!jwk)return false;
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,bytes(p[2]),new TextEncoder().encode(p[0]+'.'+p[1]));
  }catch{return false;}
}
// Persistent Drive access: the refresh token never reaches page scripts. It lives only in an
// HttpOnly cookie, encrypted under a key derived from the OAuth client secret and bound to the
// Access subject. Without both Google settings the editor keeps its browser-only token flow.
const driveScope='https://www.googleapis.com/auth/drive.file';
const tokenEndpoint='https://oauth2.googleapis.com/token';
const oauthBase=base+'/web/oauth/';
const cookieName='__Secure-scrinium_rt';
const cookieAge=60*60*24*180;
const cookie=(value,age)=>cookieName+'='+value+'; Path='+base+'/web/oauth; Max-Age='+age+'; HttpOnly; Secure; SameSite=Strict';
const b64url=data=>btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const readCookie=request=>(request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
async function sealKey(secret){
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new TextEncoder().encode('scrinium-refresh-v1'),info:new Uint8Array()},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(value,secret,subject){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(subject)},await sealKey(secret),new TextEncoder().encode(value));
  return b64url(iv)+'.'+b64url(new Uint8Array(data));
}
async function unseal(value,secret,subject){
  try{
    const [iv,data]=value.split('.');
    return decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv),additionalData:new TextEncoder().encode(subject)},await sealKey(secret),bytes(data)));
  }catch{return undefined;}
}
function json(status,body,setCookie){
  const h=headers();h.set('Content-Type','application/json');
  if(setCookie)h.set('Set-Cookie',setCookie);
  return new Response(JSON.stringify(body),{status,headers:h});
}
async function oauth(request,env,action){
  const enabled=!!(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET);
  if(action==='status'){
    if(request.method!=='GET')return reply(405,'Method Not Allowed',{Allow:'GET'});
    return json(200,{enabled,linked:enabled&&!!readCookie(request)});
  }
  if(!['exchange','refresh','forget'].includes(action))return reply(404);
  if(request.method!=='POST')return reply(405,'Method Not Allowed',{Allow:'POST'});
  // Same-origin script only: a custom header forces a preflight that other origins cannot pass.
  if(request.headers.get('Origin')!=='https://'+host||request.headers.get('X-Scrinium')!=='1')return json(403,{error:'origin'});
  if(action==='forget')return json(200,{},cookie('',0));
  if(!enabled)return json(409,{error:'disabled'});
  // The assertion was verified before this point.
  const subject=JSON.parse(decoder.decode(bytes(request.headers.get('Cf-Access-Jwt-Assertion').split('.')[1]))).sub;
  const form={client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET};
  if(action==='exchange'){
    const body=await request.json().catch(()=>null);
    if(typeof body?.code!=='string'||!body.code||body.code.length>2048)return json(400,{error:'code'});
    Object.assign(form,{grant_type:'authorization_code',code:body.code,redirect_uri:'https://'+host});
  }else{
    const sealed=readCookie(request);
    const refresh=sealed&&await unseal(sealed,env.GOOGLE_CLIENT_SECRET,subject);
    if(!refresh)return json(401,{error:'unlinked'},cookie('',0));
    Object.assign(form,{grant_type:'refresh_token',refresh_token:refresh});
  }
  let response,data;
  try{
    response=await globalThis.fetch(tokenEndpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(form).toString(),redirect:'manual'});
    data=await response.json();
  }catch{return json(502,{error:'google'});}
  if(!response.ok){
    // Only Google's short error code is passed on; a revoked or expired grant unlinks this browser.
    const code=/^[a-z_]{1,40}$/.test(data?.error)?data.error:'google';
    if(code==='invalid_grant'&&action==='refresh')return json(401,{error:code},cookie('',0));
    return json(502,{error:code});
  }
  if(typeof data.access_token!=='string'||data.scope!==driveScope)return json(502,{error:'scope'});
  let set;
  if(action==='exchange')set=typeof data.refresh_token==='string'
    ?cookie(await seal(data.refresh_token,env.GOOGLE_CLIENT_SECRET,subject),cookieAge):cookie('',0);
  else set=cookie(readCookie(request),cookieAge);
  return json(200,{access_token:data.access_token,expires_in:data.expires_in,scope:data.scope,linked:action==='refresh'||typeof data.refresh_token==='string'},set);
}
export default {async fetch(request,env){
  const url=new URL(request.url);const p=url.pathname;
  if(url.hostname!==host||url.protocol!=='https:'||!(p===base||p.startsWith(base+'/')))return reply(404);
  const api=p.startsWith(oauthBase);
  if(!api&&!['GET','HEAD'].includes(request.method))return reply(405,'Method Not Allowed',{Allow:'GET, HEAD'});
  if(!await authorized(request,env))return reply(403,'Acesso protegido.');
  if(api)return oauth(request,env,p.slice(oauthBase.length));
  if(p===base||p===base+'/web')return reply(308,'',{Location:p+'/'});
  const path=p===base+'/'?base+'/index.html':p===base+'/web/'?base+'/web/index.html':p;
  const editor=path.startsWith(base+'/web/');
  if(editor?!webFiles.has(path.slice((base+'/web/').length)):!['/index.html','/landing.css','/scrinium.svg'].includes(path.slice(base.length)))return reply(404);
  // Only immutable build assets are served. Never forward cookies, JWTs, or data to the binding.
  const actual=await env.ASSETS.fetch(new Request(new URL(path,request.url),{method:request.method}));
  const h=headers(editor);
  const mime=actual.headers.get('Content-Type');if(mime)h.set('Content-Type',mime);
  return new Response(request.method==='HEAD'?null:actual.body,{status:actual.status,headers:h});
}};
