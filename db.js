// Database layer: the same async API on top of either
//   - Netlify Database (online): found automatically on Netlify (NETLIFY_DB_URL). Its tables come from the
//                                migration files in netlify/database/migrations, which Netlify applies on deploy.
//   - Any other Postgres:        set DATABASE_URL (e.g. a Neon connection string); tables are created on start
//   - SQLite    (local):         used when no database URL is set; file = data/portal.db
//   - PGlite    (tests only):    DATABASE_URL=pglite:  (in-memory Postgres)
// Queries are written once with "?" placeholders; for Postgres they become $1, $2, ...
//
//   await db.all(sql, [args])  -> rows
//   await db.get(sql, [args])  -> first row or undefined
//   await db.run(sql, [args])  -> { changes }
// Inserts that need the new id use "... RETURNING id" with db.get().

const path = require('path');
const fs = require('fs');

const ROLE_CHECK = "role IN ('super_admin','director','asst_director','management','hr','team_lead','employee','observer')";

// timestamps are stored as UTC text "YYYY-MM-DD HH:MM:SS" in both databases
const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const isUniqueError = (e) => !!e && (e.code === '23505' || /UNIQUE constraint|duplicate key/i.test(String(e.message)));
const toPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
const clean = (args = []) => args.map((a) => (a === undefined ? null : a));

const PG_NOW = "to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')";
const PG_SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS companies (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${PG_NOW}
  );
  CREATE UNIQUE INDEX IF NOT EXISTS companies_name_uq ON companies (lower(name));
  CREATE TABLE IF NOT EXISTS departments (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    fields TEXT NOT NULL DEFAULT '[]',
    hidden_from_hr INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ${PG_NOW}
  );
  CREATE UNIQUE INDEX IF NOT EXISTS departments_name_uq ON departments (company_id, lower(name));
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (${ROLE_CHECK}),
    company_id INTEGER REFERENCES companies(id),
    department_id INTEGER REFERENCES departments(id),
    active INTEGER NOT NULL DEFAULT 1,
    designation TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ${PG_NOW}
  );
  CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (lower(email));
  CREATE TABLE IF NOT EXISTS reports (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id INTEGER NOT NULL REFERENCES departments(id),
    report_date TEXT NOT NULL,
    data TEXT NOT NULL,
    fields_snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${PG_NOW},
    updated_at TEXT NOT NULL DEFAULT ${PG_NOW},
    UNIQUE (user_id, report_date)
  );
  CREATE INDEX IF NOT EXISTS idx_reports_dept_date ON reports (department_id, report_date);
  CREATE INDEX IF NOT EXISTS idx_reports_date ON reports (report_date);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pending_done (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    field_id TEXT NOT NULL,
    done_at TEXT NOT NULL DEFAULT ${PG_NOW},
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, report_id, field_id)
  );
  -- sign-ins, failed sign-ins and sign-outs (kept 180 days)
  -- "what was done" note on finished pending tasks (added later; harmless when already there)
  ALTER TABLE pending_done ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';
  CREATE TABLE IF NOT EXISTS login_events (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT ${PG_NOW},
    ip TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_login_events_at ON login_events (at);
  CREATE INDEX IF NOT EXISTS idx_login_events_user ON login_events (user_id, at);
  CREATE TABLE IF NOT EXISTS user_presence (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen TEXT NOT NULL
  );
  -- databases made before the hidden "observer" role: widen the allowed roles (runs only once)
  DO $roles$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check' AND pg_get_constraintdef(oid) LIKE '%observer%') THEN
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (${ROLE_CHECK});
    END IF;
  END $roles$;
`;

const SQLITE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT DEFAULT '',
    fields TEXT NOT NULL DEFAULT '[]',
    hidden_from_hr INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, name)
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (${ROLE_CHECK}),
    company_id INTEGER REFERENCES companies(id),
    department_id INTEGER REFERENCES departments(id),
    active INTEGER NOT NULL DEFAULT 1,
    designation TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id INTEGER NOT NULL REFERENCES departments(id),
    report_date TEXT NOT NULL,
    data TEXT NOT NULL,
    fields_snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, report_date)
  );
  CREATE INDEX IF NOT EXISTS idx_reports_dept_date ON reports(department_id, report_date);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pending_done (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    field_id TEXT NOT NULL,
    done_at TEXT NOT NULL DEFAULT (datetime('now')),
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, report_id, field_id)
  );
  CREATE TABLE IF NOT EXISTS login_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    ip TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_login_events_at ON login_events(at);
  CREATE INDEX IF NOT EXISTS idx_login_events_user ON login_events(user_id, at);
  CREATE TABLE IF NOT EXISTS user_presence (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen TEXT NOT NULL
  );
`;

// ---------- Postgres (real server via "pg", or in-memory PGlite for tests) ----------
async function openPostgres(url, opts = {}) {
  const int8 = (v) => (v === null ? null : parseInt(v, 10)); // COUNT(*) etc. come back as numbers, not strings
  let q, exec, close;
  if (url.startsWith('pglite:')) {
    const testOnlyPackage = '@electric-sql/pglite'; // a variable, so Netlify's bundler doesn't try to include it
    const { PGlite } = await import(testOnlyPackage);
    const dir = url.slice('pglite:'.length);
    const pg = dir ? new PGlite(dir, { parsers: { 20: int8 } }) : new PGlite({ parsers: { 20: int8 } });
    q = async (sql, args) => { const r = await pg.query(toPg(sql), clean(args)); return { rows: r.rows, changes: r.affectedRows || 0 }; };
    exec = (sql) => pg.exec(sql);
    close = () => pg.close();
  } else {
    const { Pool, types } = require('pg');
    types.setTypeParser(20, int8);
    const pool = new Pool({ connectionString: url, max: opts.max || 3, idleTimeoutMillis: 10000 });
    q = async (sql, args) => { const r = await pool.query(toPg(sql), clean(args)); return { rows: r.rows, changes: r.rowCount || 0 }; };
    exec = (sql) => pool.query(sql);
    close = () => pool.end();
  }
  // Netlify Database: tables are created by the deploy's migrations, never at runtime
  if (!opts.managedSchema) await exec(PG_SCHEMA);
  return {
    dialect: 'postgres',
    all: async (sql, args) => (await q(sql, args)).rows,
    get: async (sql, args) => (await q(sql, args)).rows[0],
    run: async (sql, args) => ({ changes: (await q(sql, args)).changes }),
    exec, close,
  };
}

// ---------- SQLite (local file, the original setup) ----------
function openSqlite() {
  const { DatabaseSync } = require('node:sqlite');
  const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'portal.db'));
  db.exec('PRAGMA journal_mode = WAL;');
  migrateSqlite(db);
  db.exec(SQLITE_SCHEMA);
  // later additions to existing local databases (online, these come from netlify/database/migrations)
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('designation')) db.exec("ALTER TABLE users ADD COLUMN designation TEXT NOT NULL DEFAULT ''");
  const doneCols = db.prepare('PRAGMA table_info(pending_done)').all().map((c) => c.name);
  if (!doneCols.includes('note')) db.exec("ALTER TABLE pending_done ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  const deptCols = db.prepare('PRAGMA table_info(departments)').all().map((c) => c.name);
  if (!deptCols.includes('hidden_from_hr')) {
    db.exec('ALTER TABLE departments ADD COLUMN hidden_from_hr INTEGER NOT NULL DEFAULT 0');
    db.exec("UPDATE departments SET hidden_from_hr = 1 WHERE lower(name) LIKE '%financ%'"); // Finance starts hidden from HR
  }
  // once: leadership departments are hidden from HR too (same as the online migration ..._hide_leadership_departments_from_hr)
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'hr_hides_leadership_depts'").get()) {
    db.exec(`UPDATE departments SET hidden_from_hr = 1
      WHERE lower(name) LIKE '%director%' OR lower(name) LIKE '%c-d%' OR lower(name) LIKE '%managemental%'`);
    db.exec("INSERT INTO settings (key, value) VALUES ('hr_hides_leadership_depts', '1')");
  }
  // once: HR may see C-D & Managemental departments after all (same as online migration ..._show_cd_departments_to_hr)
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'hr_shows_cd_depts'").get()) {
    db.exec(`UPDATE departments SET hidden_from_hr = 0
      WHERE (lower(name) LIKE '%c-d%' OR lower(name) LIKE '%managemental%')
        AND lower(name) NOT LIKE '%director%' AND lower(name) NOT LIKE '%financ%'`);
    db.exec("INSERT INTO settings (key, value) VALUES ('hr_shows_cd_depts', '1')");
  }
  db.exec('PRAGMA foreign_keys = ON;');
  return {
    dialect: 'sqlite',
    all: async (sql, args) => db.prepare(sql).all(...clean(args)),
    get: async (sql, args) => db.prepare(sql).get(...clean(args)),
    run: async (sql, args) => ({ changes: Number(db.prepare(sql).run(...clean(args)).changes) }),
    exec: async (sql) => db.exec(sql),
    close: async () => db.close(),
    raw: db,
  };
}
// upgrades for SQLite files made by earlier versions of the portal
function migrateSqlite(db) {
  const columns = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (columns('departments').length && !columns('departments').includes('company_id')) {
    console.log('Upgrading database to multi-company version...');
    db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON; BEGIN;');
    try {
      db.exec('ALTER TABLE departments RENAME TO departments_v1; ALTER TABLE users RENAME TO users_v1;');
      db.exec(SQLITE_SCHEMA);
      const row = db.prepare("SELECT value FROM settings WHERE key = 'company_name'").get();
      const cid = Number(db.prepare('INSERT INTO companies (name) VALUES (?)').run((row && row.value) || 'My Company').lastInsertRowid);
      db.prepare('INSERT INTO departments (id, company_id, name, description, fields, created_at) SELECT id, ?, name, description, fields, created_at FROM departments_v1').run(cid);
      db.prepare(`INSERT INTO users (id, name, email, password_hash, role, company_id, department_id, active, created_at)
        SELECT u.id, u.name, u.email, u.password_hash,
          CASE WHEN u.role = 'admin' THEN 'super_admin' WHEN u.role = 'lead' THEN 'team_lead'
               WHEN d.can_view_all = 1 THEN 'hr' ELSE 'employee' END,
          CASE WHEN u.role = 'admin' THEN NULL ELSE ? END,
          CASE WHEN u.role = 'admin' THEN NULL ELSE u.department_id END,
          u.active, u.created_at
        FROM users_v1 u LEFT JOIN departments_v1 d ON d.id = u.department_id`).run(cid);
      db.exec('DROP TABLE users_v1; DROP TABLE departments_v1; COMMIT;');
    } catch (e) { db.exec('ROLLBACK;'); throw e; }
    db.exec('PRAGMA legacy_alter_table = OFF;');
  }
  const usersSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() || {}).sql || '';
  if (usersSql && !usersSql.includes("'observer'")) {
    console.log('Upgrading database: adding new roles...');
    const keep = columns('users').filter((c) => ['id', 'name', 'email', 'password_hash', 'role', 'company_id', 'department_id', 'active', 'designation', 'created_at'].includes(c)).join(', ');
    db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON; BEGIN;');
    try {
      db.exec('ALTER TABLE users RENAME TO users_old;');
      db.exec(SQLITE_SCHEMA);
      db.exec(`INSERT INTO users (${keep}) SELECT ${keep} FROM users_old;
        DROP TABLE users_old; COMMIT;`);
    } catch (e) { db.exec('ROLLBACK;'); throw e; }
    db.exec('PRAGMA legacy_alter_table = OFF;');
  }
}

// Which database to use, in order: Netlify Database, then DATABASE_URL, then the local SQLite file.
async function pickDatabase() {
  if (process.env.NETLIFY_DB_URL) return { url: process.env.NETLIFY_DB_URL, managedSchema: true };
  const onNetlify = process.env.PORTAL_ON_NETLIFY === '1' || !!(process.env.NETLIFY || process.env.NETLIFY_DEV || process.env.SITE_ID);
  if (onNetlify) {
    try {
      const { getConnectionString } = await import('@netlify/database');
      const url = getConnectionString();
      if (url) return { url, managedSchema: true };
    } catch (e) { /* not set up on this site: fall through */ }
  }
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.NETLIFY_DATABASE_URL || '';
  if (url) return { url, managedSchema: false };
  if (onNetlify) throw new Error('No database found on Netlify. Make sure @netlify/database is installed and the site has been deployed.');
  if (process.env.PORTAL_ON_VERCEL === '1' || process.env.VERCEL) throw new Error('No database found on Vercel. Add a Postgres database (Neon) to the project in Vercel > Storage, then redeploy.');
  return null; // local SQLite
}

// one shared connection per process (a warm Netlify function reuses it)
let opening = null;
function openDb() {
  if (!opening) {
    opening = pickDatabase()
      .then((pick) => (pick ? openPostgres(pick.url, { managedSchema: pick.managedSchema }) : openSqlite()))
      .catch((e) => { opening = null; throw e; });
  }
  return opening;
}

module.exports = { openDb, nowUtc, isUniqueError, PG_SCHEMA, openPostgres };
