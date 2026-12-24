// Read-only inspector. It never owns a sync anchor, calls reserve/publish, or changes a draft.
// The caller supplies a live, already-unlocked scope. The core validates revision metadata,
// ciphertext size/hash, the encrypted manifest and paths before returning files.
const ScriptoriumInspection = (() => {
  const isAttachment = p => selectedPath(p,true) && !selectedPath(p,false) && !obsidianResource(p);
  const tail = id => '…'+id.slice(-8);
  async function inspect(scope, action, selection) {
    const {transport, identity, name, include, root, active} = scope;
    active();
    const profile = await ScriniumSync.syncProfile(await identityToRecipient(identity),include,name);
    active();
    const service = {
      async call(url, options) {
        active();
        const u = new URL(url);
        if (u.origin !== 'https://www.googleapis.com' || (options?.method && options.method !== 'GET'))
          throw Error('Consulta fora do escopo de leitura.');
        return transport.service.call(url,options);
      },
      async media(id,headers,folder) {
        active();
        if(folder!==root)throw Error('Pasta divergente.');
        return transport.service.media(id,headers,folder);
      }
    };
    const drive = {
      async root() { active(); const actual=await transport.drive.root(); if(actual.id!==root)throw Error('Pasta divergente.'); return actual; },
      async confirm(row) { active(); if(row.root!==root||row.profile!==profile)throw Error('Revisão fora do perfil.'); return transport.drive.confirm(row); }
    };
    await drive.root();
    const rows = await ScriniumSync.revisions(service,root,profile,false,true);
    active();
    if(!rows.length)throw Error('Nenhuma revisão deste perfil foi encontrada.');
    // Validate the metadata DAG without following arbitrary references or guessing a head.
    const graph = new Map(rows.map(r=>[r.id,r]));
    const referenced = new Set(rows.flatMap(r=>r.parents));
    if([...referenced].some(id=>!graph.has(id)))throw Error('Histórico incompleto no Drive.');
    const heads = rows.filter(r=>!referenced.has(r.id));
    const indegree=new Map(rows.map(r=>[r.id,r.parents.length])),children=new Map();
    for(const r of rows)for(const parent of r.parents){if(!children.has(parent))children.set(parent,[]);children.get(parent).push(r.id);}
    const queue=rows.filter(r=>!r.parents.length).map(r=>r.id);
    let count=0;
    for(let i=0;i<queue.length;i++){count++;for(const id of children.get(queue[i])??[]){const n=indegree.get(id)-1;indegree.set(id,n);if(!n)queue.push(id);}}
    if(count!==rows.length||!heads.length||heads.length>4)throw Error('Histórico inconsistente no Drive.');
    const describe = r => ({id:r.id,receipt:tail(r.id),size:r.size,date:r.name.slice(11,30),head:heads.some(h=>h.id===r.id)});
    if(action==='history')return rows.map(describe);
    let row;
    if(action==='attachments') {
      if(heads.length!==1)throw Error('Há revisões concorrentes. Sincronize antes de consultar os anexos.');
      row=heads[0];
      if(!include)return {receipt:describe(row),entries:[],included:false};
    } else {
      row=graph.get(selection?.id);
      if(!row || (action==='attachment'&&(!include||!isAttachment(selection.path))) ||
         (action==='note'&&!/\.md$/i.test(selection.path)) || !['attachment','note'].includes(action))
        throw Error('Arquivo ou revisão indisponível neste perfil.');
    }
    const files=await ScriniumSync.download(service,drive,row,identity,p=>obsidianResource(p)||selectedPath(p,include));
    active();
    if(action==='attachments')return {receipt:describe(row),included:true,entries:[...files].filter(([p])=>isAttachment(p)).map(([path,f])=>({path,size:f.bytes.length})).sort((a,b)=>a.path.localeCompare(b.path,'pt-BR'))};
    const file=files.get(selection.path);
    if(!file)throw Error('Arquivo indisponível nesta revisão.');
    if(action==='attachment')return new Blob([file.bytes],{type:'application/octet-stream'});
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes);
  }
  return {inspect};
})();
