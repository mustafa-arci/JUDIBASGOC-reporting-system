// One-time copy of everything in the Netlify Database into the Vercel (Neon) database.
//
// Easiest (PowerShell, in this folder; needs `npx.cmd -y netlify-cli@latest login` first):
//   npm run copy-from-netlify -- --to https://judibasgoc-reporting-system.vercel.app --token <one-time import token>
//   Reads the Netlify database (connection from the Netlify CLI, never printed) and sends the data to the
//   Vercel site's one-time import door (/api/admin/import), which only works while IMPORT_TOKEN_SHA256 is set on Vercel.
//
// Direct (both connection strings):
//   $env:SOURCE_DATABASE_URL = "<Netlify>"; $env:DATABASE_URL = "<Neon>"; npm run copy-from-netlify -- --replace
//
// Copies companies, departments (with their forms), users (same passwords), reports, "done" marks and settings,
// keeping the same ids so @mentions keep working. Logins are not copied: everyone logs in again.
// The Netlify database is only read, never changed. Replacing ERASES what is in the Vercel database first.
const { openPostgres } = require('../db');

const TABLES = [
  ['settings', ['key', 'value']],
  ['companies', ['id', 'name', 'created_at']],
  ['departments', ['id', 'company_id', 'name', 'description', 'fields', 'hidden_from_hr', 'created_at']],
  ['users', ['id', 'name', 'email', 'password_hash', 'role', 'designation', 'company_id', 'department_id', 'active', 'created_at']],
  ['reports', ['id', 'user_id', 'department_id', 'report_date', 'data', 'fields_snapshot', 'created_at', 'updated_at']],
  ['pending_done', ['user_id', 'report_id', 'field_id', 'done_at']],
];

// every table's rows: { companies: [...], ... }
async function readAll(db) {
  const data = {};
  for (const [table, cols] of TABLES) data[table] = await db.all(`SELECT ${cols.join(', ')} FROM ${table}`);
  return data;
}

// write the rows into db (one connection), in one transaction. replace=true empties it first.
async function writeAll(dst, data, { replace = false, log = console.log } = {}) {
  if (!data || !Array.isArray(data.users) || !data.users.length) throw new Error('No users in the data to copy.');
  const existing = (await dst.get('SELECT COUNT(*) AS n FROM users')).n;
  if (existing && !replace) throw new Error(`The Vercel database already has ${existing} user(s). Nothing was copied. Run again with --replace to erase them and copy everything from Netlify.`);
  const counts = {};
  await dst.exec('BEGIN');
  try {
    if (replace) {
      for (const t of ['pending_done', 'sessions', 'reports', 'users', 'departments', 'companies', 'settings']) await dst.exec(`DELETE FROM ${t}`);
      log(`Vercel database emptied (${existing} user(s) removed).`);
    }
    for (const [table, cols] of TABLES) {
      const rows = Array.isArray(data[table]) ? data[table] : [];
      for (const r of rows) {
        await dst.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`, cols.map((c) => (r[c] === undefined ? null : r[c])));
      }
      if (cols[0] === 'id') {
        await dst.exec(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
      }
      counts[table] = rows.length;
      log(`${table}: ${rows.length} copied`);
    }
    await dst.exec('COMMIT');
  } catch (e) {
    await dst.exec('ROLLBACK');
    throw e;
  }
  return counts;
}

async function copy(srcUrl, dstUrl, { replace = false, log = console.log } = {}) {
  if (!srcUrl) throw new Error('Set SOURCE_DATABASE_URL to the Netlify database connection string first.');
  if (!dstUrl) throw new Error('Set DATABASE_URL to the Vercel (Neon) database connection string first.');
  if (srcUrl === dstUrl) throw new Error('SOURCE_DATABASE_URL and DATABASE_URL are the same database.');
  const src = await openPostgres(srcUrl, { max: 1, managedSchema: true }); // read only
  let data;
  try { data = await readAll(src); } finally { await src.close(); }
  const dst = await openPostgres(dstUrl, { max: 1 }); // creates the tables if they don't exist yet
  try { await writeAll(dst, data, { replace, log }); } finally { await dst.close(); }
  log('Done. Log in on the Vercel portal with the same emails and passwords as on Netlify.');
}

module.exports = { copy, readAll, writeAll, TABLES };

// Netlify connection string straight from the Netlify CLI (never printed)
function netlifyUrl() {
  const { execSync } = require('child_process');
  console.log('Getting the Netlify database connection from the Netlify CLI...');
  const out = execSync('npx.cmd -y netlify-cli@latest database status --branch production --show-credentials',
    { cwd: require('path').join(__dirname, '..'), encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  const m = out.match(/postgres(?:ql)?:\/\/[^\s"'`]+/);
  if (!m) throw new Error('Could not find the connection string in the Netlify CLI output. Run `npx.cmd -y netlify-cli@latest login` first.');
  return m[0];
}

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

if (require.main === module) {
  (async () => {
    const srcUrl = process.env.SOURCE_DATABASE_URL || netlifyUrl();
    const to = arg('--to');
    if (to) {
      const src = await openPostgres(srcUrl, { max: 1, managedSchema: true });
      let data;
      try { data = await readAll(src); } finally { await src.close(); }
      console.log(`Read from Netlify: ${TABLES.map(([t]) => `${data[t].length} ${t}`).join(', ')}. Sending to ${to} ...`);
      const r = await fetch(`${to.replace(/\/$/, '')}/api/admin/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-import-token': arg('--token') || '' },
        body: JSON.stringify(data),
      });
      const body = await r.text();
      if (!r.ok) throw new Error(`The Vercel site answered ${r.status}: ${body}`);
      console.log(`Vercel: ${body}`);
      console.log('Done. Log in on the Vercel portal with the same emails and passwords as on Netlify.');
      return;
    }
    await copy(srcUrl, process.env.DATABASE_URL, { replace: process.argv.includes('--replace') });
  })().catch((e) => { console.error('Copy failed:', e.message); process.exit(1); });
}
