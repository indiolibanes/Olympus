// Olympus publish policy: retain the legacy reader and immutable history.
const maxNewRevisionBytes = 100_000_000;
function checkNewRevisionSize(files, manifest) {
  let size = manifest?.byteLength ?? 0;
  for (const {bytes} of files.values()) size += bytes.length;
  if (!Number.isSafeInteger(size) || size > maxNewRevisionBytes) {
    const error = new Error('A nova revisão excede o limite de 100 MB, incluindo o manifesto. Nenhuma revisão foi enviada.');
    error.code = 'SCRINIUM_REVISION_LIMIT';
    throw error;
  }
}
const originalRevisionStream = revisionStream;
revisionStream = function(files, manifest, recipient) {
  checkNewRevisionSize(files, manifest);
  return originalRevisionStream(files, manifest, recipient);
};

// An unchanged head is only a no-op if the complete listed graph is valid.
function validIdleHistory(records, id, confirmed) {
  if (!confirmed || !id) return false;
  const graph = new Map(records.map(row => [row.id, row]));
  if (graph.size !== records.length) return false;
  const head = graph.get(id);
  if (!head || head.root !== confirmed.root || head.size !== confirmed.size || head.sha256 !== confirmed.sha256) return false;
  const degrees = new Map(), children = new Map();
  for (const row of records) {
    degrees.set(row.id, row.parents.length);
    for (const parent of row.parents) {
      if (!graph.has(parent)) return false;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(row.id);
    }
  }
  const heads = records.filter(row => !children.has(row.id));
  if (heads.length !== 1 || heads[0].id !== id) return false;
  const ready = records.filter(row => !degrees.get(row.id)).map(row => row.id);
  let visited = 0;
  while (ready.length) {
    const next = ready.pop();
    visited++;
    for (const child of children.get(next) ?? []) {
      const degree = degrees.get(child) - 1;
      degrees.set(child, degree);
      if (!degree) ready.push(child);
    }
  }
  return visited === records.length;
}
function sameRevisionReceipt(left, right) {
  return left.id === right.id && left.root === right.root && left.size === right.size && left.sha256 === right.sha256;
}

(() => {
  const scope = 'https://www.googleapis.com/auth/drive.file';
  const params=new URLSearchParams(window.location?.hash?.slice(1)??'');
  const requestedName=params.get('vault')?.normalize('NFC');
  let handoff=requestedName && /^[a-f0-9]{64}$/.test(params.get('profile')??'') &&
    /^[A-Za-z0-9_-]{5,200}$/.test(params.get('root')??'') && /^[A-Za-z0-9_-]{5,200}$/.test(params.get('revision')??'') &&
    ['0','1'].includes(params.get('attachments'))
    ? {name:requestedName,profile:params.get('profile'),root:params.get('root'),revision:params.get('revision'),include:params.get('attachments')==='1'} : null;
  let openedName;
  const folderName = 'Scrinium';
  let attachments=true;
  const el = id => document.getElementById(id);
  const auth = el('google'), key = el('key'), syncNow = el('sync'), disconnect = el('forget');
  const notes = el('notes'), edit = el('markdown'), status = el('google-status');
  const account = el('account'), lock = el('disconnect'), inventory = el('inventory');
  const matchButton = el('match'), conn = el('conn'), connLabel = el('conn-label'), connDetail = el('conn-detail');
  const audit = el('drive-audit'), diagnostics = el('diagnostics');
  // The token stays in this tab only. The link (folder + account hint) holds no secret and
  // survives a closed tab, so Google can renew the grant it already gave without a new consent.
  const connectionKey = 'scrinium.horologiarius.drive.session.v1';
  const linkKey = 'scrinium.horologiarius.drive.link.v1';
  // The key is remembered on this device, encrypted with a non-extractable browser key.
  // Locking or disconnecting removes it.
  const keyStore = work => new Promise((resolve, reject) => {
    const open = indexedDB.open('scrinium-device-key', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('key');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('key', 'readwrite');
      const request = work(tx.objectStore('key'));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
  let remembering = Promise.resolve();
  // Only the vault's name is kept in memory; it decides which entrance the locked screen shows.
  let remembered = '', otherVault = false;
  const rememberKey = value => remembering = remembering.then(async () => {
    remembered = value?.name ?? '';
    if (!value) return void await keyStore(store => store.delete('saved'));
    const wrap = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name:'AES-GCM', iv}, wrap, new TextEncoder().encode(value.key));
    await keyStore(store => store.put({name:value.name, wrap, iv, data}, 'saved'));
  }).catch(()=>{ remembered = ''; /* Without storage the key is simply asked again. */ });
  // Unsent text is also kept on this device, encrypted with a non-extractable key, so a closed or
  // reloaded tab loses nothing. One record per Drive folder and vault; no plaintext is stored.
  let draftTimer, draftSince = 0, draftsReady = false, ownsDrafts = false, draftsKept = false;
  let draftWrite = Promise.resolve();
  const draftRecord = () => 'drafts:' + access.root + ':' + openedName;
  function keepDrafts() {
    draftsKept = false;
    if (!draftsReady) return;
    draftSince ||= Date.now();
    clearTimeout(draftTimer);
    // Half a second after a pause; at most every four seconds while typing without one.
    draftTimer = setTimeout(flushDrafts, Math.max(0, Math.min(500, draftSince + 4000 - Date.now())));
  }
  function flushDrafts() {
    clearTimeout(draftTimer);
    draftSince = 0;
    if (!draftsReady || !session || !access) return draftWrite;
    const record = draftRecord(), pending = session.pending();
    if (!pending.length && !ownsDrafts) return draftWrite;
    ownsDrafts = !!pending.length;
    return draftWrite = draftWrite.then(async () => {
      if (!pending.length) return void await keyStore(store => store.delete(record));
      const wrap = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({name:'AES-GCM', iv}, wrap, new TextEncoder().encode(JSON.stringify(pending)));
      await keyStore(store => store.put({wrap, iv, data}, record));
      draftsKept = true;
      updateNoteState();
    }).catch(() => { draftsKept = false; });
  }
  async function loadDrafts() {
    try {
      await draftWrite;
      const record = draftRecord();
      const saved = await keyStore(store => store.get(record));
      if (!saved) return [];
      const data = await crypto.subtle.decrypt({name:'AES-GCM', iv:saved.iv}, saved.wrap, saved.data);
      return JSON.parse(new TextDecoder().decode(data));
    } catch { return []; /* Without storage there is nothing to recover. */ }
  }
  // Locking or disconnecting discards the draft, after the person confirms.
  function dropDrafts() {
    clearTimeout(draftTimer);
    draftsReady = false;
    if (!access || !openedName) return;
    const record = draftRecord();
    draftWrite = draftWrite.then(() => keyStore(store => store.delete(record))).catch(() => {});
  }
  async function savedKey() {
    try {
      await remembering;
      const saved = await keyStore(store => store.get('saved'));
      if (!saved) return null;
      const data = await crypto.subtle.decrypt({name:'AES-GCM', iv:saved.iv}, saved.wrap, saved.data);
      return {name:saved.name, key:new TextDecoder().decode(data)};
    } catch { return null; }
  }
  async function resumeSaved() {
    const saved = await savedKey();
    if (!saved || unlockedIdentity || !usable()) return;
    if (activity) return void setTimeout(resumeSaved, 200);
    if (vaultInput.value && vaultInput.value.normalize('NFC') !== saved.name) return;
    vaultInput.value = saved.name;
    key.value = saved.key;
    void synchronize(false);
  }
  // GIS must start from an explicit connection or synchronization action. A document-wide
  // capture listener can otherwise disable the very sync control the user just pressed.
  const stages = {
    key:'chave de recuperação', folder:'pasta do cofre', list:'lista de revisões', download:'leitura da revisão',
    reconcile:'reconciliação das versões', reserve:'reserva da revisão', upload:'envio da revisão',
    confirm:'confirmação no Drive', apply:'aplicação na nota', account:'conta do Google'
  };
  let attempt = 0, client, access, session, current, unlockedIdentity, who = '';
  let syncing = false, expiryTimer, stage = '', failure, uploadFailure, activity = '';
  const usable = () => !!access && access.expires > Date.now() + 30000;
  const delays = () => globalThis.scriniumRetryDelays ?? [0,1500,3000,6000];
  const wait = ms => ms ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
  const tail = id => '…' + String(id).slice(-8);

  const workspace = el('workspace-content'), unlock = el('unlock');
  const unlockCard = el('unlock-card'), padlock = el('padlock'), enter = el('enter'), other = el('other');
  const returnName = el('return-name'), returnNote = el('return-note');
  const vaultInput=el('vault-name'), vaultLabel=el('vault-label');
  // Old bookmarks remain compatible with the previous named route. The current
  // route has no assumed vault; a link from Obsidian fills the actual name.
  vaultInput.value=requestedName??scriniumDefaultVaultName;
  function nameOfVault() {
    const name=vaultInput.value.normalize('NFC');
    if(!name.trim())throw Error('Informe o nome exato do cofre no Obsidian ou abra o editor pelo plugin.');
    if(name.length>240 || /[\x00-\x1f\x7f]/u.test(name))throw Error('Nome do cofre inválido.');
    return name;
  }
  vaultInput.addEventListener('input',()=>{
    if(handoff && vaultInput.value.normalize('NFC')!==handoff.name)handoff=null;
    if(!unlockedIdentity)vaultLabel.textContent='Cofre privado · '+(vaultInput.value||'selecione um cofre');
  });
  vaultLabel.textContent='Cofre privado'+(vaultInput.value?' · '+vaultInput.value:'');
  const noteFilter = el('note-filter'), noteCount = el('note-count'), notePath = el('note-path');
  const noteTitle = el('note-title'), noteFolder = el('note-folder'), createNote = el('create-note');
  const preview = el('note-preview'), writeMode = el('write-mode'), readMode = el('read-mode');
  const noteState = el('note-state');
  const undo = el('undo'), redo = el('redo'), back = el('back-note');
  const metadata=el('metadata'), metaPanel=el('metadata-panel');
  // Scriptorium layer (optional): the page may load without it and the vault works the same.
  const visualBtn=document.getElementById('mode-visual'), visualPane=document.getElementById('visual');
  let editMode=visualBtn&&visualPane?'visual':'source', syncError='', retrying=false, retryBlocked=false;
  const receipts=[];
  const notify=(type,detail)=>{try{globalThis.ScriniumScriptorium?.on?.(type,detail);}catch{/* A UI hook never blocks the vault. */}};
  function closeMetadata(){
    metaPanel.hidden=true; metaPanel.replaceChildren(); metadata.setAttribute('aria-expanded','false');
  }
  metadata.setAttribute('aria-expanded','false');
  metadata.addEventListener('click',()=>{
    if(!metaPanel.hidden){closeMetadata();return;}
    if(!current||!session)return;
    const path=current, original=session.read(path), opened=session;
    metaPanel.hidden=false;metadata.setAttribute('aria-expanded','true');
    ScriniumEditorial.mountEditor(metaPanel,{text:original,path,close:closeMetadata,apply:async(next)=>{
      if(session!==opened||current!==path||session.read(path)!==original)throw Error('A nota mudou. Reabra as propriedades antes de salvar.');
      changeText(next);edit.value=next;if(reading)showMode(true);notify('text');
    }});
  });
  const histories = new Map(), navigation = [];
  const hasDraft = () => !!session?.hasPending();
  let reading = false, lastEdit = 0, lastPath;
  const history = () => {
    if (!histories.has(current)) histories.set(current,{undo:[],redo:[]});
    return histories.get(current);
  };
  function updateTools() {
    undo.disabled = !current || !histories.get(current)?.undo.length;
    redo.disabled = !current || !histories.get(current)?.redo.length;
    back.disabled = !navigation.length;
  }
  function record(stack,text) {
    stack.push(text);
    // Limit undo memory; never persist plaintext.
    while (stack.length > 50 || (stack.length > 1 && stack.reduce((n,v)=>n+v.length,0)>2*1024**2)) stack.shift();
  }
  function changeText(text, group=false) {
    if (!current) return;
    const old = session.read(current);
    if (text === old) return;
    const h = history();
    if (!group || current !== lastPath || Date.now()-lastEdit > 500 || !h.undo.length) record(h.undo,old);
    h.redo.length = 0;
    lastPath=current; lastEdit=Date.now();
    session.edit(current,text);
    scheduleEdit();
    updateNoteState();
  }
  function stepHistory(from,to) {
    if (!current) return;
    const h=history();
    if (!h[from].length) return;
    record(h[to],session.read(current));
    const text=h[from].pop();
    session.edit(current,text);
    edit.value=text;
    lastEdit=0;
    if (reading) showMode(true);
    notify('text');
    scheduleEdit();
    updateNoteState();
  }
  undo.addEventListener('click',()=>stepHistory('undo','redo'));
  redo.addEventListener('click',()=>stepHistory('redo','undo'));
  back.addEventListener('click',()=>{
    while(navigation.length) {
      const path=navigation.pop();
      if(path!==current && session.notes().includes(path)) {renderNote(path,false);populateNotes();break;}
    }
    updateTools();
  });

  function read(storage, name) {
    try { return JSON.parse(storage().getItem(name)); } catch { return null; /* Storage can be unavailable. */ }
  }
  function write(storage, name, value) {
    try {
      if (value) storage().setItem(name, JSON.stringify(value));
      else storage().removeItem(name);
    } catch { /* The open page can still use the connection. */ }
  }
  function readConnection() {
    const value = read(() => sessionStorage, connectionKey);
    return value && typeof value.token === 'string' && validId(value.root) && Number.isFinite(value.expires) ? value : null;
  }
  const saveConnection = value => write(() => sessionStorage, connectionKey, value);
  function readLink() {
    const value = read(() => localStorage, linkKey);
    return value && validId(value.root) ? value : null;
  }
  const saveLink = value => write(() => localStorage, linkKey, value);
  const knownRoot = () => access?.root ?? readConnection()?.root ?? readLink()?.root;
  const hasLink = () => !!(access || readConnection() || readLink());

  function mask(email) {
    const [name = '', domain = ''] = String(email).split('@');
    const [host = '', ...rest] = domain.split('.');
    return name.slice(0,1) + '***@' + host.slice(0,1) + '***' + (rest.length ? '.' + rest.join('.') : '');
  }
  // An identical message is not announced twice.
  const say = (text, kind = 'info') => {
    if (status.textContent === text && status.dataset.kind === kind) return;
    status.dataset.kind = kind; status.textContent = text;
    notify('say', {text, kind});
  };

  function renderConnection(busy) {
    const root = knownRoot();
    const folder = root ? 'pasta ' + tail(root) : 'Syncing/Scrinium';
    let state = 'off', label = 'Drive desconectado', detail = folder;
    if (busy && activity) { state = 'busy'; label = activity; detail = folder; }
    else if (usable()) { state = 'active'; label = 'Conexão ativa'; detail = folder + (who ? ' · ' + who : ''); }
    else if (hasLink()) {
      state = 'expired'; label = 'Sessão expirada';
      detail = 'Toque em Renovar conexão · ' + folder + (who || readLink()?.who ? ' · ' + (who || readLink().who) : '');
    }
    conn.dataset.state = state;
    connLabel.textContent = label;
    connDetail.textContent = detail;
  }

  // A device that already holds the key gets one button; the name and key stay out of the way.
  // A link from Obsidian for another vault still shows the whole form.
  function renderEntrance(busy) {
    const typed = vaultInput.value.normalize('NFC');
    const returning = !!remembered && !otherVault && (!typed || typed === remembered);
    unlockCard.dataset.mode = returning ? 'return' : 'form';
    padlock.dataset.open = String(!!busy && !unlockedIdentity);
    returnName.textContent = remembered;
    returnNote.textContent = busy ? 'Abrindo o cofre…' : usable()
      ? 'A chave deste cofre está guardada neste aparelho.'
      : 'A sessão do Google expirou. Um toque renova e abre o cofre.';
    enter.textContent = busy ? 'Abrindo…' : 'Entrar no cofre';
    enter.disabled = busy || (!usable() && !client);
  }

  function setState(busy, label) {
    activity = busy ? (label || activity || 'Trabalhando') : '';
    auth.disabled = busy || !client;
    auth.hidden = usable();
    auth.textContent = hasLink() ? 'Renovar conexão' : 'Conectar Google Drive';
    account.disabled = busy || !client;
    account.hidden = !hasLink();
    disconnect.disabled = busy || !hasLink();
    lock.disabled = busy || !unlockedIdentity;
    syncNow.disabled = busy || !usable();
    inventory.disabled = matchButton.disabled = busy || !usable();
    key.disabled = vaultInput.disabled = busy || !usable();
    status.dataset.ready = String(usable());
    const blocking = busy && !syncing;
    notes.disabled = noteFilter.disabled = noteTitle.disabled = noteFolder.disabled = createNote.disabled = blocking || !unlockedIdentity;
    edit.disabled = readMode.disabled = writeMode.disabled = metadata.disabled = blocking || !current;
    workspace.hidden = !unlockedIdentity;
    unlock.hidden = !!unlockedIdentity;
    syncNow.textContent = unlockedIdentity ? 'Sincronizar agora' : 'Abrir revisão';
    if (visualBtn) visualBtn.disabled = blocking || !current;
    updateNoteState();
    renderConnection(busy);
    renderEntrance(busy);
    notify('state');
  }

  const stageOf = (url, options = {}) => {
    const target = new URL(url);
    if (target.pathname.includes('/upload/')) return 'upload';
    if (target.pathname.endsWith('/about')) return 'account';
    if (target.pathname.endsWith('/generateIds')) return 'reserve';
    if (target.searchParams.get('alt') === 'media') return 'download';
    if ((target.searchParams.get('q') ?? '').includes('mimeType')) return 'folder';
    if (target.searchParams.has('q')) return 'list';
    return options.method && options.method !== 'GET' ? 'upload' : 'confirm';
  };

  // The shared Drive adapter normalizes unknown HTTP failures to 502. Keep the original
  // upload response even if a subsequent receipt lookup fails with 404.
  function relevantFailure(error) {
    const f = stage==='upload' && uploadFailure ? uploadFailure : failure;
    if (!f) return;
    const mapped = f.status===429 || ['rateLimitExceeded','userRateLimitExceeded'].includes(f.reason) ? 429
      : [401,403,404,409,410].includes(f.status) ? f.status : 502;
    return error.status===mapped || error.status===f.status ? f : undefined;
  }
  // Names the step that failed and keeps only the HTTP status and safe Google reason code.
  function explain(error) {
    const f = relevantFailure(error);
    const http = f?.status ? ' (HTTP ' + f.status + (f.reason ? ' · ' + f.reason : '') + ')' : '';
    const step = stage && stages[stage] ? 'Etapa com falha: ' + stages[stage] + '. ' : '';
    if (f?.opaqueRedirect || f?.progressUnverified) return step + 'O navegador não disponibilizou a confirmação do envio. O rascunho foi preservado; tente Sincronizar novamente.';
    if (error.status === 401 && access) {
      access.expires = 0;
      saveConnection({token:'', expires:0, root:access.root});
      return step + 'A sessão do Google expirou. Toque em Renovar conexão e tente de novo.' + http;
    }
    if (error.status === 403 && f?.reason === 'appNotAuthorizedToFile') {
      return step + 'O Drive recusou o acesso deste app ao arquivo (escopo drive.file). ' +
        'Confira se o plugin usa o mesmo cliente OAuth do Scrinium Web.' + http;
    }
    return step + error.message + http;
  }

  function track(transport) {
    const mark = (name, fn) => (...args) => { stage = name; return fn(...args); };
    const {drive, service} = transport;
    const confirmed = new Map();
    const remember = record => {
      if (!record?.id || !record.sha256) return;
      const previous = confirmed.get(record.id);
      if (previous && !sameRevisionReceipt(previous, record))
        throw Error('A revisão confirmada mudou no Drive.');
      confirmed.delete(record.id);
      confirmed.set(record.id, {id:record.id, root:record.root, size:record.size, sha256:record.sha256});
      while (confirmed.size > 8) confirmed.delete(confirmed.keys().next().value);
    };
    return {
      ...transport,
      confirmedRevision:id=>confirmed.get(id),
      async publish(reservation, stream) {
        const record=await transport.publish(reservation,stream);
        remember(record);
        return record;
      },
      drive:{...drive, root:mark('folder', drive.root), async confirm(record) {
        stage='confirm';
        const previous=confirmed.get(record.id);
        if (previous && !sameRevisionReceipt(previous, record)) throw Error('A revisão confirmada mudou no Drive.');
        const ok=await drive.confirm(record);
        if (ok) remember(record);
        return ok;
      }, reserve:mark('reserve', drive.reserve)},
      service:{...service,
        call:(url, options) => { stage = stageOf(url, options); return service.call(url, options); },
        media:mark('download', service.media)}
    };
  }

  function googlePublisher(drive,service) {
    return async(reservation,stream)=>{
      stage='upload';
      uploadFailure=undefined;
      const receipt=await publishHorologiarius(drive,service,reservation,stream);
      rememberUpload(reservation.root,reservation.sync.scriniumSync);
      stage='confirm';
      return receipt;
    };
  }

  function qaDrive(token, fetcher) {
    const call = (url, options) => driveRequest(url,token,options,fetcher);
    const read = async (url, options) => (await call(url, options)).json();

    async function folder(parent, name) {
      const find = async () => {
        const result = await read(query(api + "/files", {
          q: quote(parent) + " in parents and trashed = false and mimeType = " + quote(folderType) +
            " and name = " + quote(name),
          fields: "nextPageToken,incompleteSearch,files(" + nodeFields + ")",
          pageSize: "50",
          spaces: "drive"
        }));
        if (!Array.isArray(result.files) || result.incompleteSearch || result.nextPageToken || result.files.length > 1) {
          throw new Error("Não foi possível identificar uma única pasta " + name + " no Drive.");
        }
        const candidate = result.files[0];
        if (!candidate) return null;
        const actual = await read(query(api + "/files/" + requireId(candidate.id), { fields: nodeFields }));
        if (actual.id !== candidate.id || actual.name !== name || actual.mimeType !== folderType ||
            actual.trashed !== false || actual.ownedByMe !== true || actual.driveId ||
            candidate.parents?.length !== 1 || actual.parents?.length !== 1 ||
            !validId(actual.parents[0]) || actual.parents[0] !== candidate.parents[0] ||
            (parent !== "root" && actual.parents[0] !== parent)) {
          throw new Error("A pasta " + name + " não pertence ao caminho autorizado no Drive.");
        }
        return actual;
      };
      return find();
    }
    async function resolve() {
      const syncing = await folder("root", "Syncing");
      const found = syncing && await folder(syncing.id, folderName);
      if (!found) throw new Error("Pasta Syncing/Scrinium indisponível. Prepare o cofre no Obsidian primeiro.");
      return found;
    }
    const service = driveFiles(token, fetcher, {mcp:true,findRootOverride:resolve});
    const drive = backupDrive(token,fetcher,undefined,service);
    return {drive:{...drive,root:resolve},service:{call,media:async(id,headers,root)=>{
      if ((await service.root()).id !== root) throw new Error("Pasta do cofre divergente.");
      return service.media(id);
    }}};
  }
  function transportFor(token, expectedRoot, fetcher = fetch) {
    const {drive,service} = qaDrive(token,fetcher);
    const readRoot = drive.root;
    drive.root = async () => {
      const root = await readRoot();
      if (expectedRoot && expectedRoot !== root.id) throw new Error('A pasta do cofre mudou. Selecione a conta correta.');
      return root;
    };
    return track({drive,service,publish:googlePublisher(drive,service)});
  }

  // Remembers why Google refused a request: the status and reason code only, never the body.
  function guarded(connection) {
    return async (url, options) => {
      const target = new URL(url);
      if (target.origin !== 'https://www.googleapis.com') throw new Error('Destino do Drive inválido.');
      const upload = target.pathname==='/upload/drive/v3/files';
      const resumable = upload && target.searchParams.has('upload_id') && options.method==='PUT';
      const headers = {...options.headers,Authorization:'Bearer '+connection.token};
      // Google treats 308 as progress, but Fetch's manual redirect policy hides 308 from JS.
      // Ask the upload endpoint for the equivalent 200 + override header; never follow redirects.
      if (resumable) headers['X-GUploader-No-308']='yes';
      const response = await fetch(url, {...options,signal:AbortSignal.timeout(target.searchParams.get("alt")==="media"?180000:90000),headers});
      if (resumable && response.status===200) {
        const range=response.headers.get('Range');
        const contentRange=Object.entries(headers).find(([name])=>name.toLowerCase()==='content-range')?.[1];
        const total=/^bytes (?:\d+-\d+|\*)\/(\*|\d+)$/.exec(contentRange??'')?.[1];
        const acknowledged=/^bytes=0-(\d+)$/.exec(range??'')?.[1];
        const partial=acknowledged!==undefined && Number.isSafeInteger(Number(acknowledged)+1) &&
          (total==='*' || (total!==undefined && Number(acknowledged)+1<Number(total)));
        // A CORS response may expose Range but not the override header. A non-final request
        // with an explicit received-byte range is progress too. The engine validates offsets.
        if (response.headers.get('X-HTTP-Status-Code-Override')==='308' || partial) {
          uploadFailure=undefined;
          return new Response(null,{status:308,headers:range?{Range:range}:{}});
        }
        // A non-final request cannot finish the upload. Never fabricate an offset if the
        // browser exposes neither progress header, and do not repeatedly start new uploads.
        if (total==='*') {
          failure=uploadFailure={status:200,progressUnverified:true};
          return response;
        }
      }
      if (!response.ok && response.status!==308) {
        const reason = response.status>=400 && response.status<=599
          ? await response.clone().json().then(body => body?.error?.errors?.[0]?.reason).catch(() => undefined) : undefined;
        failure = {status:response.status, reason:typeof reason==='string' && /^[A-Za-z0-9_]{1,60}$/.test(reason)?reason:undefined,
          opaqueRedirect:response.type==='opaqueredirect'};
        if (stage==='upload' && upload) uploadFailure=failure;
      } else if (stage==='upload' && upload) uploadFailure=undefined;
      return response;
    };
  }

  async function whoAmI(transport) {
    try {
      stage = 'account';
      const data = await (await transport.service.call('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json();
      return typeof data?.user?.emailAddress === 'string' ? data.user.emailAddress : '';
    } catch { return ''; /* The account label is optional. */ }
  }

  function updateNoteState() {
    const text = !current ? '' : syncing ? 'Sincronizando em segundo plano · continue editando'
      : hasDraft() ? 'Rascunho pendente · envio automático' : 'Revisão sincronizada';
    if(noteState.textContent!==text)noteState.textContent=text;
    updateTools();
    notify('status');
  }

  function populateNotes() {
    const all = session?.notes() ?? [];
    const folders=session?.folders()??["20 Notes",""];
    const previous=noteFolder.value;
    const folderKeys=folders.join("\n");
    if(noteFolder.dataset.paths!==folderKeys){
      noteFolder.replaceChildren(...folders.map(path=>new Option(path||"Raiz",path)));
      noteFolder.dataset.paths=folderKeys;
      noteFolder.value=folders.includes(previous)?previous:"20 Notes";
    }
    const filter = noteFilter.value.trim().normalize('NFC').toLocaleLowerCase('pt-BR');
    const visible = all.filter(path=>path.normalize('NFC').toLocaleLowerCase('pt-BR').includes(filter));
    const displayed = current && !visible.includes(current) ? [current,...visible] : visible;
    notes.replaceChildren(...displayed.map(path=>new Option((path.startsWith('Conflito Scrinium - ') ? '⚠ ' : '')+path,path)));
    notes.value = current ?? '';
    noteCount.textContent = filter ? visible.length+' de '+all.length+' nota(s)' : all.length+' nota(s)';
    notify('notes');
  }

  function showMode(showReading) {
    reading = showReading;
    const mode = reading ? 'read' : editMode;
    if (visualBtn) visualBtn.setAttribute('aria-pressed',String(mode==='visual'));
    writeMode.setAttribute('aria-pressed',String(mode==='source'));
    readMode.setAttribute('aria-pressed',String(mode==='read'));
    edit.hidden = el('markdown-label').hidden = mode!=='source';
    if (visualPane) visualPane.hidden = mode!=='visual';
    preview.hidden = mode!=='read';
    if (reading) {
      let body=edit.value;try{body=ScriniumEditorial.readMetadata(body).body;}catch{}
      if (!body.trim()) preview.textContent = 'Nota vazia.';
      else if (!globalThis.ScriniumScriptorium?.read?.(preview,body)) renderScriniumMarkdown(preview,body);
    } else preview.replaceChildren();
    notify('mode',{mode});
  }

  function resetVault() {
    clearTimeout(autoTimer);
    clearTimeout(draftTimer);
    draftsReady = ownsDrafts = draftsKept = false;
    lastDraftEdit = lastUpload = 0;
    closeMetadata();
    session?.close();
    session = current = unlockedIdentity = undefined;
    notes.replaceChildren();
    edit.value = key.value = noteFilter.value = noteTitle.value = '';
    noteFolder.value = '20 Notes';
    el('new-note').open = false;
    notePath.textContent = noteCount.textContent = '';
    el('archive-summary').textContent='';
    attachments=true;openedName=undefined;
    histories.clear(); navigation.length=0; lastEdit=0; lastPath=undefined;
    receipts.length=0; syncError=''; retrying=retryBlocked=false;
    showMode(false);
    notify('reset');
  }
  function renderNote(path, remember=true) {
    const next = path || undefined;
    if (next!==current) {
      closeMetadata();
      if (remember && current) {
        navigation.push(current);
        if (navigation.length>50) navigation.shift();
      }
      lastEdit=0;
      current=next;
    }
    const text=current ? session.read(current) : '';
    // Do not reset the textarea or its native selection if nothing changed.
    if (edit.value!==text) {
      const start=edit.selectionStart, end=edit.selectionEnd, scroll=edit.scrollTop;
      edit.value=text;
      if (document.activeElement===edit) {
        edit.setSelectionRange(Math.min(start,text.length),Math.min(end,text.length));
        edit.scrollTop=scroll;
      }
    }
    notePath.textContent = current ? (current.includes('/') ? current : 'Raiz / '+current) : '';
    el('discard-conflict').hidden = !current?.startsWith('Conflito Scrinium - ');
    showMode(reading);
    updateNoteState();
    notify('note');
  }

  async function connect(token, expires, expectedRoot, preserveDraft) {
    const verified = transportFor(token,expectedRoot,guarded({token}));
    const root = (await verified.drive.root()).id;
    let hint = '';
    if (preserveDraft && access && root === access.root) {
      access.token = token;
      access.expires = expires;
    } else {
      resetVault();
      const connection = {token, expires, root};
      const transport = transportFor(token, root, guarded(connection));
      connection.transport = transport;
      access = connection;
      session = undefined;
    }
    if (unlockedIdentity) scheduleAuto(hasDraft() ? draftDelay() : 800);
    hint = await whoAmI(access.transport);
    if (hint) who = mask(hint);
    const previous = readLink();
    saveConnection({token,expires,root});
    saveLink({root, ...(hint ? {hint, who} : previous?.root === root ? {hint:previous.hint, who:previous.who} : {})});
    clearTimeout(expiryTimer);
    // With server renewal, try five minutes early and keep the expiry notice as the fallback.
    const left = expires-Date.now();
    expiryTimer = server.linked && left > 330000 ? setTimeout(async()=>{
      if (await renewSilently()) return;
      expiryTimer = setTimeout(()=>sessionExpired(root), Math.max(0,expires-Date.now()-30000));
    }, left-300000) : setTimeout(async()=>{
      if (!await renewSilently()) sessionExpired(root);
    }, Math.max(0,left-30000));
    say('Drive conectado · Syncing/Scrinium · …'+root.slice(-8) +
      (unlockedIdentity ? '. Sessão renovada. Continue a edição.' : '. Informe a chave de recuperação e toque em Sincronizar.'), 'ok');
    setTimeout(resumeSaved, 0);
  }

  // Server-held refresh, when the host offers it. Elsewhere the status call fails and the
  // browser-only token flow stays in charge.
  let server = {enabled:false, linked:false}, renewing;
  async function oauthCall(action, body) {
    const response = await fetch('oauth/' + action, action === 'status' ? {cache:'no-store'} : {
      method:'POST', cache:'no-store', headers:{'Content-Type':'application/json','X-Scrinium':'1'},
      body:JSON.stringify(body ?? {})
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error('OAuth'), {status:response.status, code:data.error});
    return data;
  }
  // Renews without a popup. Returns false when the person has to connect again.
  function renewSilently() {
    if (!server.linked) return Promise.resolve(false);
    const id = attempt, root = knownRoot();
    return renewing ||= (async () => {
      try {
        const data = await oauthCall('refresh');
        // A disconnect or a new popup made while waiting wins over this renewal.
        if (id !== attempt) return false;
        await connect(data.access_token, Date.now()+Number(data.expires_in)*1000, root, true);
        return true;
      } catch (error) {
        if (error.status === 401) server.linked = false;
        return false;
      } finally { renewing = undefined; setState(!!activity); }
    })();
  }
  function sessionExpired(root) {
    saveConnection({token:'',expires:0,root});
    say('A sessão do Google expirou. Renove a conexão para continuar. O rascunho continua aberto.', 'error');
    setState(!!activity);
  }

  window.addEventListener('load', async () => {
    client = globalThis.google?.accounts?.oauth2;
    const cached = readConnection(), link = readLink();
    if (link?.who) who = link.who;
    try {
      const status = await oauthCall('status');
      server = {enabled:status.enabled === true, linked:status.linked === true};
    } catch { /* No server renewal on this host. */ }
    if (server.linked && !(cached?.expires > Date.now() + 300000)) {
      setState(true, 'Restaurando a conexão');
      say('Restaurando a conexão do Drive…', 'busy');
      const restored = await renewSilently();
      setState(false);
      if (restored) return;
    }
    if (cached?.expires > Date.now() + 30000) {
      setState(true, 'Restaurando a conexão');
      say('Restaurando a conexão do Drive…', 'busy');
      try { await connect(cached.token,cached.expires,cached.root,false); }
      catch (error) {
        if (error.status === 401) saveConnection({...cached,token:"",expires:0});
        say('Não foi possível restaurar a conexão. ' + explain(error), 'error');
      }
    } else if (cached || link) {
      say('A sessão anterior expirou. Toque em Renovar conexão: o Google reaproveita a autorização já concedida.', 'info');
    } else if (!client) say('Não foi possível carregar o Google. Abra a prévia diretamente no navegador e recarregue.', 'error');
    setState(false);
  });

  function requestConnection(switchAccount) {
    if (activity) return;
    if (!client) {
      say('Não foi possível carregar o Google. Abra o Scriptorium diretamente no navegador e tente novamente.', 'error');
      return;
    }
    if (switchAccount && hasDraft() && !window.confirm('Trocar conta e descartar o rascunho se a conexão funcionar?')) return;
    const id = ++attempt;
    let received = false;
    const expectedRoot = switchAccount ? undefined : knownRoot();
    const hint = switchAccount ? undefined : readLink()?.hint;
    setState(true, 'Aguardando o Google');
    say('Aguardando o retorno do Google…', 'busy');
    const fail = (message, allowLate = false) => {
      if (id !== attempt || received) return;
      if (!allowLate || usable()) ++attempt;
      clearTimeout(timer);
      say(message + (usable() ? ' A conexão anterior foi mantida.' : ''), 'error');
      setState(false);
    };
    const timer = setTimeout(()=>fail('O Google não retornou. Tente conectar novamente.'),120000);
    const useCode = server.enabled && !!client.initCodeClient;
    try {
      const options = {
        client_id:scriniumOAuthClientId,scope,include_granted_scopes:false,
        error_callback(error) {
          if (error?.type === 'popup_closed') {
            setTimeout(()=>fail('A janela fechou antes de devolver a conexão. Tente novamente no navegador.',true),1500);
          } else fail(error?.type === 'popup_failed_to_open'
            ? 'O navegador bloqueou a janela. Permita pop-ups e tente novamente.'
            : 'Falha de comunicação com o Google. Reabra a prévia no navegador.');
        },
        async callback(response) {
          if (id !== attempt || received) return;
          if (useCode && !response.error) {
            if (!response.code) return fail('O Google não concedeu acesso aos arquivos do Scrinium.');
            clearTimeout(timer);
            try {
              response = await oauthCall('exchange', {code:response.code});
              server.linked = response.linked === true;
            } catch (error) {
              return fail('Não foi possível concluir a conexão' + (error.code ? ' (' + error.code + ')' : '') + '. Tente novamente.');
            }
            if (id !== attempt || received) return;
          }
          if (response.error || !response.access_token || !(Number(response.expires_in)>30) ||
              !(useCode ? String(response.scope).split(' ').includes(scope) : client.hasGrantedAllScopes(response,scope))) {
            fail(response.error === 'access_denied'
              ? 'O Google não concedeu acesso. Se você revogou a autorização, conceda-a de novo.'
              : 'O Google não concedeu acesso aos arquivos do Scrinium.');
            return;
          }
          received = true;
          clearTimeout(timer);
          setState(true, 'Conferindo a pasta');
          say('Google autorizado. Conferindo a pasta do cofre…', 'busy');
          failure = undefined;
          let connected = false;
          try {
            await connect(response.access_token, Date.now()+Number(response.expires_in)*1000,expectedRoot,!switchAccount);
            connected = true;
          } catch (error) {
            say('O Google respondeu. ' + explain(error) + ' Confira a conta do cofre no Obsidian.', 'error');
          } finally { setState(false); }
          // A verified renewal of the same connection is a continuation of the pending save.
          // Do not wait for the idle timer or request another click. Never carry drafts to another account.
          if (connected && !switchAccount && unlockedIdentity && hasDraft() && usable()) await synchronize(false);
        }
      };
      if (useCode) {
        client.initCodeClient({...options,ux_mode:'popup',select_account:!!switchAccount,
          ...(hint ? {login_hint:hint} : {})}).requestCode();
      } else {
        client.initTokenClient({...options,...(hint ? {hint} : {})})
          .requestAccessToken({prompt:switchAccount ? 'select_account' : ''});
      }
    } catch { fail('Não foi possível iniciar a conexão com o Google.'); }
  }

  // A linked browser renews without a popup; if that fails, the next click opens Google.
  async function reconnect() {
    if (!server.linked) return requestConnection(false);
    if (activity) return;
    setState(true, 'Renovando a conexão');
    const renewed = await renewSilently();
    setState(false);
    if (!renewed) return say('Não foi possível renovar automaticamente. Toque em Renovar conexão novamente.', 'error');
    if (unlockedIdentity && hasDraft() && usable()) await synchronize(false);
  }
  auth.addEventListener('click',()=>reconnect());
  account.addEventListener('click',()=>requestConnection(true));
  const newVaultSession = () => scriniumWebSession({
    transport:access.transport, vaultName:openedName, includeAttachments:attachments, real:true
  });

  async function listQaArchives(transport) {
    const root = (await transport.drive.root()).id;
    const params = new URLSearchParams({
      q:"'"+root+"' in parents and trashed=false and name contains 'Scrinium - '",
      fields:"nextPageToken,incompleteSearch,files(id,name,parents,trashed,ownedByMe,driveId,appProperties,createdTime)",
      orderBy:"createdTime desc",pageSize:"100",spaces:"drive"
    });
    const files = [];
    const pageTokens = new Set();
    const ids = new Set();
    for (;;) {
      const data = await (await transport.service.call('https://www.googleapis.com/drive/v3/files?'+params)).json();
      if (!Array.isArray(data.files) || data.incompleteSearch) {
        throw new Error('O Drive retornou uma lista incompleta. A correspondência não pôde ser verificada.');
      }
      for (const file of data.files) {
        if (file.ownedByMe!==true || file.trashed!==false || file.driveId || !validId(file.id) ||
            file.parents?.length!==1 || file.parents[0]!==root ||
            !/^Scrinium - [0-9TZ-]+ - [a-f0-9]{8}\.zip\.age$/.test(file.name)) continue;
        if (ids.has(file.id)) {
          throw new Error('O Drive repetiu um arquivo entre páginas. Atualize a listagem.');
        }
        ids.add(file.id);
        files.push(file);
      }
      if (!data.nextPageToken) return {files,root};
      if (pageTokens.has(data.nextPageToken) || pageTokens.size>=19) {
        throw new Error('A pasta excedeu o limite de listagem ou repetiu uma página. A correspondência não pôde ser verificada.');
      }
      pageTokens.add(data.nextPageToken);
      params.set('pageToken',data.nextPageToken);
    }
  }

  const ago = iso => {
    const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return Number.isFinite(minutes) ? (minutes < 1 ? 'agora há pouco' : minutes < 120 ? 'há ' + minutes + ' min' : 'há ' + Math.round(minutes / 60) + ' h') : 'data ausente';
  };

  const profileOf = file => /^[a-f0-9]{64}$/.test(file.appProperties?.scriniumSync ?? '')
    ? file.appProperties.scriniumSync : undefined;

  async function qaRecipient(identity) {
    try {
      return await identityToRecipient(identity);
    } catch {
      throw new Error('Chave de recuperação inválida. Use a chave guardada ao preparar este cofre.');
    }
  }

  async function discover(recipient, retryDelays=delays()) {
    const root=(await access.transport.drive.root()).id;
    const name=nameOfVault();
    if(root!==access.root)throw Error("A pasta Syncing/Scrinium mudou.");
    if(handoff && handoff.root!==root)throw Error("O recibo aponta para outra pasta do Drive: "+tail(handoff.root)+". Selecione a mesma conta do Obsidian.");
    const candidates=await Promise.all([true,false].map(async include=>({include,profile:await ScriniumSync.syncProfile(recipient,include,name)})));
    if(handoff && !candidates.some(c=>c.profile===handoff.profile&&c.include===handoff.include))
      throw Error("A chave informada não corresponde ao perfil "+handoff.profile.slice(0,8)+" do recibo do Obsidian. Confira a chave e o nome do cofre.");
    let matches=[];
    // Scan the actual folder, not only Drive's index of private appProperties.
    // The shared revision parser still verifies all properties and receipts.
    for(const delay of retryDelays) {
      await wait(delay);
      matches=(await Promise.all(candidates.map(async candidate=>({...candidate,rows:await ScriniumSync.revisions(access.transport.service,root,candidate.profile,false,true)})))).filter(c=>c.rows.length);
      if(handoff)matches=matches.filter(c=>c.profile===handoff.profile);
      if(matches.length && (!handoff || matches.some(c=>c.rows.some(r=>r.id===handoff.revision))))break;
    }
    const receiptVisible= !handoff || matches.some(c=>c.rows.some(r=>r.id===handoff.revision));
    return {root,name,candidates,matches,receiptVisible};
  }
  async function receiptDiagnostic(root) {
    if(!handoff)return [];
    try{
      const fields="id,name,parents,trashed,ownedByMe,driveId,appProperties";
      const file=await (await access.transport.service.call(api+"/files/"+handoff.revision+"?"+new URLSearchParams({fields}))).json();
      if(file.id!==handoff.revision || file.trashed!==false || file.ownedByMe!==true || file.driveId ||
         file.parents?.length!==1 || file.parents[0]!==root)
        return ["Recibo "+tail(handoff.revision)+" não pertence à pasta autorizada."];
      if(file.appProperties?.scriniumSync!==handoff.profile || file.appProperties?.rheaObsidian!==file.id)
        return ["Recibo "+tail(handoff.revision)+" encontrado, porém os metadados privados de sincronização estão ausentes ou divergentes."];
      return ["Recibo "+tail(handoff.revision)+" acessível diretamente, mas ausente na listagem. Aguarde atualização do Drive; nenhuma gravação autorizada."];
    }catch(err){
      return ["Recibo "+tail(handoff.revision)+" não pôde ser consultado"+(err.status?" (HTTP "+err.status+")":"")+". Confira a conta e a autorização drive.file; nenhuma gravação autorizada."];
    }
  }
  async function matchReport(recipient, retryDelays=delays()) {
    const {root,name,candidates,matches,receiptVisible}=await discover(recipient,retryDelays);
    const {files}=await listQaArchives(access.transport);
    const tagged=files.filter(f=>f.appProperties?.rheaObsidian===f.id && profileOf(f));
    return [
      "Pasta "+tail(root)+" · "+name+(who?" · "+who:""),
      ...candidates.map(c=>"Perfil "+c.profile.slice(0,8)+" · "+(c.include?"com anexos":"sem anexos")+" · "+(matches.find(m=>m.profile===c.profile)?.rows.length??0)+" revisão(ões)"),
      files.length+" arquivos cifrados visíveis · "+tagged.length+" com perfil de sincronização.",
      ...(receiptVisible?[]:await receiptDiagnostic(root)),
      !receiptVisible?"A revisão confirmada no aparelho ainda não foi localizada.":matches.length===1?"Correspondência confirmada. Abra o cofre para verificar os arquivos cifrados.":matches.length?"Há dois perfis para esta chave. Abra pelo recibo do Obsidian para selecionar o vínculo correto.":"Nenhuma revisão deste cofre para esta chave. Um backup comum (.zip.age sem perfil) não é uma revisão de sincronização. Use Preparar cofre → Usar chave já guardada se ainda não houver vínculo."
    ];
  }

  inventory.addEventListener('click',async()=>{
    if (!usable()) return setState(false);
    setState(true, 'Conferindo a pasta');
    audit.textContent = 'Consultando a pasta do cofre…';
    stage = '';
    try {
      const {files,root} = await listQaArchives(access.transport);
      const tagged = files.filter(f=>f.appProperties?.rheaObsidian===f.id && /^[a-f0-9]{64}$/.test(f.appProperties.scriniumSync));
      audit.textContent = [
        'Pasta …'+root.slice(-8)+' · '+files.length+' arquivo(s) cifrado(s) · '+tagged.length+' com perfil de sincronização visível',
        ...files.slice(0,8).map(f=>f.name+' · ID …'+f.id.slice(-8))
      ].join('\n');
    } catch(error) { audit.textContent=explain(error); }
    finally { setState(false); }
  });
  matchButton.addEventListener('click',async()=>{
    if (!usable()) return setState(false);
    const identity = key.value.trim() || unlockedIdentity;
    if (!identity) { audit.textContent = 'Informe a chave de recuperação para comparar o perfil.'; return; }
    setState(true, 'Conferindo a correspondência');
    audit.textContent = 'Comparando o perfil da chave com os arquivos da pasta…';
    stage = '';
    try {
      stage = 'key';
      audit.textContent = (await matchReport(await qaRecipient(identity))).join('\n');
    }
    catch(error) { audit.textContent = explain(error); }
    finally { setState(false); }
  });
  let autoTimer, retries=0;
  function resumeSync() {
    // Timers sleep with the machine; catch up on an expired linked session first.
    if (!usable() && server.linked && !document.hidden) void renewSilently();
    // Back on this tab: look for changes from the phone or tablet right away.
    if (unlockedIdentity && !document.hidden && !activity && usable()) scheduleAuto(hasDraft() ? draftDelay() : 800);
  }
  window.addEventListener('online',resumeSync);
  window.addEventListener('focus',resumeSync);
  document.addEventListener?.('visibilitychange',()=>{
    if (!document.hidden) return resumeSync();
    leaveTab();
  });
  function leaveTab() {
    if (!hasDraft()) return;
    void flushDrafts();
    if (unlockedIdentity && usable() && !activity && !key.value) void synchronize(true);
  }
  // Every upload is a whole new revision, so edits are grouped: at least three minutes between uploads
  // while writing. The device copy covers the text in between; leaving the tab or the sync button send now.
  const quietBeforeUpload = 30000, uploadSpacing = 180000, idlePoll = 60000;
  let lastDraftEdit = 0, lastUpload = 0, autoGeneration = 0;
  function draftDelay(now = Date.now()) {
    return Math.max(0, lastDraftEdit + quietBeforeUpload - now, lastUpload + uploadSpacing - now);
  }
  function uploadTimeKey(root, profile) { return 'scrinium.upload-time.v1:' + root + ':' + profile; }
  function readUploadTime(root, profile) {
    try {
      const stamp=Number(localStorage.getItem(uploadTimeKey(root,profile)));
      return Number.isSafeInteger(stamp) && stamp>0 ? Math.min(stamp,Date.now()) : 0;
    } catch { return 0; }
  }
  function rememberUpload(root, profile) {
    lastUpload=Date.now();
    try { localStorage.setItem(uploadTimeKey(root,profile),String(lastUpload)); } catch { /* Scheduling still works in memory. */ }
  }
  function scheduleEdit() {
    lastDraftEdit=Date.now();
    scheduleAuto(draftDelay());
    keepDrafts();
  }
  // One listing instead of a full download when there is nothing to send and nothing new to read.
  async function remoteUnchanged() {
    const head = session?.head(), connection = access, identity = unlockedIdentity;
    if (!head || syncError) return false;
    try {
      const {drive, service} = connection.transport;
      const profile = await ScriniumSync.syncProfile(await qaRecipient(identity), attachments, openedName);
      const legacy = await drive.legacyRoot?.();
      const roots = [connection.root, ...(legacy && legacy !== connection.root ? [legacy] : [])];
      const list = (await Promise.all(roots.map(root => ScriniumSync.revisions(service, root, profile, false, true)))).flat();
      return validIdleHistory(list,head,connection.transport.confirmedRevision(head));
    } catch { return false; /* The full synchronization reports the problem. */ }
  }
  function scheduleAuto(delay=idlePoll) {
    clearTimeout(autoTimer);
    const generation = ++autoGeneration;
    if (!unlockedIdentity || !usable() || retryBlocked) return;
    autoTimer=setTimeout(async()=>{
      if (generation !== autoGeneration || !unlockedIdentity || !usable()) return;
      if (document.hidden || activity || syncNow.disabled || key.value) return scheduleAuto(5000);
      if (!hasDraft()) {
        const unchanged = await remoteUnchanged();
        // An edit or a manual sync during the listing has its own schedule.
        if (generation !== autoGeneration || activity) return;
        if (unchanged && !hasDraft()) return scheduleAuto();
      }
      await synchronize(true);
    },delay);
  }
  edit.addEventListener('input',()=>changeText(edit.value,true));
  edit.addEventListener('keydown',event=>{
    if (!(event.ctrlKey || event.metaKey) || event.isComposing) return;
    const k=event.key.toLowerCase();
    if (k==='z' || k==='y') {
      event.preventDefault();
      if (k==='y' || event.shiftKey) stepHistory('redo','undo');
      else stepHistory('undo','redo');
    }
  });
  noteFilter.addEventListener('input',populateNotes);
  readMode.addEventListener('click',()=>showMode(true));
  writeMode.addEventListener('click',()=>{editMode='source';showMode(false);edit.focus();});
  visualBtn?.addEventListener('click',()=>{editMode='visual';showMode(false);notify('focus');});
  createNote.addEventListener('click',async()=>{
    if (createNote.disabled || !unlockedIdentity) return;
    try {
      const path = await session.createNote(noteTitle.value,noteFolder.value);
      noteTitle.value = noteFilter.value = '';
      el('new-note').open = false;
      reading = false;
      renderNote(path);
      populateNotes();
      scheduleEdit();
      if (!syncing) say('Rascunho criado. O envio ao Drive é automático, agrupado em intervalos de alguns minutos.');
    } catch (error) { say(error.message,'error'); }
    finally { setState(!!activity); }
    if (current && !reading) { if (editMode==='source') edit.focus(); else notify('focus'); }
  });
  noteTitle.addEventListener('keydown',event=>{
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      createNote.click();
    }
  });
  window.addEventListener('pagehide',leaveTab);
  window.addEventListener('beforeunload',event=>{
    if (!hasDraft()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  notes.addEventListener('change',()=>{
    renderNote(notes.value);
    populateNotes();
  });
  function manualSync() {
    if (activity) return;
    if (!usable()) return requestConnection(false);
    return synchronize(false);
  }
  syncNow.addEventListener('click',manualSync);
  el('discard-conflict').addEventListener('click',()=>{
    const path=current;
    if (!path || !window.confirm('Excluir esta cópia de conflito? A nota original não muda. Confira antes se não falta nada dela.')) return;
    try { session.discard(path); } catch (error) { return say(error.message,'error'); }
    histories.delete(path);
    renderNote(session.notes()[0],false);
    populateNotes();
    scheduleEdit();
    void manualSync();
  });
  async function synchronize(automatic) {
    if (activity || (automatic && retryBlocked)) return;
    if (!automatic) retryBlocked=false;
    retrying=false;
    clearTimeout(autoTimer);
    ++autoGeneration;
    ++attempt;
    if (!usable()) {
      say('A sessão expirou. Renove a conexão para sincronizar. O rascunho continua aberto.', 'error');
      setState(false);
      return;
    }
    const identity=key.value.trim() || unlockedIdentity;
    if (!identity) { say('Informe a chave de recuperação.', 'error'); return; }
    key.value='';
    syncing=!!unlockedIdentity;
    setState(true, 'Sincronizando');
    say('Sincronizando a revisão cifrada…', 'busy');
    stage = 'key';
    failure = uploadFailure = undefined;
    try {
      if (unlockedIdentity && identity !== unlockedIdentity) {
        throw new Error('Feche a nota carregada para abrir outra revisão do cofre.');
      }
      const recipient = await qaRecipient(identity);
      const name=unlockedIdentity?openedName:nameOfVault();
      let profile = await ScriniumSync.syncProfile(recipient,attachments,name);
      const {drive,service} = access.transport;
      const root = {id:access.root};
      // The core verifies the folder and lists revisions itself on every sync.
      // Extra discovery/retry is needed only when unlocking an unfamiliar profile.
      if (!unlockedIdentity) {
        const discovered=await discover(recipient);
        if(discovered.matches.length!==1 || !discovered.receiptVisible) {
          diagnostics.open=true;
          audit.textContent=(await matchReport(recipient,[0])).join("\n");
          throw Error(!discovered.receiptVisible?"A revisão do recibo ainda não está visível no Drive. Confira o diagnóstico; nenhum arquivo enviado.":discovered.matches.length?"Mais de um perfil para esta chave. Abra pelo recibo do Obsidian.":"Nenhuma revisão para este nome e chave. Confira o diagnóstico antes de preparar outra revisão.");
        }
        openedName=discovered.name;
        attachments=discovered.matches[0].include;
        profile=discovered.matches[0].profile;
        lastUpload=readUploadTime(root.id,profile);
        session?.close();
        session=newVaultSession();
      }
      stage = 'reconcile';
      const before = new Map(session.notes().map(path=>[path,session.read(path)]));
      const result=await session.sync(identity);
      // Offer the key to the browser's password manager on first unlock. The browser asks the
      // person; the page itself never writes the key to storage.
      try {
        if (!unlockedIdentity && globalThis.PasswordCredential && navigator.credentials?.store) {
          navigator.credentials.store(new PasswordCredential({id:openedName, name:'Scrinium · '+openedName, password:identity})).catch(()=>{});
        }
      } catch { /* An unavailable password manager must never prevent unlocking the vault. */ }
      unlockedIdentity=identity;
      void rememberKey({name:openedName,key:identity});
      vaultLabel.textContent='Cofre privado · '+openedName;
      let recovered = [];
      if (!draftsReady) {
        const owner = session, saved = await loadDrafts();
        if (session !== owner) return;
        if (saved.length) { ownsDrafts = true; recovered = session.restore(saved); }
        draftsReady = true;
      }
      void flushDrafts();
      const paths=session.notes();
      const stats=session.stats();
      el('archive-summary').textContent=stats.notes+' notas · '+stats.plugins+' plugins · '+stats.themes+' temas · '+(stats.bytes/1_000_000).toFixed(1)+' MB · anexos '+(attachments?'incluídos':'excluídos');
      // Clear undo history only for an externally changed note. Keep undo across
      // our own saves and keep in-flight drafts (including IME composition) intact.
      for (const path of paths) {
        if (before.has(path) && before.get(path)!==session.read(path) && !hasDraft()) histories.delete(path);
      }
      if (current && paths.includes(current) && edit.value!==session.read(current)) {
        // A remote edit was received while the user wasn't changing this note.
        // Preserve the previous version for explicit undo, not an automatic overwrite.
        const h=history();
        record(h.undo,edit.value);
        h.redo.length=0;
      }
      renderNote(paths.includes(current) ? current : paths[0],false);
      populateNotes();
      retries=0; syncError='';
      receipts.unshift({at:Date.now(),notes:paths.length,conflicts:result.conflicts.length,profile:profile.slice(0,8)});
      receipts.length=Math.min(receipts.length,20);
      scheduleAuto(hasDraft() ? draftDelay() : idlePoll);
      if (recovered.length) {
        scheduleEdit();
        say('Rascunho recuperado deste aparelho: ' + recovered.join(', ') + '. O envio ao Drive começa em instantes.', 'ok');
      } else if (result.conflicts.length) {
        say('Sincronização concluída. Versões em conflito preservadas: ' + result.conflicts.join(', '), 'conflict');
      } else say('Sincronização concluída · pasta '+tail(root.id)+' · perfil '+profile.slice(0,8)+' · '+paths.length+' notas · automático ativo.', 'ok');
    } catch (error) {
      if (hasDraft()) { lastDraftEdit ||= Date.now(); void flushDrafts(); }
      const f=relevantFailure(error);
      const message=explain(error);
      syncError=message;
      const permanent=error.code==='SCRINIUM_REVISION_LIMIT' || f?.opaqueRedirect || f?.progressUnverified || (f?.status>=400 && f.status<500 && ![401,404,408,409,410,425,429].includes(f.status) && error.status!==429);
      retryBlocked=!!permanent;
      if (unlockedIdentity && usable() && identity===unlockedIdentity && ![401,403].includes(error.status) && !retryBlocked) {
        const seconds=Math.min(60,5*2**Math.min(retries++,4));
        retrying=true;
        const delay=Math.max(seconds*1000,hasDraft()?draftDelay():0);
        scheduleAuto(delay);
        say(message+' Nova tentativa em '+Math.ceil(delay/1000)+' s.','error');
      } else say(message,'error');
    }
    finally {
      syncing=false;
      setState(false);
    }
  }
  window.addEventListener('keydown',event=>{
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='s' && unlockedIdentity) {
      event.preventDefault();
      void manualSync();
    }
  });
  lock.addEventListener('click',()=>{
    if (hasDraft() && !window.confirm('Bloquear o cofre e descartar o rascunho local?')) return;
    dropDrafts();
    resetVault();
    void rememberKey(null);
    session=undefined;
    say('Cofre bloqueado. Conexão do Drive mantida.', 'info');
    setState(false);
  });
  // No new synchronization API: inspect only a snapshot from the unlocked Drive profile.
  async function inspectRevision(action,selection) {
    if(!unlockedIdentity||!session||!usable()||activity)throw Error('Abra o cofre e aguarde a sincronização ou renove a conexão.');
    const owner=session,connection=access,identity=unlockedIdentity,name=openedName,include=attachments;
    const active=()=>{if(session!==owner||access!==connection||unlockedIdentity!==identity||!usable())throw Error('A sessão do cofre mudou. Abra o painel novamente.');};
    // Do not use the tracked synchronization transport: diagnostic reads must
    // never change its upload stage or failure receipt. Enforce GET for all
    // requests, including folder and revision confirmation.
    const readOnlyFetcher=(url,options={})=>{
      active();
      if(new URL(url).origin!=='https://www.googleapis.com'||(options.method&&options.method!=='GET'))
        throw Error('Consulta fora do escopo de leitura.');
      return fetch(url,{...options,signal:AbortSignal.timeout(new URL(url).searchParams.get('alt')==='media'?180000:90000),headers:{...options.headers,Authorization:'Bearer '+connection.token}});
    };
    const transport=qaDrive(connection.token,readOnlyFetcher);
    return ScriptoriumInspection.inspect({transport,root:connection.root,identity,name,include,active},action,selection);
  }
  const host = {
    session:()=>session, current:()=>current, vault:()=>openedName, unlocked:()=>!!unlockedIdentity,
    text:()=>current&&session?session.read(current):'',
    // Same path as typing in the Markdown pane: history, autosave and the encrypted session.
    setText(text,group=true){changeText(text,group);if(edit.value!==text)edit.value=text;},
    undo:()=>stepHistory('undo','redo'), redo:()=>stepHistory('redo','undo'),
    open(path){if(!session||!session.notes().includes(path))return false;renderNote(path);populateNotes();return true;},
    mode:()=>reading?'read':editMode,
    setMode(mode){if(mode==='read')showMode(true);else{editMode=mode==='source'||!visualBtn?'source':'visual';showMode(false);}},
    busy:()=>edit.disabled||!current,
    syncNow:manualSync, renew:()=>{if(!usable())return reconnect();},
    status:()=>({unlocked:!!unlockedIdentity,usable:usable(),link:hasLink(),syncing,activity,draft:hasDraft(),kept:draftsKept,error:syncError,retrying}),
    receipts:()=>receipts.slice(), inspect:inspectRevision, say
  };
  disconnect.addEventListener('click',()=>{
    if (hasDraft() && !window.confirm('Encerrar a conexão e descartar o rascunho local?')) return;
    dropDrafts();
    resetVault();
    void rememberKey(null);
    ++attempt;
    access=undefined;
    who='';
    clearTimeout(expiryTimer);
    saveConnection(null);
    saveLink(null);
    if (server.enabled) { server.linked=false; void oauthCall('forget').catch(()=>{}); }
    audit.textContent='';
    say('Conexão do Drive encerrada neste navegador. Para revogar a autorização, use a conta do Google.', 'info');
    setState(false);
  });
  document.getElementById('unlock-form')?.addEventListener('submit',event=>event.preventDefault());
  enter.addEventListener('click',()=>{
    if (usable()) void resumeSaved();
    else auth.click(); // Renewing the session opens the vault by itself.
  });
  other.addEventListener('click',()=>{ otherVault = true; renderEntrance(!!activity); });
  void savedKey().then(saved=>{ if (saved) { remembered = saved.name; renderEntrance(!!activity); } });
  globalThis.ScriniumScriptorium?.attach?.(host);
})();
