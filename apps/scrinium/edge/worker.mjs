const base='/rhea/scrinium';
const host='olympus.indiolibanes.dev';
const editorCsp="default-src 'none'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; img-src 'self'; connect-src https://www.googleapis.com https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const landingCsp="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const webFiles=new Set(['index.html','theme.js','scriptorium.css','runtime.js','session.js','blocks.js','editor.js','real-transport.js','google-config.js','editorial.js','scriptorium-editor.js','scriptorium-inspector.js','scriptorium.js','vault.js','olympus.css',...['noble-curves','scure-base','yaml','RHEA','age-encryption','noble-post-quantum','noble-ciphers','noble-hashes','fflate'].map(x=>'licenses/'+x+'.txt')]);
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
export default {async fetch(request,env){
  const url=new URL(request.url);const p=url.pathname;
  if(url.hostname!==host||url.protocol!=='https:'||!(p===base||p.startsWith(base+'/')))return reply(404);
  if(!['GET','HEAD'].includes(request.method))return reply(405,'Method Not Allowed',{Allow:'GET, HEAD'});
  if(!await authorized(request,env))return reply(403,'Acesso protegido.');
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
