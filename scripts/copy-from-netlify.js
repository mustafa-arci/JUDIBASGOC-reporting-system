// One-time copy of everything in the Netlify Database into the Vercel (Neon) database.
//
// PowerShell, in this folder:
//   $env:SOURCE_DATABASE_URL = "<Netlify connection string>"   (npx.cmd -y netlify-cli@latest database status --branch production --show-credentials)
//   $env:DATABASE_URL        = "<Neon connection string>"      (Vercel > project > Storage > the database > .env.local tab > DATABASE_URL)
//   npm run copy-from-netlify -- --replace
//
// It copies companies, departments (with their forms), users (same passwords), reports, "done" marks and settings,
// keeping the same ids so @mentions keep working. Logins are not copied: everyone logs in again.
// The Netlify database is only read, never changed.
// If the Vercel database already has users, it refuses unless you add --replace, which first ERASES
// everything in the Vercel database (e.g. a Super Admin created there for testing) and then copies.
const { openPostgres } = require('../db');

const TABLES = [
  ['settings', ['key', 'value']],
  ['companies', ['id', 'name', 'created_at']],
  ['departments', ['id', 'company_id', 'name', 'description', 'fields', 'hidden_from_hr', 'created_at']],
  ['users', ['id', 'name', 'email', 'password_hash', 'role', 'designation', 'company_id', 'department_id', 'active', 'created_at']],
  ['reports', ['id', 'user_id', 'department_id', 'report_date', 'data', 'fields_snapshot', 'created_at', 'updated_at']],
  ['pending_done', ['user_id', 'report_id', 'field_id', 'done_at']],
];

async function copy(srcUrl, dstUrl, { replace = false, log = console.log } = {}) {
  if (!srcUrl) throw new Error('Set SOURCE_DATABASE_URL to the Netlify database connection string first.');
  if (!dstUrl) throw new Error('Set DATABASE_URL to the Vercel (Neon) database connection string first.');
  if (srcUrl === dstUrl) throw new Error('SOURCE_DATABASE_URL and DATABASE_URL are the same database.');
  const src = await openPostgres(srcUrl, { max: 1, managedSchema: true }); // read only
  const dst = await openPostgres(dstUrl, { max: 1 }); // creates the tables if they don't exist yet
  try {
    const srcUsers = (await src.get('SELECT COUNT(*) AS n FROM users')).n;
    if (!srcUsers) throw new Error('The Netlify database has no users: wrong connection string?');
    const existing = (await dst.get('SELECT COUNT(*) AS n FROM users')).n;
    if (existing && !replace) throw new Error(`The Vercel database already has ${existing} user(s). Nothing was copied. Run again with --replace to erase them and copy everything from Netlify.`);

    await dst.exec('BEGIN');
    try {
      if (replace) {
        for (const t of ['pending_done', 'sessions', 'reports', 'users', 'departments', 'companies', 'settings']) await dst.exec(`DELETE FROM ${t}`);
        log(`Vercel database emptied (${existing} user(s) removed).`);
      }
      for (const [table, cols] of TABLES) {
        const rows = await src.all(`SELECT ${cols.join(', ')} FROM ${table}`);
        for (const r of rows) {
          await dst.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`, cols.map((c) => r[c]));
        }
        if (cols[0] === 'id') {
          await dst.exec(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
        }
        log(`${table}: ${rows.length} copied`);
      }
      await dst.exec('COMMIT');
    } catch (e) {
      await dst.exec('ROLLBACK');
      throw e;
    }
  } finally {
    await src.close();
    await dst.close();
  }
  log('Done. Log in on the Vercel portal with the same emails and passwords as on Netlify.');
}

module.exports = { copy };

// Netlify connection string straight from the Netlify CLI (never printed)
function netlifyUrl() {
  const { execSync } = require('child_process');
  console.log('Getting the Netlify database connection from the Netlify CLI (it may ask you to log in)...');
  const out = execSync('npx.cmd -y netlify-cli@latest database status --branch production --show-credentials',
    { cwd: require('path').join(__dirname, '..'), encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  const m = out.match(/postgres(?:ql)?:\/\/[^\s"'`]+/);
  if (!m) throw new Error('Could not find the connection string in the Netlify CLI output. Set SOURCE_DATABASE_URL yourself instead.');
  return m[0];
}

// ask without showing what is typed / pasted
function askHidden(question) {
  const readline = require('readline');
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
    rl._writeToOutput = (s) => { if (s.startsWith(question)) process.stdout.write(question); };
  });
}

if (require.main === module) {
  (async () => {
    const src = process.env.SOURCE_DATABASE_URL || netlifyUrl();
    const dst = process.env.DATABASE_URL || await askHidden('Paste the Vercel/Neon DATABASE_URL (it stays hidden) and press Enter: ');
    await copy(src, dst, { replace: process.argv.includes('--replace') });
  })().catch((e) => { console.error('Copy failed:', e.message); process.exit(1); });
}
