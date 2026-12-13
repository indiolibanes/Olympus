// Local preview of the existing resumable endpoints. Requests never leave the tab.
export function previewDrive(): typeof fetch {
  const owner = 'synthetic-' + crypto.randomUUID();
  const account = 'synthetic-drive';
  const entries = new Map<string, { id: string; name: string; mimeType: string; parent: string; size?: number }>();
  const pending = new Map<string, { id: string; name: string; mimeType: string; parent: string; size: number; offset: number }>();
  return async (input, init) => {
    const url = new URL(String(input), location.origin);
    const action = url.pathname.split('/').at(-1);
    const reply = (body: unknown) => Response.json(body);
    if (action === 'status') return reply({ queueOwner: owner, accountId: account });
    const headers = new Headers(init?.headers);
    if (headers.get('X-Rhea-Account') !== account) return new Response(null, { status: 401 });
    if (action === 'bootstrap') return reply({ folderId: 'workspace' });
    if (action === 'files') return reply({
      page: '', files: [...entries.values()].filter(file => file.parent === url.searchParams.get('id')),
    });
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (action === 'folder') {
      const file = { id: body.uploadId, name: body.name, parent: body.parent, mimeType: 'application/vnd.google-apps.folder' };
      entries.set(file.id, file);
      return reply({ file });
    }
    if (action === 'reserve') {
      const project = entries.get(body.parent);
      const archive = project && entries.get(project.parent);
      if (!project || archive?.name !== 'Assets' || archive.parent !== 'workspace')
        return Response.json({ error: 'Destino de teste fora de Assets / projeto.' }, { status: 400 });
      const id = crypto.randomUUID();
      pending.set(id, { ...body, id, offset: 0 });
      return reply({ reservation: id });
    }
    if (action === 'start') return reply({ ticket: headers.get('X-Rhea-Reservation'), chunkSize: 1024 ** 2 });
    if (action === 'chunk') {
      const id = headers.get('X-Rhea-Upload') ?? '';
      const record = pending.get(id);
      if (!record) return Response.json({ code: 'expired_upload' }, { status: 409 });
      const bytes = init?.body instanceof Blob ? init.body.size : 0;
      record.offset += bytes;
      if (record.offset === record.size) {
        entries.set(id, record);
        return reply({ file: record });
      }
      return reply({ offset: record.offset });
    }
    return new Response(null, { status: 405 });
  };
}
