// BillShield server-side store v1.2.0 — real persistent storage + auth data.
// Credit: SAQUE. No secrets are ever stored here: cloud credentials live only
// as server environment variables; the Slack webhook URL (a revocable,
// send-only URL) is the one exception and lives in the workspace record.
//
// Backends, chosen at startup (first match wins):
//   1. Postgres  — DATABASE_URL set. Real relational store (tables users,
//      sessions, workspaces). Production path. Provision via the Vercel
//      Marketplace (Neon) — see docs/BACKEND.md. Needs the `pg` package.
//   2. Vercel Blob — BLOB_READ_WRITE_TOKEN set (connect the provisioned
//      `billshield-data` Blob store to the project). One private JSON blob
//      holds the whole database document. Durable on serverless; fine for
//      single-user / small-team scale, not for high concurrency.
//   3. File — default. A JSON file under BILLSHIELD_DATA_DIR (default
//      ./data/billshield.json, or /tmp/billshield-data on Vercel where only
//      /tmp is writable). Real persistence for self-hosted / local runs.
//      On Vercel serverless WITHOUT a Blob/Postgres backend the filesystem is
//      ephemeral — /api/health reports persistence:'ephemeral' in that case
//      so nobody mistakes it for durable storage.
//
// Store shape (all backends): { users:[], sessions:[], workspaces:{userId: ws} }
//   user:      {id, email, name, passwordHash, salt, createdAt}
//   session:   {tokenHash, userId, expiresAt}
//   workspace: {resources, budget, done, profile, connections, scans}
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const emptyDb = () => ({users: [], sessions: [], workspaces: {}});
const clone = o => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- file store
export class FileStore {
  constructor(dir) {
    // On Vercel serverless only /tmp is writable — /var/task is read-only,
    // so the default file dir must be /tmp there (still ephemeral, but it
    // works instead of crashing signup with EROFS).
    this.dir = dir || process.env.BILLSHIELD_DATA_DIR || (process.env.VERCEL ? path.join(os.tmpdir(), 'billshield-data') : path.join(process.cwd(), 'data'));
    this.file = path.join(this.dir, 'billshield.json');
    this.kind = 'file';
    this.ephemeral = !!process.env.VERCEL; // serverless fs does not survive
  }
  async init() { fs.mkdirSync(this.dir, {recursive: true}); }
  async _read() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch { return emptyDb(); }
  }
  async _write(db) { fs.mkdirSync(this.dir, {recursive: true}); fs.writeFileSync(this.file, JSON.stringify(db, null, 2)); }
  async getDb() { return this._read(); }
  async putDb(db) { return this._write(db); }
  info() { return {kind: this.kind, ephemeral: this.ephemeral, location: this.file}; }
}

// ------------------------------------------------------------- postgres store
export class PostgresStore {
  constructor(url) { this.url = url; this.kind = 'postgres'; this.ephemeral = false; this._pool = null; }
  async _poolGet() {
    if (!this._pool) {
      const {Pool} = await import('pg');
      this._pool = new Pool({connectionString: this.url, max: 3});
    }
    return this._pool;
  }
  async init() {
    const pool = await this._poolGet();
    await pool.query(`CREATE TABLE IF NOT EXISTS billshield_users
      (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS billshield_sessions
      (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS billshield_workspaces
      (user_id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  }
  async getDb() {
    const pool = await this._poolGet();
    const [u, s, w] = await Promise.all([
      pool.query('SELECT id, email, name, password_hash AS "passwordHash", salt, created_at AS "createdAt" FROM billshield_users'),
      pool.query('SELECT token_hash AS "tokenHash", user_id AS "userId", expires_at AS "expiresAt" FROM billshield_sessions'),
      pool.query('SELECT user_id AS "userId", data FROM billshield_workspaces'),
    ]);
    const db = emptyDb();
    db.users = u.rows.map(r => ({...r, createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt}));
    db.sessions = s.rows.map(r => ({...r, expiresAt: r.expiresAt instanceof Date ? r.expiresAt.toISOString() : r.expiresAt}));
    for (const row of w.rows) db.workspaces[row.userId] = row.data;
    return db;
  }
  async putDb(db) {
    const pool = await this._poolGet();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const u of db.users) {
        await client.query(
          `INSERT INTO billshield_users (id, email, name, password_hash, salt, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email, name=EXCLUDED.name,
             password_hash=EXCLUDED.password_hash, salt=EXCLUDED.salt`,
          [u.id, u.email, u.name || '', u.passwordHash, u.salt, u.createdAt]);
      }
      await client.query('DELETE FROM billshield_sessions');
      for (const s of db.sessions) {
        await client.query('INSERT INTO billshield_sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
          [s.tokenHash, s.userId, s.expiresAt]);
      }
      for (const [userId, data] of Object.entries(db.workspaces)) {
        await client.query(
          `INSERT INTO billshield_workspaces (user_id, data) VALUES ($1,$2)
           ON CONFLICT (user_id) DO UPDATE SET data=EXCLUDED.data, updated_at=NOW()`,
          [userId, JSON.stringify(data)]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; }
    finally { client.release(); }
  }
  info() { return {kind: this.kind, ephemeral: false, location: 'DATABASE_URL (postgres)'}; }
}

// ---------------------------------------------------------------- blob store
// Uses the Vercel Blob REST API directly (no SDK): PUT the database document
// as a private blob, GET it back with the token. Pathname is fixed so each
// save overwrites the previous document.
export class BlobStore {
  constructor(token) { this.token = token; this.kind = 'blob'; this.ephemeral = false; this.pathname = 'billshield-db.json'; this._url = null; }
  async init() {}
  async _put(db) {
    const res = await fetch(`https://blob.vercel-storage.com/${this.pathname}`, {
      method: 'PUT',
      headers: {authorization: `Bearer ${this.token}`, 'x-api-version': '7', 'content-type': 'application/json'},
      body: JSON.stringify(db),
    });
    if (!res.ok) throw new Error('Blob save failed: HTTP ' + res.status);
    const body = await res.json();
    this._url = body.url;
    return body;
  }
  async _get() {
    // Cold starts forget the blob URL, so list first (prefix match), then fetch.
    const list = await fetch(`https://blob.vercel-storage.com/?prefix=${encodeURIComponent(this.pathname)}&limit=1`, {
      headers: {authorization: `Bearer ${this.token}`},
    });
    if (!list.ok) throw new Error('Blob list failed: HTTP ' + list.status);
    const {blobs = []} = await list.json();
    if (!blobs.length) return emptyDb();
    this._url = blobs[0].url;
    const res = await fetch(blobs[0].url, {headers: {authorization: `Bearer ${this.token}`}});
    if (res.status === 404) return emptyDb();
    if (!res.ok) throw new Error('Blob load failed: HTTP ' + res.status);
    return res.json();
  }
  async getDb() { try { return await this._get(); } catch { return emptyDb(); } }
  async putDb(db) { return this._put(db); }
  info() { return {kind: this.kind, ephemeral: false, location: 'Vercel Blob store (billshield-data)'}; }
}

// ------------------------------------------------------------ store factory
export function createStore() {
  if (process.env.DATABASE_URL) return new PostgresStore(process.env.DATABASE_URL);
  if (process.env.BLOB_READ_WRITE_TOKEN) return new BlobStore(process.env.BLOB_READ_WRITE_TOKEN);
  return new FileStore();
}

// ------------------------------------------------- data-access helpers (shared)
export function emptyWorkspace() {
  return {resources: [], budget: 0, done: {}, profile: {}, connections: {}, scans: []};
}
export function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }

export class Store {
  constructor(backend) { this.backend = backend; this._init = null; }
  async init() { if (!this._init) this._init = this.backend.init().catch(e => { this._init = null; throw e; }); return this._init; }
  info() { const i = this.backend.info(); return {...i, auth: true}; }
  async _load() { await this.init(); return this.backend.getDb(); }
  async _save(db) { await this.backend.putDb(db); }

  async findUserByEmail(email) {
    const db = await this._load();
    return db.users.find(u => u.email.toLowerCase() === String(email).toLowerCase()) || null;
  }
  async findUserById(id) { const db = await this._load(); return db.users.find(u => u.id === id) || null; }
  async createUser(user) { const db = await this._load(); db.users.push(clone(user)); await this._save(db); return user; }
  async userCount() { const db = await this._load(); return db.users.length; }

  async createSession(session) { const db = await this._load(); db.sessions.push(clone(session)); await this._save(db); }
  async findSession(tokenHash) {
    const db = await this._load();
    const s = db.sessions.find(x => x.tokenHash === tokenHash) || null;
    if (s && new Date(s.expiresAt).getTime() < Date.now()) { await this.deleteSession(tokenHash); return null; }
    return s;
  }
  async deleteSession(tokenHash) { const db = await this._load(); db.sessions = db.sessions.filter(x => x.tokenHash !== tokenHash); await this._save(db); }

  async getWorkspace(userId) {
    const db = await this._load();
    return db.workspaces[userId] ? clone(db.workspaces[userId]) : emptyWorkspace();
  }
  async saveWorkspace(userId, ws) {
    const db = await this._load();
    db.workspaces[userId] = clone(ws);
    await this._save(db);
    return clone(ws);
  }
}

let _store = null;
export function getStore() { if (!_store) _store = new Store(createStore()); return _store; }
export function _resetStoreForTests() { _store = null; }
