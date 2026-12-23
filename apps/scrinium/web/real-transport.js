// Adaptive transport for the real vault: one multipart request for small
// revisions, resumable 4 MiB chunks for larger revisions. Never sends plaintext.
async function publishHorologiarius(drive, service, reservation, openStream, active=()=>{}, progress=()=>{}) {
  const bound = 5 * 1024 ** 2;
  const reader = (await openStream()).getReader();
  const buffered = [];
  let size=0, done=false;
  const name=backupName();
  try {
    while (size<=bound) {
      active();
      const part=await reader.read();
      if(part.done){done=true;break;}
      size+=part.value.byteLength;
      buffered.push(part.value);
    }
    const root=await drive.root();
    if(root.id!==reservation.root) throw Error("A pasta do cofre mudou durante o envio.");
    let receipt;
    const draft={...reservation,name};
    const ready=(size,sha256)=>{receipt={...draft,size,sha256}};
    const confirmed=async()=>!!receipt && await drive.confirm(receipt);
    try {
      if (done && size<=bound) {
        const media=new Blob(buffered);
        ready(size,await ScriniumSync.digest(await media.arrayBuffer()));
        const metadata={id:draft.id,name,parents:[draft.root],mimeType:"application/octet-stream",
          appProperties:{rheaObsidian:draft.id,...draft.sync}};
        const boundary=crypto.randomUUID();
        const body=new Blob(["--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
          JSON.stringify(metadata),"\r\n--"+boundary+"\r\nContent-Type: application/octet-stream\r\n\r\n",
          media,"\r\n--"+boundary+"--\r\n"]);
        await service.call("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",{
          method:"POST",headers:{"Content-Type":"multipart/related; boundary="+boundary},body
        });
      } else {
        const continuation=new ReadableStream({
          async pull(controller) {
            try {
              active();
              if(buffered.length) {controller.enqueue(buffered.shift());return;}
              const part=await reader.read();
              if(part.done)controller.close();
              else controller.enqueue(part.value);
            } catch(error) {controller.error(error);}
          },
          cancel(){return reader.cancel().catch(()=>{});}
        });
        await drive.send(draft,()=>continuation,ready,progress,active);
      }
    } catch(error) {
      if(!await confirmed().catch(()=>false)) throw error;
      return receipt;
    }
    if(!await confirmed()) throw Error("O Drive ainda não confirmou a revisão.");
    return receipt;
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
