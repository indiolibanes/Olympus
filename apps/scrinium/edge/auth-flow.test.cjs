// Exercises generated Olympus assets with fake timers, DOM, GIS, Drive and password manager.
// No real Google account, browser prompt, personal vault, or network is involved.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {randomBytes,createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {test, after} = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scrinium-qa-auth-'));
after(() => fs.rmSync(tmp, {recursive:true, force:true}));
const assets = path.join(tmp, 'assets');
execFileSync('python3', [path.join(__dirname, 'build.py'), assets, '--synthetic']);
const dir = path.join(assets, 'rhea/scrinium/web');
const scope = 'https://www.googleapis.com/auth/drive.file';
const response = {access_token:'synthetic-preview', scope, expires_in:3600};

function setup({fastNetworkTimers=false}={}) {
  const elements = new Map(), timers = new Map(), flows = [], captures = [];
  const sessionStore = new Map(), localStore = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value:'', textContent:'', dataset:{}, hidden:false, disabled:false,
      replaceChildren(){}, setAttribute(){}, focus(){}, contains(target){return target===this;},
      addEventListener(event, fn){this[event]=fn;}
    });
    return elements.get(id);
  };
  const storage = map => ({
    getItem:k=>map.get(k)??null, setItem:(k,v)=>map.set(k,v), removeItem:k=>map.delete(k)
  });
  let n=0;
  const page = vm.createContext({
    URL, URLSearchParams, TextEncoder, TextDecoder, ReadableStream, TransformStream, WritableStream,
    Blob, Response, Request, Headers, AbortSignal, CompressionStream, DecompressionStream,
    crypto, Uint8Array, ArrayBuffer, atob, btoa, console, Option:class{constructor(text,value){this.value=value;}},
    document:{getElementById:element,querySelector:element,addEventListener(type,fn,capture){
      if(type==='click' && capture) captures.push(fn);
    }},
    ScriniumScriptorium:{attach(host){page.host=host;}},
    sessionStorage:storage(sessionStore), localStorage:storage(localStore),
    setTimeout:(fn,ms)=>{if(fastNetworkTimers && [400,500,800].includes(ms))return setTimeout(fn,0);timers.set(++n,{fn,ms});return n;},
    clearTimeout:id=>typeof id==='number'?timers.delete(id):clearTimeout(id),
    confirm:()=>true, fetch:()=>{throw Error('Only the mock Drive is permitted');},
    google:{accounts:{oauth2:{
      initTokenClient(flow){flows.push(flow);return {requestAccessToken(o){flow.prompt=o.prompt;}};},
      hasGrantedAllScopes(r,s){return r.scope===s;}
    }}},
    addEventListener(event,fn){page[event]=fn;}
  });
  page.window=page;
  const run=code=>vm.runInContext(code,page);
  for (const name of ['runtime.js','session.js','real-transport.js','editorial.js','google-config.js','vault.js']) {
    run(fs.readFileSync(path.join(dir,name),'utf8'));
  }
  // Only the synthetic folder's displayed name matches the generated build; no real account or vault.
  const fixtureCode=fs.readFileSync(path.join(__dirname,'../tests/qa-drive.fixture.js'),'utf8')
    .replace("folder(root,'Scrinium Web QA',parent)", "folder(root,'Scrinium',parent)")
    .replace("scriniumWebTransport('synthetic-preview',fetcher)",
      "(()=>{const {drive,service}=scriniumDrive('synthetic-preview',fetcher,{create:false}); return {drive,service,publish:(r,s)=>publishHorologiarius(drive,service,r,s)}})()");
  run(fixtureCode);
  const fixture=run('testDrive()');
  page.fetch=fixture.fetcher;
  page.fixture=fixture;
  const tick=ms=>{for(const [id,t] of [...timers]) if(t.ms===ms){timers.delete(id);t.fn();}};
  const tickAsync=async ms=>{for(const [id,t] of [...timers])if(t.ms===ms){timers.delete(id);await t.fn();}};
  function userClick(id, action=()=>element(id).click?.()) {
    const target=element(id);
    if (target.disabled) return;
    for (const capture of captures) capture({target});
    if (!target.disabled) return action();
  }
  return {page,fixture,element,flows,tick,tickAsync,run,sessionStore,localStore,userClick,timerDelays:()=>[...timers.values()].map(t=>t.ms)};
}

async function seedAndConnect(ui, expires=3600) {
  await ui.page.load();
  ui.element('google').click();
  await ui.flows[0].callback({...response,expires_in:expires});
  ui.element('vault-name').value='Scrinium Web QA';
  const key=await ui.run(`(async()=>{
    const keys=await createKey();
    const transport=fixture.transport,local=new Map(),bytes=new TextEncoder().encode('# QA\\n\\nSynthetic only.');
    local.set('QA.md',{bytes,digest:await ScriniumSync.digest(bytes)});
    await ScriniumSync.sync({...transport,local,identity:keys.identity,recipient:keys.recipient,
      vaultName:'Scrinium Web QA',includeAttachments:false,allowed:allowedVaultPath,active(){},readLocal:()=>local,
      openArchive:(e,m)=>revisionStream(e,m,keys.recipient),apply(){},persist(){}});
    return keys.identity;
  })()`);
  ui.page.scriniumRetryDelays=[0];
  return key;
}

test('A linked browser restores and renews the session without any Google popup', async()=>{
  const ui=setup(); const calls=[];
  const drive=ui.fixture.fetcher;
  ui.page.fetch=async(url,options)=>{
    if(!String(url).startsWith('oauth/'))return drive(url,options);
    calls.push(String(url));
    return Response.json(url==='oauth/status'?{enabled:true,linked:true}:response);
  };
  await ui.page.load();
  assert.deepEqual(calls,['oauth/status','oauth/refresh']);
  assert.equal(ui.element('conn').dataset.state,'active');
  assert.equal(ui.flows.length,0);
  const early=ui.timerDelays().find(ms=>ms>3_200_000 && ms<=3_300_000);
  assert.ok(early,'Renewal is scheduled five minutes before expiry');
  await ui.tickAsync(early);
  assert.equal(calls.filter(c=>c==='oauth/refresh').length,2);
  assert.equal(ui.flows.length,0);
});

test('Initial popup_closed can recover from a late callback; drive.file stays exclusive', async()=>{
  const ui=setup();
  await ui.page.load();
  ui.element('google').click();
  const flow=ui.flows[0];
  assert.equal(flow.scope,scope);
  assert.equal(flow.include_granted_scopes,false);
  assert.equal(flow.prompt,'');
  flow.error_callback({type:'popup_closed'});
  ui.tick(1500);
  assert.match(ui.element('google-status').textContent,/janela fechou/);
  assert.equal(ui.element('google').disabled,false);
  await flow.callback(response);
  assert.equal(ui.element('conn').dataset.state,'active');
  ui.element('account').click();
  ui.flows[1].error_callback({type:'popup_closed'});
  ui.tick(1500);
  assert.match(ui.element('google-status').textContent,/conexão anterior foi mantida/);
  await ui.flows[1].callback(response);
  assert.match(ui.element('google-status').textContent,/janela fechou/);
  assert.equal(ui.element('conn').dataset.state,'active');
});

test('Retry invalidates an old popup callback; blocked popup is distinguished', async()=>{
  const ui=setup();
  await ui.page.load();
  ui.element('google').click();
  ui.flows[0].error_callback({type:'popup_closed'});
  ui.tick(1500);
  ui.element('google').click();
  await ui.flows[0].callback(response);
  assert.notEqual(ui.element('conn').dataset.state,'active');
  await ui.flows[1].callback(response);
  assert.equal(ui.element('conn').dataset.state,'active');
  const blocked=setup();
  await blocked.page.load();
  blocked.element('google').click();
  blocked.flows[0].error_callback({type:'popup_failed_to_open'});
  assert.match(blocked.element('google-status').textContent,/bloqueou/);
});

test('A first unlock offers only the synthetic QA key; an asynchronous rejection is harmless', async()=>{
  const ui=setup(), key=await seedAndConnect(ui);
  let offers=0, vaultMatches=false, keyMatches=false;
  ui.page.PasswordCredential=class{constructor(o){Object.assign(this,o);}};
  ui.page.navigator={credentials:{store(c){
    ++offers;
    vaultMatches=c.id==='Scrinium Web QA';
    keyMatches=c.password===key;
    return Promise.reject(Error('Mock password manager declined'));
  }}};
  ui.element('key').value=key;
  await ui.element('sync').click();
  assert.equal(ui.element('workspace-content').hidden,false);
  assert.equal(ui.element('key').value,'');
  assert.equal(offers,1);
  assert.ok(vaultMatches && keyMatches,'The offered credential must match the synthetic QA vault and key');
  assert.ok(![...ui.localStore.values(),...ui.sessionStore.values()].some(v=>v.includes(key)));
  await ui.element('sync').click();
  assert.equal(offers,1);
});

test('A synchronous password-manager exception cannot prevent unlocking a verified QA revision', async()=>{
  const ui=setup(), key=await seedAndConnect(ui);
  let attempted=0;
  ui.page.PasswordCredential=class{constructor(){++attempted;throw Error('Mock synchronous exception');}};
  ui.page.navigator={credentials:{store(){throw Error('Store must not run');}}};
  ui.element('key').value=key;
  await ui.element('sync').click();
  assert.equal(attempted,1);
  assert.equal(ui.element('workspace-content').hidden,false);
  assert.match(ui.element('google-status').textContent,/Sincronização concluída/);
});

test('Near expiry, clicking an editor control or Sync now cannot be hijacked by an OAuth popup', async()=>{
  const ui=setup(), key=await seedAndConnect(ui,240);
  ui.element('key').value=key;
  await ui.element('sync').click();
  assert.equal(ui.page.host.status().unlocked,true);
  ui.page.host.setText('Changed synthetic note');
  ui.userClick('editor-toolbar',()=>{});
  assert.equal(ui.flows.length,1,'A normal click must not create an unsolicited OAuth flow');
  await ui.userClick('sync');
  assert.equal(ui.fixture.records.size,2,'The valid access token must publish the explicit save');
  assert.equal(ui.page.host.status().draft,false);
});

test('Expired access retains the draft and explicit renewal sends it without a second click', async()=>{
  const ui=setup(), key=await seedAndConnect(ui);
  ui.element('key').value=key;
  await ui.element('sync').click();
  ui.page.host.setText('Unsynced synthetic note');
  ui.page.fetch=async()=>Response.json({}, {status:401});
  await ui.element('sync').click();
  assert.equal(ui.page.host.status().draft,true);
  assert.equal(ui.page.host.status().usable,false);
  assert.equal(ui.fixture.records.size,1);
  ui.page.fetch=ui.fixture.fetcher;
  ui.userClick('sync-renew',()=>ui.page.host.renew());
  assert.equal(ui.flows.length,2);
  await ui.flows[1].callback(response);
  assert.equal(ui.fixture.records.size,2,'Renewal should send the retained revision immediately');
  assert.equal(ui.page.host.status().draft,false);
  assert.equal(ui.page.host.text(),'Unsynced synthetic note');
});

test('Closing the renewal popup leaves the draft; a late valid callback sends it exactly once', async()=>{
  const ui=setup(), key=await seedAndConnect(ui);
  ui.element('key').value=key;
  await ui.element('sync').click();
  ui.page.host.setText('Pending synthetic note');
  ui.page.fetch=async()=>Response.json({}, {status:401});
  await ui.element('sync').click();
  ui.page.fetch=ui.fixture.fetcher;
  ui.userClick('sync-renew',()=>ui.page.host.renew());
  const flow=ui.flows[1];
  flow.error_callback({type:'popup_closed'});
  ui.tick(1500);
  assert.equal(ui.page.host.status().draft,true);
  assert.equal(ui.fixture.records.size,1);
  assert.match(ui.element('google-status').textContent,/janela fechou/);
  await flow.callback(response);
  await flow.callback(response);
  assert.equal(ui.fixture.records.size,2);
  assert.equal(ui.page.host.status().draft,false);
});

// Model a browser hiding HTTP 308 when Fetch uses redirect:manual. The synthetic server supports
// Google's upload-specific override, returning 200 + X-HTTP-Status-Code-Override + Range.
function installResumableDrive(ui, {ignoreOverride=false,hideOverride=false}={}) {
  const ordinary=ui.fixture.fetcher, sessions=new Map(), parts=[];
  const incomplete=(headers,offset)=>{
    if(!ignoreOverride && headers.get('X-GUploader-No-308')==='yes')
      return new Response(null,{status:200,headers:{...(hideOverride?{}:{'X-HTTP-Status-Code-Override':'308'}),...(offset?{Range:`bytes=0-${offset-1}`}:{})}});
    return {ok:false,status:0,type:'opaqueredirect',headers:new Headers()};
  };
  ui.page.fetch=async(url,options={})=>{
    const u=new URL(url),h=new Headers(options.headers);
    if(u.pathname!=='/upload/drive/v3/files')return ordinary(url,options);
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.equal(h.get('authorization'),'Bearer synthetic-preview');
    assert.equal(options.redirect,'manual','Redirects must stay blocked even on resumable uploads');
    if(u.searchParams.get('uploadType')==='resumable' && options.method==='POST'){
      const meta=JSON.parse(options.body);sessions.set(meta.id,{meta,bytes:[],offset:0});
      return new Response(null,{headers:{Location:`https://www.googleapis.com/upload/drive/v3/files?upload_id=${meta.id}`}});
    }
    const session=sessions.get(u.searchParams.get('upload_id'));
    if(!session)return ordinary(url,options);
    assert.equal(options.method,'PUT');
    const range=h.get('Content-Range');
    if(range.startsWith('bytes */'))return incomplete(h,session.offset);
    const match=/^bytes (\d+)-(\d+)\/(\*|\d+)$/.exec(range);
    assert.ok(match);assert.equal(+match[1],session.offset);
    const bytes=Buffer.from(options.body);assert.equal(bytes.length,+match[2]-+match[1]+1);
    parts.push(h.get('X-GUploader-No-308'));
    session.bytes.push(bytes);session.offset+=bytes.length;
    if(match[3]==='*')return incomplete(h,session.offset);
    assert.equal(session.offset,+match[3]);
    const encrypted=Buffer.concat(session.bytes);
    const file={...session.meta,createdTime:new Date().toISOString(),trashed:false,ownedByMe:true,
      size:String(encrypted.length),sha256Checksum:createHash('sha256').update(encrypted).digest('hex')};
    ui.fixture.records.set(file.id,{file,bytes:encrypted});
    return Response.json(file);
  };
  return parts;
}

test('Browser-safe resumable upload over 5 MiB confirms the encrypted revision without following redirects', async()=>{
  const ui=setup({fastNetworkTimers:true}), key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.element('sync').click();
  const parts=installResumableDrive(ui);
  ui.page.host.setText(randomBytes(6*1024*1024).toString('base64'));
  await ui.element('sync').click();
  assert.ok(parts.length>1,'The test must cross the multipart threshold and use multiple resumable chunks');
  assert.ok(parts.every(p=>p==='yes'));
  assert.equal(ui.fixture.records.size,2);
  assert.equal(ui.page.host.status().draft,false);
  assert.match(ui.element('google-status').textContent,/Sincronização concluída/);
});

test('Visible Range alone can confirm partial progress when CORS hides the override header', async()=>{
  const ui=setup({fastNetworkTimers:true}),key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.element('sync').click();
  installResumableDrive(ui,{hideOverride:true});
  ui.page.host.setText(randomBytes(6*1024*1024).toString('base64'));
  await ui.element('sync').click();
  assert.equal(ui.fixture.records.size,2);
  assert.equal(ui.page.host.status().draft,false);
});

test('If Drive ignores the override and the browser hides progress, never invent a receipt or automatically retry forever', async()=>{
  const ui=setup({fastNetworkTimers:true}),key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.element('sync').click();
  installResumableDrive(ui,{ignoreOverride:true});
  ui.page.host.setText(randomBytes(6*1024*1024).toString('base64'));
  await ui.element('sync').click();
  assert.equal(ui.fixture.records.size,1);
  assert.equal(ui.page.host.status().draft,true);
  assert.equal(ui.page.host.status().retrying,false);
  assert.match(ui.page.host.status().error,/navegador não disponibilizou a confirmação/);
});

test('A rejected multipart upload exposes its original safe HTTP reason and retains the draft', async()=>{
  const ui=setup(),key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.element('sync').click();
  const ordinary=ui.fixture.fetcher;
  ui.page.fetch=(url,opts)=>new URL(url).pathname==='/upload/drive/v3/files'
    ? Promise.resolve(Response.json({error:{errors:[{reason:'badRequest'}],message:'Not for the UI'}},{status:400}))
    : ordinary(url,opts);
  ui.page.host.setText('Unsent synthetic note');
  await ui.element('sync').click();
  assert.equal(ui.page.host.status().draft,true);
  assert.equal(ui.fixture.records.size,1);
  assert.match(ui.page.host.status().error,/HTTP 400.*badRequest/);
  assert.doesNotMatch(ui.page.host.status().error,/Not for the UI/);
  assert.equal(ui.page.host.status().retrying,false);
});

test('A temporary Drive failure reports retry and the next successful attempt sends the same draft', async()=>{
  const ui=setup(),key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.element('sync').click();
  const ordinary=ui.fixture.fetcher;
  ui.page.fetch=(url,opts)=>new URL(url).pathname==='/upload/drive/v3/files'
    ? Promise.resolve(Response.json({error:{errors:[{reason:'backendError'}]}},{status:503}))
    : ordinary(url,opts);
  ui.page.host.setText('Retry synthetic draft');
  await ui.element('sync').click();
  assert.equal(ui.page.host.status().draft,true);
  assert.equal(ui.page.host.status().retrying,true);
  assert.match(ui.page.host.status().error,/HTTP 503.*backendError/);
  ui.page.fetch=ordinary;
  await ui.element('sync').click();
  assert.equal(ui.fixture.records.size,2);
  assert.equal(ui.page.host.status().draft,false);
  assert.equal(ui.page.host.status().retrying,false);
});

test('The decimal publish ceiling allows exactly 100 MB including the manifest and rejects one extra byte',()=>{
  const ui=setup();
  assert.doesNotThrow(()=>ui.run("checkNewRevisionSize(new Map([['Synthetic.md',{bytes:{length:99_999_999}}]]),new Uint8Array(1))"));
  assert.throws(()=>ui.run("checkNewRevisionSize(new Map([['Synthetic.md',{bytes:{length:99_999_999}}]]),new Uint8Array(2))"),/100 MB/);
  assert.equal(ui.run("maxNewRevisionBytes"),100_000_000);
});

test('idle polling validates full ancestry, skips media for an unchanged head and detects a missing parent',async()=>{
  const ui=setup();
  const key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.page.host.syncNow();
  const first=[...ui.fixture.records.keys()][0];
  ui.page.host.setText('second synthetic revision');
  await ui.page.host.syncNow();
  assert.equal(ui.fixture.records.size,2);
  let media=0;
  const fetcher=ui.page.fetch;
  ui.page.fetch=(url,options)=>{if(new URL(url).searchParams.get('alt')==='media')media++;return fetcher(url,options);};
  await ui.tickAsync(60000);
  assert.equal(media,0);
  assert.equal(ui.fixture.records.size,2);
  ui.fixture.records.delete(first); // deliberate synthetic history fault; no Drive DELETE request
  await ui.tickAsync(60000);
  assert.match(ui.page.host.status().error,/anterior.*ausente|histórico.*incompleto/i);
  assert.equal(media,0);
  assert.equal(ui.fixture.records.size,1);
});

test('idle polling cannot silently accept a changed confirmed receipt',async()=>{
  const ui=setup();
  const key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.page.host.syncNow();
  const row=[...ui.fixture.records.values()][0];
  row.file.sha256Checksum='f'.repeat(64);
  await ui.tickAsync(60000);
  assert.match(ui.page.host.status().error,/revisão confirmada mudou/i);
  assert.equal(ui.fixture.records.size,1);
});

test('idle graph rejects disconnected cycles, duplicate ids, missing parents and changed receipts',()=>{
  const ui=setup();
  const row=(id,parents=[])=>({id,parents,root:'synthetic',size:10,sha256:'a'.repeat(64)});
  const anchor=row('head',['base']);
  const check=rows=>{ui.page.testRows=rows;ui.page.testAnchor=anchor;return ui.run("validIdleHistory(testRows,'head',testAnchor)");};
  assert.equal(check([row('base'),anchor]),true);
  assert.equal(check([anchor]),false);
  assert.equal(check([row('base'),anchor,row('cycle1',['cycle2']),row('cycle2',['cycle1'])]),false);
  assert.equal(check([row('base'),anchor,anchor]),false);
  assert.equal(check([row('base'),{...anchor,sha256:'b'.repeat(64)}]),false);
});

test('upload spacing is retained across reload as scoped, non-secret timing metadata',async()=>{
  const ui=setup();
  const key=await seedAndConnect(ui);
  ui.element('key').value=key;await ui.page.host.syncNow();
  ui.page.host.setText('confirmed synthetic edit');await ui.page.host.syncNow();
  const entries=[...ui.localStore.entries()].filter(([key])=>key.startsWith('scrinium.upload-time.v1:'));
  assert.equal(entries.length,1);
  assert.ok(Number(entries[0][1])>0);
  assert.equal(entries[0][0].includes(key),false);
  assert.doesNotMatch(entries[0][1],/synthetic-preview/);
  const next=setup();
  next.page.fetch=ui.page.fetch;
  for(const [name,value] of ui.localStore)next.localStore.set(name,value);
  await next.page.load();
  next.element('google').click();
  await next.flows[0].callback(response);
  next.element('vault-name').value='Scrinium Web QA';
  next.element('key').value=key;
  await next.page.host.syncNow();
  next.page.host.setText('edit after reload');
  assert.ok(next.timerDelays().some(ms=>ms>=170000 && ms<=180000));
  assert.equal(ui.fixture.records.size,2);
});

test('A deletion made on one device is applied on the other instead of coming back', async()=>{
  const ui=setup();
  const key=await seedAndConnect(ui);
  const outcome=await ui.run(`(async()=>{
    const recipient=await identityToRecipient(${JSON.stringify(key)}), transport=fixture.transport;
    const file=async text=>{const bytes=new TextEncoder().encode(text);return {bytes,digest:await ScriniumSync.digest(bytes)};};
    const device=(files,removed)=>{let state;return ()=>ScriniumSync.sync({...transport,local:files,state,identity:${JSON.stringify(key)},recipient,
      vaultName:'Scrinium Web QA',includeAttachments:false,allowed:allowedVaultPath,active(){},readLocal:()=>files,
      openArchive:(e,m)=>revisionStream(e,m,recipient),async apply(p,b){files.set(p,await file(new TextDecoder().decode(b)));},
      async remove(p){removed.push(p);files.delete(p);},persist(a){state=a;}});};
    const first=new Map(), second=new Map(), gone=[], none=[];
    const one=device(first,gone), two=device(second,none);
    await one(); await two();
    second.set('Other.md',await file('kept'));
    await two(); await one();
    second.delete('QA.md'); await two(); const result=await one();
    return JSON.stringify({first:[...first.keys()],second:[...second.keys()],gone,conflicts:result.conflicts});
  })()`);
  assert.deepEqual(JSON.parse(outcome),{first:['Other.md'],second:['Other.md'],gone:['QA.md'],conflicts:[]});
});
