export class AssetDeliveryError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const leaseSeconds = 300;
const lost = () => new AssetDeliveryError(409, 'A tentativa de envio expirou. Reenvie o mesmo evento.', 'asset_lease_lost');

export async function withAssetJournal(db, owner, run) {
  const token = crypto.randomUUID();
  const statement = (sql, ...args) => db.prepare(sql).bind(...args);
  const claimed = await statement(`INSERT INTO rhea_asset_leases (owner, token, expires)
    VALUES (?, ?, unixepoch() + ?)
    ON CONFLICT(owner) DO UPDATE SET token=excluded.token, expires=excluded.expires
      WHERE rhea_asset_leases.expires <= unixepoch()
    RETURNING token`, owner, token, leaseSeconds).first();
  if (!claimed) throw new AssetDeliveryError(409, 'Já há um envio de assets em processamento nesta conta.', 'asset_busy');

  const current = 'EXISTS (SELECT 1 FROM rhea_asset_leases WHERE owner=? AND token=? AND expires>unixepoch())';
  async function assertLease() {
    if (!(await statement('SELECT 1 AS active WHERE ' + current, owner, token).first())) throw lost();
  }

  try {
    return await run({
      assertLease,
      async get(key, id) {
        if (key !== owner) throw lost();
        const row = await statement('SELECT payload FROM rhea_asset_receipts WHERE owner=? AND artifact=?', owner, id).first();
        return row ? JSON.parse(row.payload) : undefined;
      },
      async put(receipt) {
        if (receipt.owner !== owner) throw lost();
        const stored = await statement(`INSERT INTO rhea_asset_receipts (owner, artifact, payload, updated)
          SELECT ?, ?, ?, unixepoch() WHERE ${current}
          ON CONFLICT(owner, artifact) DO UPDATE SET payload=excluded.payload, updated=excluded.updated
          RETURNING artifact`, owner, receipt.id, JSON.stringify(receipt), owner, token).first();
        if (!stored) throw lost();
      },
    });
  } finally {
    // A stale request must not release a replacement lease.
    await statement('DELETE FROM rhea_asset_leases WHERE owner=? AND token=?', owner, token).run().catch(() => {});
  }
}
