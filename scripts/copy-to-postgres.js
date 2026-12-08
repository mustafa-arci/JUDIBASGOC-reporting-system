// One-time copy of everything in the local SQLite file (data/portal.db) into the online Postgres database.
//
//   PowerShell:  $env:DATABASE_URL = "postgresql://...your Neon connection string..."; npm run copy-to-online
//
// It copies companies, departments, users (with their passwords), reports, "done" marks and settings,
// keeping the same ids so links and @mentions keep working. Logins are not copied: everyone logs in again.
// It refuses to run if the online database already has users (so it can't overwrite anything), unless you add --force.
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { openPostgres } = require('../db');

async function main() {
  const url = process.env.DATABASE_URL || process.env.NETLIFY_DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL to your Neon / Netlify DB connection string first.');
  const file = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'portal.db');
  if (!fs.existsSync(file)) throw new Error(`No local database found at ${file}`);

  // open the local file read-only (any upgrades were already applied when the portal last ran)
  const src = new DatabaseSync(file, { readOnly: true });
  const pg = await openPostgres(url, { max: 1 }); // one connection, so the copy runs as a single transaction; creates the tables if needed

  const existing = (await pg.get('SELECT COUNT(*) AS n FROM users')).n;
  if (existing && !process.argv.includes('--force')) {
    throw new Error(`The online database already has ${existing} user(s). Nothing was copied. (Use --force to copy anyway.)`);
  }

  const tables = [
    ['settings', ['key', 'value']],
    ['companies', ['id', 'name', 'created_at']],
    ['departments', ['id', 'company_id', 'name', 'description', 'fields', 'created_at']],
    ['users', ['id', 'name', 'email', 'password_hash', 'role', 'company_id', 'department_id', 'active', 'created_at']],
    ['reports', ['id', 'user_id', 'department_id', 'report_date', 'data', 'fields_snapshot', 'created_at', 'updated_at']],
    ['pending_done', ['user_id', 'report_id', 'field_id', 'done_at']],
  ];
  await pg.exec('BEGIN');
  try {
    for (const [table, cols] of tables) {
      const rows = src.prepare(`SELECT ${cols.join(', ')} FROM ${table}`).all();
      for (const r of rows) {
        await pg.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`, cols.map((c) => r[c]));
      }
      if (cols[0] === 'id') {
        // next new id continues after the copied ones
        await pg.exec(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
      }
      console.log(`${table}: ${rows.length} copied`);
    }
    await pg.exec('COMMIT');
  } catch (e) {
    await pg.exec('ROLLBACK');
    throw e;
  }
  await pg.close();
  console.log('Done. You can now log in on the online portal with the same emails and passwords.');
}

main().catch((e) => { console.error('Copy failed:', e.message); process.exit(1); });
