import { DatabaseSync } from 'node:sqlite'
import { errors } from 'oidc-provider'

// Keep short-lived protocol state across Keepit restarts; it is not business data.
export function createOidcAdapter(filename: string) {
  const db = new DatabaseSync(filename)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS oidc (
      model TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, expires INTEGER NOT NULL,
      uid TEXT, user_code TEXT, grant_id TEXT, consumed INTEGER, PRIMARY KEY (model, id)
    );
    CREATE INDEX IF NOT EXISTS oidc_expiry ON oidc(expires);
    CREATE INDEX IF NOT EXISTS oidc_uid ON oidc(model, uid);
    CREATE INDEX IF NOT EXISTS oidc_user_code ON oidc(model, user_code);
    CREATE INDEX IF NOT EXISTS oidc_grant ON oidc(model, grant_id);
  `)
  const now = () => Math.floor(Date.now() / 1000)
  const cleanup = db.prepare('DELETE FROM oidc WHERE expires <= ?')
  const select = (column: 'id' | 'uid' | 'user_code') =>
    db.prepare(`SELECT data, consumed FROM oidc WHERE model = ? AND ${column} = ? AND expires > ?`)
  const byId = select('id')
  const byUid = select('uid')
  const byUserCode = select('user_code')
  const save = db.prepare(`INSERT INTO oidc VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(model, id) DO UPDATE SET data=excluded.data, expires=excluded.expires,
    uid=excluded.uid, user_code=excluded.user_code, grant_id=excluded.grant_id`)
  const consume = db.prepare('UPDATE oidc SET consumed = ? WHERE model = ? AND id = ? AND consumed IS NULL AND expires > ?')
  const remove = db.prepare('DELETE FROM oidc WHERE model = ? AND id = ?')
  const revoke = db.prepare('DELETE FROM oidc WHERE model = ? AND grant_id = ?')
  let nextCleanup = 0
  const read = (statement: typeof byId, model: string, value: string) => {
    const row = statement.get(model, value, now())
    return row && { ...JSON.parse(String(row.data)), ...(row.consumed === null ? {} : { consumed: row.consumed }) }
  }
  return class OidcAdapter {
    private model: string
    constructor(model: string) { this.model = model }

    async upsert(id: string, payload: Record<string, any>, expiresIn?: number) {
      const time = now()
      if (time >= nextCleanup) {
        cleanup.run(time)
        nextCleanup = time + 60
      }
      save.run(this.model, id, JSON.stringify(payload), time + (expiresIn ?? 3600),
        payload.uid ?? null, payload.userCode ?? null, payload.grantId ?? null)
    }

    async find(id: string) { return read(byId, this.model, id) }
    async findByUid(uid: string) { return read(byUid, this.model, uid) }
    async findByUserCode(code: string) { return read(byUserCode, this.model, code) }
    async destroy(id: string) { remove.run(this.model, id) }
    async revokeByGrantId(grantId: string) { revoke.run(this.model, grantId) }
    async consume(id: string) {
      const time = now()
      if (!consume.run(time, this.model, id, time).changes) {
        throw new errors.InvalidGrant('Grant is expired or already used')
      }
    }
  }
}
