const allowedVaultPath = path => selectedPath(path, true) || obsidianResource(path);

async function revisionStream(files, manifest, recipient) {
  const packed = ScriniumSync.archiveEntries(files, manifest);
  const entries = await Promise.all([...packed].map(async ([path, {bytes}]) =>
    ({path, size:bytes.length, digest:await ScriniumSync.digest(bytes)})));
  return encryptArchive(recipient, breathing(zipStream(entries, path => packed.get(path).bytes, () => {})));
}

// Encryption is pure JavaScript on the main thread. Yield between archive slices so typing stays
// responsive. A message channel is used because background tabs throttle timers to one per second.
function breathing(stream) {
  if (typeof MessageChannel === "undefined") return stream;
  const reader = stream.getReader();
  const yieldToInput = () => new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => { port1.close(); port2.close(); resolve(); };
    port2.postMessage(0);
  });
  return new ReadableStream({
    async pull(controller) {
      await yieldToInput();
      const {value, done} = await reader.read();
      if (done) controller.close(); else controller.enqueue(value);
    },
    cancel(reason) { return reader.cancel(reason); }
  }, {highWaterMark: 0});
}

// The host supplies an access token from the Scrinium OAuth app. Its lifetime
// and storage belong to the authenticated host, outside this editing session.
function scriniumWebTransport(accessToken, fetcher = fetch) {
  if (!accessToken) throw new Error("Sessão do Scrinium ausente.");
  const {drive, service} = scriniumDrive(accessToken, fetcher, {create:false});
  return {
    drive, service,
    async publish(reservation, stream) {
      const draft = {...reservation, name:backupName()};
      let receipt;
      try {
        await drive.send(draft, stream, (size, sha256) => { receipt = {...draft,size,sha256}; }, () => {}, () => {});
      } catch (error) {
        if (!receipt || !await drive.confirm(receipt).catch(() => false)) throw error;
        return;
      }
      if (!receipt || !await drive.confirm(receipt)) throw new Error("O envio ainda não foi confirmado no Drive.");
    }
  };
}

// Only reuse ciphertext after a fresh metadata/ancestry confirmation. The sync
// engine independently checks size, SHA-256, the encrypted manifest and confirms
// again. The bounded cache is ephemeral and cannot authorize a Drive operation.
const maxCachedRevision = 100 * 1024 ** 2; // the archive limit: the latest revision is always reusable
const revisionKey = (root, id, sha256, size) => JSON.stringify([root, id, sha256, size]);
function keepCiphertext(cache, key, bytes) {
  cache.delete(key);
  cache.set(key, bytes);
  while (cache.size > 1 && (cache.size > 4 || [...cache.values()].reduce((sum, b) => sum + b.byteLength, 0) > 32 * 1024 ** 2))
    cache.delete(cache.keys().next().value);
}

function cachedQaMedia(transport, cache) {
  let confirmed;
  const {drive,service}=transport;
  return {...transport,
    // Keep the ciphertext that was just uploaded, so the next save does not download it again.
    ...(transport.publish && {async publish(reservation, open) {
      let parts;
      const result = await transport.publish(reservation, async () => {
        const reader = (await open()).getReader();
        parts = [];
        return new ReadableStream({
          async pull(controller) {
            const {value, done} = await reader.read();
            if (done) return controller.close();
            parts.push(value.slice());
            controller.enqueue(value);
          },
          cancel(reason) { return reader.cancel(reason); }
        }, {highWaterMark: 0});
      });
      if (parts) {
        const bytes = await new Blob(parts).arrayBuffer();
        if (bytes.byteLength <= maxCachedRevision)
          keepCiphertext(cache, revisionKey(reservation.root, reservation.id, await ScriniumSync.digest(bytes), bytes.byteLength), bytes);
      }
      return result;
    }}),
    drive:{...drive,async confirm(record) {
      confirmed=undefined;
      const ok=await drive.confirm(record);
      if (ok && record.id && record.root && record.sha256) confirmed=record;
      return ok;
    }},
    service:{...service,async media(id,headers,root) {
      if (!confirmed || confirmed.id!==id || confirmed.root!==root || confirmed.size>maxCachedRevision)
        return service.media(id,headers,root);
      const key=revisionKey(root,id,confirmed.sha256,confirmed.size);
      let bytes=cache.get(key);
      if (!bytes) {
        const response=await service.media(id,headers,root);
        bytes=await response.arrayBuffer();
        if (bytes.byteLength===confirmed.size && await ScriniumSync.digest(bytes)===confirmed.sha256)
          keepCiphertext(cache,key,bytes);
      }
      return {arrayBuffer:async()=>bytes.slice(0)};
    }}
  };
}

// Keep drafts in memory, independently of the immutable snapshot sent to the Drive.
function scriniumWebSession({transport, vaultName, includeAttachments, real=false}) {
  if (!vaultName.trim()) throw new Error("Informe o nome do cofre do Obsidian.");
  let files = new Map(), state, busy = false, closed = false;
  let drafts = new Map(), flight = new Map();
  const cache = new Map();
  const active = () => { if (closed) throw new Error("Sessão encerrada."); };
  const decoded = (entry) => entry && new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(entry.bytes);
  const remoteText = path => decoded(files.get(path));
  const sentText = path => flight.has(path) ? flight.get(path).text : remoteText(path);
  const read = path => drafts.has(path) ? drafts.get(path).text : sentText(path);
  const notes = () => [...new Set([...files.keys(), ...flight.keys(), ...drafts.keys()])].filter(path => /\.md$/i.test(path) && read(path) !== null).sort();
  const folders = () => {
    if(!real)return ["20 Notes",""];
    const dirs=new Set(["20 Notes",""]);
    for(const path of [...files.keys(),...drafts.keys(),...flight.keys()]){
      if(obsidianResource(path))continue;
      const parts=path.split("/");parts.pop();
      while(parts.length){dirs.add(parts.join("/"));parts.pop();}
    }
    return [...dirs].filter(dir=>!dir || !files.has(dir)).sort((a,b)=>a==="20 Notes"?-1:b==="20 Notes"?1:a.localeCompare(b));
  };
  const stats=()=>({notes:notes().length,resources:[...files.keys()].filter(obsidianResource).length,
    plugins:new Set([...files.keys()].filter(p=>p.startsWith(".obsidian/plugins/")).map(p=>p.split("/")[2])).size,
    themes:new Set([...files.keys()].filter(p=>p.startsWith(".obsidian/themes/")).map(p=>p.split("/")[2])).size,
    bytes:[...files.values()].reduce((n,f)=>n+f.bytes.length,0)});
  async function entry(text) {
    const bytes = new TextEncoder().encode(text);
    return {bytes,digest:await ScriniumSync.digest(bytes)};
  }
  function setDraft(path,text) {
    const base = drafts.has(path) ? drafts.get(path).base : sentText(path);
    if (text === base) drafts.delete(path);
    else drafts.set(path,{base,text});
  }
  return {
    notes, read, folders, stats,
    // A conflict copy the person has finished with. The deletion travels like any other change.
    discard(path) {
      active();
      if (!state?.id || !path.startsWith("Conflito Scrinium - ") || !notes().includes(path))
        throw new Error("Só uma cópia de conflito pode ser excluída aqui.");
      setDraft(path,null);
    },
    hasPending: () => !!(drafts.size || flight.size),
    head: () => state?.id,
    // Everything not yet confirmed on Drive, for the encrypted copy kept on this device.
    pending() {
      return [...new Set([...flight.keys(), ...drafts.keys()])].map(path => {
        const sent = flight.get(path), later = drafts.get(path);
        return {path, base: sent ? sent.base : later.base, sent: sent?.text, text: (later ?? sent).text};
      });
    },
    // Reapplies text kept on the device. A note that moved on meanwhile is never overwritten:
    // the recovered text goes to a sibling note instead.
    restore(saved) {
      active();
      const recovered = [];
      for (const {path, base, sent, text} of saved) {
        if (typeof path !== "string" || typeof text !== "string" || !/\.md$/i.test(path) || obsidianResource(path)) continue;
        const current = read(path);
        if (current === text) continue;
        let target = path;
        if (current !== base && (sent === undefined || current !== sent)) {
          const cut = path.lastIndexOf("/") + 1, stem = path.slice(cut, -3).slice(0, 180);
          const taken = new Set(notes().map(p => p.normalize("NFC").toLowerCase()));
          for (let n = 1; ; n++) {
            target = path.slice(0, cut) + stem + " (rascunho recuperado" + (n > 1 ? " " + n : "") + ").md";
            if (read(target) === text) { target = null; break; }
            if (!taken.has(target.normalize("NFC").toLowerCase())) break;
          }
          if (target === null) continue;
        }
        setDraft(target, text);
        recovered.push(target);
      }
      return recovered;
    },
    async createNote(title, folder) {
      active();
      if (!state?.id) throw new Error("Abra uma revisão antes de criar notas.");
      if (!folders().includes(folder)) throw new Error("Escolha a pasta da nota.");
      const name = title.trim().normalize("NFC").replace(/\.md$/i, "").trim();
      if (!name || name.length > 160 || /^[.]|[.]$/u.test(name) || /[\u0000-\u001f\u007f/\\:*?"<>|]/u.test(name) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[.]|$)/i.test(name)) {
        throw new Error("Informe um nome válido para o arquivo Markdown.");
      }
      const path = (folder ? folder + "/" : "") + name + ".md";
      if(real && (!selectedPath(path,includeAttachments) || path.length>1024 || path.split("/").some(part=>part.length>240 || /[<>|?*"]/u.test(part))))
        throw new Error("Caminho inválido para a nota.");
      const portablePath = p => p.normalize("NFC").toLowerCase();
      if ([...files.keys(),...drafts.keys(),...flight.keys()].some(existing => portablePath(existing) === portablePath(path)))
        throw new Error("Já existe uma nota com esse nome nesta pasta.");
      setDraft(path,"");
      return path;
    },
    edit(path,text) {
      active();
      if (!notes().includes(path)) throw new Error("Nota indisponível para edição.");
      setDraft(path,text);
    },
    async sync(identity) {
      active();
      if (busy) throw new Error("Sincronização em andamento.");
      busy = true;
      flight = drafts;
      drafts = new Map();
      let committed = false;
      try {
        const recipient = await identityToRecipient(identity);
        // Edits made during an earlier upload retain their original base. If the
        // confirmed remote version diverged meanwhile, preserve it as a conflict.
        const base = new Map(files), local = new Map(files);
        for (const [path, draft] of flight) {
          if (draft.base === undefined) base.delete(path);
          else base.set(path,await entry(draft.base));
          if (draft.text === null) local.delete(path);
          else local.set(path,await entry(draft.text));
        }
        const rebased = await ScriniumSync.reconcile(base,local,files);
        const snapshot = rebased.files;
        const incoming = new Map(snapshot);
        const scoped=cachedQaMedia(transport,cache);
        // Opening the real vault is read-only until a revision is confirmed.
        // Multiple remote heads must be reconciled by the linked Obsidian first.
        if(real && !state?.id)scoped.drive={...scoped.drive,reserve:async()=>{throw Error("Abra e sincronize o cofre no Obsidian antes de editar no Web.");}};
        const result = await ScriniumSync.sync({
          ...scoped, local:snapshot, state, identity, recipient, vaultName, includeAttachments, byFolder:real,
          allowed:real ? path=>obsidianResource(path)||selectedPath(path,includeAttachments) : allowedVaultPath, active, readLocal:() => snapshot,
          openArchive:(entries,manifest) => revisionStream(entries,manifest,recipient),
          async apply(path,bytes) {
            active();
            incoming.set(path,{bytes:new Uint8Array(bytes),digest:await ScriniumSync.digest(bytes)});
          },
          async remove(path) { active(); incoming.delete(path); },
          persist(anchor) { active(); files = incoming; state = anchor; committed = true; }
        });
        return {...result,conflicts:[...new Set([...rebased.conflicts,...result.conflicts])]};
      } finally {
        if (!committed) {
          // Restoring the failed batch must not overwrite edits made during it.
          for (const [path,draft] of flight) {
            const newer = drafts.get(path);
            if (!newer) drafts.set(path,draft);
            else if (newer.text === draft.base) drafts.delete(path);
            else drafts.set(path,{base:draft.base,text:newer.text});
          }
        }
        flight = new Map();
        busy = false;
      }
    },
    close() {
      if (busy) throw new Error("Aguarde a sincronização.");
      closed = true;
      files.clear();
      drafts.clear();
      cache.clear();
      state = undefined;
    }
  };
}
