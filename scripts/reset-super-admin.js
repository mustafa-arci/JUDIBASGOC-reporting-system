// One-time Super Admin password reset on the live site.
//   npm run reset-super-admin -- --to https://judibasgoc-reporting-system.vercel.app --token <one-time reset token>
// Shows the Super Admin login email(s), then asks for a new password (hidden while you type).
// Works only while RESET_TOKEN_SHA256 is set in the site's settings (Vercel > Settings > Environment Variables).
const readline = require('readline');

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
    if (hidden) rl._writeToOutput = (s) => { if (s.startsWith(question)) process.stdout.write(question); };
  });
}

(async () => {
  const to = (arg('--to') || '').replace(/\/$/, '');
  if (!to) throw new Error('Add --to <site address>.');
  const call = async (body) => {
    const r = await fetch(`${to}/api/admin/reset-super`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-reset-token': arg('--token') || '' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `The site answered ${r.status}`);
    return j;
  };
  const { super_admins: admins } = await call({});
  if (!admins.length) throw new Error('There is no Super Admin on the site.');
  console.log('\nSuper Admin login(s) on the site:');
  admins.forEach((a, i) => console.log(`  ${i + 1}. ${a.name}  -  login ID (email): ${a.email}`));
  let pick = admins[0];
  if (admins.length > 1) pick = admins[Number(await ask(`Which one to reset (1-${admins.length})? `)) - 1] || admins[0];
  for (;;) {
    const p1 = await ask(`New password for ${pick.email} (at least 8 characters, hidden): `, true);
    const p2 = await ask('Type it again: ', true);
    if (p1.length < 8) { console.log('Too short, try again.'); continue; }
    if (p1 !== p2) { console.log("They don't match, try again."); continue; }
    const r = await call({ email: pick.email, password: p1 });
    console.log(`\nDone. Log in at ${to} with:\n  Login ID: ${r.email}\n  Password: the one you just typed`);
    break;
  }
})().catch((e) => { console.error('Reset failed:', e.message); process.exit(1); });
