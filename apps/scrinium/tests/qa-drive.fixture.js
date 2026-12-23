function testDrive() {
  const base = 'https://www.googleapis.com';
  const root = 'scrinium-fixture', parent = 'syncing-fixture', myDrive = 'drive-fixture';
  const folder = (id,name,parentId) => ({id,name,parents:[parentId],ownedByMe:true,trashed:false,
    mimeType:'application/vnd.google-apps.folder'});
  const folders = [folder(parent,'Syncing',myDrive),folder(root,'Scrinium Web QA',parent)];
  const records = new Map(), sessions = new Map();
  const knobs = {lag:0, hideProps:false, deny403:false, emptyFirstPage:false, loopPage:false};
  let sequence = 0;
  async function fetcher(input, options = {}) {
    const url = new URL(input);
    if (url.origin !== base || options.headers.Authorization !== 'Bearer synthetic-preview') throw new Error('Fora da simulação.');
    const q = url.searchParams.get('q') ?? '';
    if (url.pathname === '/drive/v3/files/generateIds') return Response.json({ids:['revision-' + ++sequence]});
    if (url.pathname === '/drive/v3/files' && q.includes('mimeType =')) {
      return Response.json({files:folders.filter(f => q.includes("name = '" + f.name + "'"))});
    }
    if (url.pathname === '/drive/v3/about') return Response.json({user:{emailAddress:'tester@example.com'}});
    if (url.pathname === '/drive/v3/files') {
      if (knobs.deny403) return Response.json({error:{errors:[{reason:'appNotAuthorizedToFile'}]}},{status:403});
      const byProfile = q.includes('appProperties has');
      if (byProfile && knobs.lag > 0) { knobs.lag--; return Response.json({files:[]}); }
      if (byProfile && knobs.hideProps) return Response.json({files:[]});
      if (!byProfile && knobs.loopPage) return Response.json({files:[],nextPageToken:'again'});
      if (!byProfile && knobs.emptyFirstPage && !url.searchParams.has('pageToken')) {
        return Response.json({files:[],nextPageToken:'page-2'});
      }
      const all = [...records.values()].map(v=>v.file).filter(f=>
        q.includes("'" + f.parents[0] + "' in parents") && (q.includes(f.appProperties.scriniumSync) || q.includes("name contains")));
      return Response.json({files:knobs.hideProps ? all.map(({appProperties,...rest})=>rest) : all});
    }
    if (url.pathname === '/upload/drive/v3/files') {
      if (options.method === 'POST') {
        if(options.body instanceof Blob){
const data=new Uint8Array(await options.body.arrayBuffer());
const boundary=options.headers['Content-Type'].split('boundary=')[1]
const [_,head,content]=new TextDecoder('latin1').decode(data).split('--'+boundary)
const meta=JSON.parse(head.split('\r\n\r\n')[1]);
const start=head.length+2*(boundary.length+2)+content.indexOf('\r\n\r\n')+4;
const bytes=data.slice(start,-boundary.length-8);
const file={...meta,createdTime:new Date().toISOString(),trashed:false,ownedByMe:true,size:String(bytes.length),sha256Checksum:await ScriniumSync.digest(bytes)};
records.set(file.id,{file,bytes});return Response.json(file);
}
const metadata = JSON.parse(options.body);
        sessions.set(metadata.id,metadata);
        return new Response(null,{headers:{Location:base + '/upload/drive/v3/files?upload_id=' + metadata.id}});
      }
      const metadata = sessions.get(url.searchParams.get('upload_id'));
      if (!metadata || !options.body) throw new Error("Envio de teste inválido.");
      const bytes = new Uint8Array(options.body);
      const file = {...metadata,trashed:false,ownedByMe:true,size:String(bytes.length),sha256Checksum:await ScriniumSync.digest(bytes)};
      records.set(file.id,{file,bytes});
      return Response.json(file);
    }
    const id = url.pathname.split('/').at(-1);
    const f = folders.find(item => item.id === id);
    if (f) return Response.json(f);
    const r = records.get(id);
    if (!r) return new Response(null,{status:404});
    return url.searchParams.get('alt') === 'media' ? new Response(r.bytes) : Response.json(r.file);
  }
  return {fetcher,transport:scriniumWebTransport('synthetic-preview',fetcher),records,knobs};
}
