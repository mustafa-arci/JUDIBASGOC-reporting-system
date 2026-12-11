// Multi-company Daily Report Portal - the web app (API + static files).
// Used by server.js (run on your own PC/server) and netlify/functions/api.js (Netlify).
// Flow: Company -> Department -> Report
// Roles:
//   super_admin   - manages everything (companies, departments, forms, users). Does not submit reports.
//   director      - views every report in the software. Submits own report.
//   asst_director - same as director.
//   management    - C-D & Management (CEO, Manager, Executives of ONE company): views every report of their own company.
//   hr            - views all reports of their company, EXCEPT director / asst director / management reports.
//   team_lead     - views their own department's reports (not leadership's).
//   employee      - submits and views own reports.
//   observer      - "Secret Viewer": views every report, read-only, submits nothing. Only the Super Admin can add,
//                   see or edit them; they never appear in team lists, @tag lists or anywhere else for other people.

const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { openDb, nowUtc, isUniqueError } = require('./db');
const { sendReportPdf, sendReportsPdf, sendQuestionsPdf, fmtDate } = require('./pdf');

const ROLES = ['super_admin', 'director', 'asst_director', 'management', 'hr', 'team_lead', 'employee', 'observer'];
const SECRET_ROLES = ['observer']; // invisible to everyone except the Super Admin
const NO_REPORT_ROLES = ['super_admin', 'observer']; // don't belong to a department and don't submit reports
const LEADERSHIP = ['director', 'asst_director']; // see every company
const HIDDEN_FROM_STAFF = ['director', 'asst_director', 'management']; // reports team leads can't see
const HIDDEN_FROM_HR = ['director', 'asst_director']; // reports HR can't see (HR does see C-D & Management)
const FIELD_TYPES = ['section', 'text', 'textarea', 'number', 'date', 'time', 'select', 'checkboxes', 'yesno', 'rating'];
const SESSION_DAYS = 14;
// "today" is the date in this time zone (Netlify's servers run on UTC)
const TIME_ZONE = process.env.APP_TIMEZONE || 'Asia/Karachi';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

let db; // set by the first request (see ensureDb)

// One-time code needed to create the first Super Admin on the public (Netlify / Vercel) site. Only the fingerprint is stored.
const ONLINE_SETUP_CODE_SHA256 = '8b86374ecc1b629549dbddd4ac8f69cbc7d0c352784e0d4759295d694daa3e50';
const isOnline = () => process.env.PORTAL_ON_NETLIFY === '1' || process.env.PORTAL_ON_VERCEL === '1' || !!process.env.VERCEL;
const setupCodeRequired = () => isOnline() && process.env.ALLOW_ONLINE_SETUP !== '1';

// ---------- helpers ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return known.length === test.length && crypto.timingSafeEqual(known, test);
}
const localDate = (d = new Date()) => dayFormat.format(d); // YYYY-MM-DD
function shiftDate(iso, n) { // pure calendar arithmetic, no time zones involved
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isSetupDone = async () => !!(await db.get("SELECT 1 AS ok FROM users WHERE role = 'super_admin' LIMIT 1"));
function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
const isHttps = (req) => process.env.COOKIE_SECURE === '1' || req.headers['x-forwarded-proto'] === 'https';
async function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', [token, userId, Date.now() + SESSION_DAYS * 864e5]);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${isHttps(req) ? '; Secure' : ''}`);
  try { await setPresence(userId); } catch (e) { console.error('presence not saved:', e.message); } // a fresh sign-in is not also a "visit"
}
// ---------- login activity ----------
function deviceName(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' on ') || 'Unknown device';
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().replace(/^::ffff:/, '').slice(0, 45);
let lastLoginCleanup = 0;
async function logLoginEvent(req, userId, kind) {
  try {
    await db.run('INSERT INTO login_events (user_id, kind, at, ip, device) VALUES (?, ?, ?, ?, ?)',
      [userId, kind, nowUtc(), clientIp(req), deviceName(String(req.headers['user-agent'] || ''))]);
    if (Date.now() - lastLoginCleanup > 864e5) { // keep 180 days
      lastLoginCleanup = Date.now();
      await db.run('DELETE FROM login_events WHERE at < ?', [new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 19).replace('T', ' ')]);
    }
  } catch (e) { console.error('login activity not saved:', e.message); } // never block a sign-in over this
}

// presence: when each person was last active. Written at most every 2 minutes per person; someone coming
// back after 30+ minutes away (still logged in, so no new sign-in) gets an "Opened the portal" event.
const PRESENCE_EVERY = 2 * 60e3, VISIT_GAP = 30 * 60e3;
const presenceSeen = new Map(); // user id -> last time this server wrote their presence
const utcSql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
async function notePresence(req) {
  const id = req.user.id; const now = Date.now();
  if (now - (presenceSeen.get(id) || 0) < PRESENCE_EVERY) return;
  presenceSeen.set(id, now);
  try {
    const p = await db.get('SELECT last_seen FROM user_presence WHERE user_id = ?', [id]);
    const last = p ? Date.parse(p.last_seen.replace(' ', 'T') + 'Z') : 0;
    if (now - last > VISIT_GAP && !req.path.startsWith('/api/login')) await logLoginEvent(req, id, 'visit');
    await setPresence(id, now);
  } catch (e) { console.error('presence not saved:', e.message); }
}
async function setPresence(id, now = Date.now()) {
  presenceSeen.set(id, now);
  await db.run(`INSERT INTO user_presence (user_id, last_seen) VALUES (?, ?)
    ON CONFLICT (user_id) DO UPDATE SET last_seen = excluded.last_seen`, [id, utcSql(now)]);
}

const deptRow = (d) => (d ? { ...d, fields: JSON.parse(d.fields || '[]') } : null);
const getDept = async (id) => deptRow(await db.get('SELECT d.*, c.name AS company_name FROM departments d JOIN companies c ON c.id = d.company_id WHERE d.id = ?', [Number(id)]));

// users with their company / department names in one query
const USER_SELECT = `SELECT u.*, c.name AS company_name, d.name AS department_name
  FROM users u LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id`;
const cleanDesignation = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 80); // job title, e.g. "Sales Executive"
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, designation: u.designation || '', active: !!u.active,
    company_id: u.company_id, company_name: u.company_name || null,
    department_id: u.department_id, department_name: u.department_name || null,
  };
}
const getUser = async (id) => publicUser(await db.get(`${USER_SELECT} WHERE u.id = ?`, [Number(id)]));

// ---------- permissions ----------
const seesAll = (u) => ['super_admin', 'observer', ...LEADERSHIP].includes(u.role);
// HR is one department (Judibas GOC) serving every company: it works across all companies,
// but still never sees Director / Asst. Director / C-D & Management reports.
const allCompanies = (u) => seesAll(u) || u.role === 'hr';
// Who may add/edit team members: Super Admin (anyone) and HR (only these roles)
// HR sees the complete team and can add/edit anyone except Super Admins (reports stay restricted, see visClause)
const HR_MANAGED_ROLES = ['director', 'asst_director', 'management', 'hr', 'team_lead', 'employee'];
const managesUsers = (u) => u.role === 'super_admin' || u.role === 'hr';
// Who may edit a department's report form (questions only; creating/renaming/deleting stays with the Super Admin):
//   C-D & Management -> their own company's departments;  HR -> every department it can see (not hidden from HR)
function canEditForm(u, dept) {
  if (!dept) return false;
  if (u.role === 'super_admin') return true;
  if (u.role === 'management') return dept.company_id === u.company_id;
  if (u.role === 'hr') return !hiddenFromHr(dept);
  return false;
}
function canViewCompany(u, companyId) {
  return allCompanies(u) || (['management', 'team_lead'].includes(u.role) && u.company_id === Number(companyId));
}
// Departments the Super Admin marked "hidden from HR" (Finance by default) are invisible to HR.
const hiddenFromHr = (dept) => !!Number(dept && dept.hidden_from_hr);
function canViewDept(u, dept) {
  if (u.role === 'hr') return !hiddenFromHr(dept);
  if (allCompanies(u)) return true;
  if (u.role === 'management') return dept.company_id === u.company_id;
  if (u.role === 'team_lead') return dept.id === u.department_id;
  return false;
}
// SQL condition: which people's reports/records can this viewer see?
// ua = alias of the author (users), da = alias of the department the record belongs to.
function visClause(u, ua = 'u', da = 'd') {
  if (seesAll(u)) return { sql: '1=1', args: [] };
  const own = `${ua}.id = ?`;
  const notLeadership = `${ua}.role NOT IN (${HIDDEN_FROM_STAFF.map((r) => `'${r}'`).join(',')})`;
  if (u.role === 'management') return { sql: `(${da}.company_id = ? OR ${own})`, args: [u.company_id, u.id] };
  // every company, minus Directors / Asst. Directors and minus departments hidden from HR (Finance, Directors)
  const notDirectors = `${ua}.role NOT IN (${HIDDEN_FROM_HR.map((r) => `'${r}'`).join(',')})`;
  if (u.role === 'hr') return { sql: `((${notDirectors} AND ${da}.hidden_from_hr = 0) OR ${own})`, args: [u.id] };
  if (u.role === 'team_lead') return { sql: `((${da}.id = ? AND ${notLeadership}) OR ${own})`, args: [u.department_id, u.id] };
  return { sql: own, args: [u.id] };
}
function bad(res, msg, code = 400) { return res.status(code).json({ error: msg }); }

function cleanFields(fields) {
  if (!Array.isArray(fields)) throw new Error('Fields must be a list');
  const seen = new Set();
  return fields.map((f) => {
    const label = String(f.label || '').trim();
    if (!label) throw new Error('Every question needs a label');
    if (!FIELD_TYPES.includes(f.type)) throw new Error(`Unknown field type: ${f.type}`);
    let id = String(f.id || '').trim() || 'f_' + crypto.randomBytes(4).toString('hex');
    if (seen.has(id)) id = 'f_' + crypto.randomBytes(4).toString('hex');
    seen.add(id);
    const out = { id, label, type: f.type, required: !!f.required, help: String(f.help || '').trim() };
    if ((f.type === 'text' || f.type === 'textarea') && f.mention) out.mention = true; // every line must @mention who it's pending on
    if (f.type === 'number') { // "Calls made: 3" -> 3 detail lines, one per call. On unless switched off.
      out.details = f.details !== false;
      const dl = String(f.detailsLabel || '').trim().slice(0, 80); if (dl && out.details) out.detailsLabel = dl;
    }
    if (f.type === 'select' || f.type === 'checkboxes') {
      out.options = (Array.isArray(f.options) ? f.options : String(f.options || '').split('\n')).map((o) => String(o).trim()).filter(Boolean);
      if (!out.options.length) throw new Error(`"${label}" needs at least one option`);
    }
    return out;
  });
}
const DETAIL_ROWS_MAX = 30; // a number above this asks for 30 detail lines
function cleanReportData(fields, data) {
  const out = {};
  let answered = 0;
  for (const f of fields) {
    if (f.type === 'section') continue; // headings hold no answer
    let v = data ? data[f.id] : undefined;
    if (f.type === 'checkboxes') {
      v = Array.isArray(v) ? v.filter((x) => f.options.includes(x)) : [];
      if (f.required && !v.length) throw new Error(`"${f.label}" is required`);
    } else if (f.type === 'yesno') {
      v = v === 'yes' || v === 'no' ? v : '';
      if (f.required && !v) throw new Error(`"${f.label}" is required`);
    } else {
      v = v === undefined || v === null ? '' : String(v).trim();
      if (f.required && v === '') throw new Error(`"${f.label}" is required`);
      if (v !== '' && f.type === 'number' && isNaN(Number(v))) throw new Error(`"${f.label}" must be a number`);
      if (v !== '' && f.type === 'select' && !f.options.includes(v)) throw new Error(`"${f.label}" has an invalid choice`);
      if (v !== '' && f.type === 'rating' && !['1', '2', '3', '4', '5'].includes(v)) throw new Error(`"${f.label}" must be 1-5`);
      if (f.type === 'number' && f.details) {
        const n = v === '' ? 0 : Number(v);
        if (v !== '' && (!Number.isInteger(n) || n < 0)) throw new Error(`"${f.label}" must be a whole number`);
        const want = Math.min(n, DETAIL_ROWS_MAX);
        const given = Array.isArray(data && data[`${f.id}__items`]) ? data[`${f.id}__items`] : [];
        const items = Array.from({ length: want }, (_, i) => String(given[i] ?? '').trim().slice(0, 500));
        const gap = items.findIndex((t) => !t);
        if (gap >= 0) throw new Error(`"${f.label}": write the details for each of the ${n} (line ${gap + 1} is empty)`);
        if (want) out[`${f.id}__items`] = items;
      }
    }
    out[f.id] = v;
    if (Array.isArray(v) ? v.length : v !== '') answered++;
  }
  if (!answered) throw new Error('Please fill in at least one answer before submitting');
  return out;
}
const REPORT_SELECT = `SELECT r.*, u.name AS user_name, u.role AS user_role, u.designation AS user_designation, d.name AS department_name, d.company_id, c.name AS company_name
  FROM reports r JOIN users u ON u.id = r.user_id JOIN departments d ON d.id = r.department_id JOIN companies c ON c.id = d.company_id`;
function reportOut(r) {
  return {
    id: r.id, user_id: r.user_id, user_name: r.user_name, user_role: r.user_role, user_designation: r.user_designation || '',
    company_id: r.company_id, company_name: r.company_name,
    department_id: r.department_id, department_name: r.department_name, report_date: r.report_date,
    data: JSON.parse(r.data), fields: JSON.parse(r.fields_snapshot), created_at: r.created_at, updated_at: r.updated_at,
  };
}
// Per-department counts (people / submitted on a date / all reports), counting only what the viewer can see.
// Three grouped queries instead of a few per department - much faster with an online database.
async function deptCounts(viewer, date) {
  const v = visClause(viewer);
  const toMap = (rows) => new Map(rows.map((x) => [x.department_id, Number(x.n)]));
  const [members, submitted, total] = await Promise.all([
    db.all(`SELECT u.department_id, COUNT(*) AS n FROM users u JOIN departments d ON d.id = u.department_id
      WHERE u.active = 1 AND ${v.sql} GROUP BY u.department_id`, v.args),
    db.all(`SELECT r.department_id, COUNT(*) AS n FROM reports r JOIN users u ON u.id = r.user_id JOIN departments d ON d.id = r.department_id
      WHERE r.report_date = ? AND u.active = 1 AND ${v.sql} GROUP BY r.department_id`, [date, ...v.args]),
    db.all(`SELECT r.department_id, COUNT(*) AS n FROM reports r JOIN users u ON u.id = r.user_id JOIN departments d ON d.id = r.department_id
      WHERE ${v.sql} GROUP BY r.department_id`, v.args),
  ]);
  const m = toMap(members), s = toMap(submitted), t = toMap(total);
  return (id) => ({ members: m.get(id) || 0, submitted: s.get(id) || 0, total_reports: t.get(id) || 0 });
}

// ---------- @mentions: "pending on" a specific person ----------
// Stored in report answers as  @[Full Name](userId)  ; people type "@Full Name" and the server resolves it.
const MENTION_TOKEN_RE = /@\[([^\]\n]{1,80})\]\((\d+)\)/g;
const EMPTY_ANSWER_RE = /^(none|no|nil|n\/?a|-+|nothing|na|no blockers?|nothing pending)\.?$/i;
const PENDING_DAYS = 14;
function statusRank(s) {
  if (/off track|blocked|behind/i.test(s)) return 0;
  if (/attention/i.test(s)) return 1;
  if (/no status/i.test(s)) return 3;
  return 2;
}
function answerText(v) { return (Array.isArray(v) ? v.join(', ') : String(v ?? '')).trim(); }
const mentionIds = (text) => [...String(text).matchAll(MENTION_TOKEN_RE)].map((m) => Number(m[2]));
const plainMentions = (text) => String(text ?? '').replace(MENTION_TOKEN_RE, '@$1');

// people this user may @mention: everyone active in their company, plus Directors / Asst. Directors / Super Admins / HR.
// Super Admin, Directors and Asst. Directors can mention anyone. HR can mention anyone except Directors,
// Asst. Directors and people in departments hidden from HR (Finance).
async function mentionable(u) {
  const all = await db.all(`SELECT u.id, u.name, u.role, u.designation, u.company_id, d.name AS department_name, d.hidden_from_hr, c.name AS company_name
    FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
    WHERE u.active = 1 AND u.role NOT IN (${SECRET_ROLES.map((r) => `'${r}'`).join(',')}) ORDER BY u.name`);
  if (u.role === 'hr') return all.filter((p) => p.id === u.id || (!LEADERSHIP.includes(p.role) && !hiddenFromHr(p)));
  if (allCompanies(u)) return all;
  return all.filter((p) => p.company_id === u.company_id || ['super_admin', 'director', 'asst_director', 'hr'].includes(p.role));
}
// Turn "@Full Name" into tokens. Returns { text, unknown: [names typed that match nobody] }.
function resolveMentions(text, people) {
  const sorted = [...people].sort((a, b) => b.name.length - a.name.length); // longest name first
  const unknown = [];
  const out = String(text).replace(/@(?!\[)([^\n@]{0,80})/g, (whole, after) => {
    const p = sorted.find((x) => after.toLowerCase().startsWith(x.name.toLowerCase())
      && !/[\p{L}\p{N}]/u.test(after.charAt(x.name.length)));
    if (!p) {
      const guess = (after.match(/^[\p{L}.'-]+(?: [\p{L}.'-]+)?/u) || [''])[0];
      if (guess) unknown.push(guess);
      return whole;
    }
    return `@[${p.name}](${p.id})${after.slice(p.name.length)}`;
  });
  return { text: out, unknown };
}
// Apply mentions to a cleaned report; enforce "must mention" questions line by line.
function applyMentions(fields, clean, people) {
  const allowed = new Set(people.map((p) => p.id));
  for (const f of fields) {
    if (!['text', 'textarea'].includes(f.type) || !clean[f.id]) continue;
    const { text, unknown } = resolveMentions(clean[f.id], people);
    if (unknown.length) throw new Error(`"${f.label}": couldn't find @${unknown[0]}. Type @ and pick the person from the list.`);
    if (mentionIds(text).some((id) => !allowed.has(id))) throw new Error(`"${f.label}" mentions someone you can't mention`);
    if (f.mention) {
      const missing = text.split('\n').map((l) => l.trim()).filter((l) => l && !EMPTY_ANSWER_RE.test(l) && !mentionIds(l).length);
      if (missing.length) throw new Error(`"${f.label}": every line must @mention who it's pending on. Missing on: "${missing[0].slice(0, 60)}"`);
    }
    clean[f.id] = text;
  }
  return clean;
}

// "Pending on me": everything where someone @mentioned me (last 14 days), plus my own missing report today
async function pendingOnMe(u) {
  const today = localDate();
  const items = [];
  const done = new Set((await db.all('SELECT report_id, field_id FROM pending_done WHERE user_id = ?', [u.id])).map((r) => `${r.report_id}|${r.field_id}`));

  if (!NO_REPORT_ROLES.includes(u.role) && u.department_id && !(await db.get('SELECT 1 AS ok FROM reports WHERE user_id = ? AND report_date = ?', [u.id, today]))) {
    items.push({ kind: 'report', key: 'report-today', date: today });
  }

  const v = visClause(u);
  const from = shiftDate(today, -(PENDING_DAYS - 1));
  const reps = (await db.all(`${REPORT_SELECT} WHERE r.report_date BETWEEN ? AND ? AND u.active = 1 AND r.data LIKE ?
    ORDER BY r.report_date DESC, r.updated_at DESC LIMIT 500`, [from, today, `%](${u.id})%`])).map(reportOut);
  const visibleIds = new Set(reps.length ? (await db.all(`SELECT r.id FROM reports r JOIN users u ON u.id = r.user_id JOIN departments d ON d.id = r.department_id
    WHERE r.id IN (${reps.map(() => '?').join(',')}) AND ${v.sql}`, [...reps.map((r) => r.id), ...v.args])).map((x) => x.id) : []);
  for (const r of reps) {
    for (const f of r.fields) {
      if (!['text', 'textarea'].includes(f.type) || done.has(`${r.id}|${f.id}`)) continue;
      // only the lines that mention me, so nothing else from a report I can't open is shown
      const lines = answerText(r.data[f.id]).split('\n').filter((l) => mentionIds(l).includes(u.id));
      if (!lines.length) continue;
      items.push({
        kind: r.user_id === u.id ? 'self' : 'mention', key: `${r.id}|${f.id}`, report_id: r.id, field_id: f.id, field: f.label,
        text: lines.join('\n'), from: r.user_name, from_role: r.user_role, dept: r.department_name, company: r.company_name,
        date: r.report_date, can_open: r.user_id === u.id || visibleIds.has(r.id),
      });
    }
  }
  const order = { report: 0, mention: 1, self: 2 };
  items.sort((a, b) => order[a.kind] - order[b.kind] || (b.date || '').localeCompare(a.date || ''));
  return { count: items.length, items: items.slice(0, 50), more: Math.max(0, items.length - 50) };
}

// --- reports (viewing) ---
async function queryReports(user, q) {
  const where = []; const args = [];
  if (q.company_id) { where.push('d.company_id = ?'); args.push(Number(q.company_id)); }
  if (q.department_id) { where.push('r.department_id = ?'); args.push(Number(q.department_id)); }
  if (q.user_id) { where.push('r.user_id = ?'); args.push(Number(q.user_id)); }
  if (q.from) { where.push('r.report_date >= ?'); args.push(String(q.from)); }
  if (q.to) { where.push('r.report_date <= ?'); args.push(String(q.to)); }
  const v = visClause(user); where.push(v.sql); args.push(...v.args);
  return (await db.all(`${REPORT_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.report_date DESC, u.name LIMIT 2000`, args)).map(reportOut);
}
function pdfRange(q) {
  const from = DATE_RE.test(q.from || '') ? q.from : localDate();
  const to = DATE_RE.test(q.to || '') ? q.to : from;
  return { from, to, label: from === to ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(to)}` };
}
const byDateDeptName = (a, b) => b.report_date.localeCompare(a.report_date) || a.department_name.localeCompare(b.department_name) || a.user_name.localeCompare(b.user_name);
// Returns {role, company_id, department_id} or throws
async function placement(b, existing = {}) {
  const role = b.role || existing.role;
  if (!ROLES.includes(role)) throw new Error('Choose a valid role');
  if (role === 'super_admin') { // no department or daily report, but may be shown under a company
    const raw = b.company_id !== undefined ? b.company_id : existing.company_id;
    const cid = raw ? Number(raw) : null;
    if (cid && !(await db.get('SELECT 1 AS ok FROM companies WHERE id = ?', [cid]))) throw new Error('Choose a valid company');
    return { role, company_id: cid || null, department_id: null };
  }
  if (NO_REPORT_ROLES.includes(role)) return { role, company_id: null, department_id: null };
  const deptId = Number(b.department_id !== undefined ? b.department_id : existing.department_id);
  const d = deptId ? await db.get('SELECT * FROM departments WHERE id = ?', [deptId]) : null;
  if (!d) throw new Error('Choose a department — everyone except Super Admin submits a daily report in a department');
  return { role, company_id: d.company_id, department_id: d.id };
}

// ---------- one-time data steps (each runs once per database, recorded in settings) ----------
// cd_depts_v1: every company except Judibas GOC gets a "C-D & Managemental" department with the ready-made
// C-D & Managemental form (companies that already have a C-D / Managemental department are left as they are).
const ONE_TIME_STEPS = [
  ['cd_depts_v1', async () => {
    const { TEMPLATES } = require('./public/templates.js');
    const fields = cleanFields(TEMPLATES['C-D & Managemental']);
    const companies = await db.all('SELECT id, name FROM companies ORDER BY id');
    const depts = await db.all('SELECT id, company_id, name, fields FROM departments');
    const added = [];
    for (const c of companies) {
      if (/judibas/i.test(c.name)) continue;
      const existing = depts.find((d) => d.company_id === c.id && /c-d|managemental/i.test(d.name));
      if (existing) {
        // already there: only give it the ready form if it has no questions yet
        if (!JSON.parse(existing.fields || '[]').length) {
          await db.run('UPDATE departments SET fields = ? WHERE id = ?', [JSON.stringify(fields), existing.id]);
          added.push(`${c.name} (form filled in)`);
        }
        continue;
      }
      const r = await db.run(`INSERT INTO departments (company_id, name, description, fields, hidden_from_hr, created_at) VALUES (?, ?, ?, ?, 0, ?)
        ON CONFLICT DO NOTHING`, [c.id, 'C-D & Managemental', 'CEO, Manager & Executives daily report', JSON.stringify(fields), nowUtc()]);
      if (r.changes) added.push(c.name);
    }
    console.log(`[one-time] C-D & Managemental department added to: ${added.join(', ') || 'no company'}`);
  }],
  // super_admin_company_v1: Super Admins without a company are listed under JUDIBAS GOC (the owner's request)
  ['super_admin_company_v1', async () => {
    const c = await db.get("SELECT id, name FROM companies WHERE lower(name) LIKE '%judibas%' ORDER BY id LIMIT 1");
    if (!c) return console.log('[one-time] super admin company: no JUDIBAS company found');
    const r = await db.run("UPDATE users SET company_id = ? WHERE role = 'super_admin' AND company_id IS NULL", [c.id]);
    console.log(`[one-time] super admin company: ${r.changes || 0} Super Admin(s) added to ${c.name}`);
  }],
  // hr_numbers_v1: HR forms still using the old text questions ("CVs screened / shortlisted", "Calls / interviews
  // conducted", "Offers sent / onboarding completed") get the HR template's number questions, each with detail lines.
  ['hr_numbers_v1', async () => {
    const { TEMPLATES } = require('./public/templates.js');
    const OLD = ['CVs screened / shortlisted', 'Calls / interviews conducted', 'Offers sent / onboarding completed'];
    const NEW = cleanFields(TEMPLATES['HR End-of-Day (EOD)'].filter((f) => f.type === 'number'));
    const depts = await db.all('SELECT id, name, fields FROM departments');
    const changed = [];
    for (const d of depts) {
      const fields = JSON.parse(d.fields || '[]');
      const at = fields.findIndex((f) => OLD.includes(f.label));
      if (at < 0) continue;
      const rest = fields.filter((f) => !OLD.includes(f.label));
      const firstOld = fields.slice(0, at).filter((f) => !OLD.includes(f.label)).length;
      const ids = new Set(rest.map((f) => f.id));
      const add = NEW.map((f) => ({ ...f, id: ids.has(f.id) ? f.id + '_n' : f.id }));
      rest.splice(firstOld, 0, ...add);
      await db.run('UPDATE departments SET fields = ? WHERE id = ?', [JSON.stringify(rest), d.id]);
      changed.push(d.name);
    }
    console.log(`[one-time] HR recruitment questions switched to numbers with details: ${changed.join(', ') || 'none found'}`);
  }],
  // number_details_all_v1: every number question in every department asks for details (the owner's choice;
  // departments can switch it off again in the form editor)
  ['number_details_all_v1', async () => {
    const depts = await db.all('SELECT id, name, fields FROM departments');
    const changed = [];
    for (const d of depts) {
      const fields = JSON.parse(d.fields || '[]'); let n = 0;
      for (const f of fields) if (f.type === 'number' && !f.details) { f.details = true; n++; }
      if (n) { await db.run('UPDATE departments SET fields = ? WHERE id = ?', [JSON.stringify(fields), d.id]); changed.push(`${d.name} (${n})`); }
    }
    console.log(`[one-time] details on every number question: ${changed.join(', ') || 'nothing to change'}`);
  }],
  // number_details_v1: countable number questions in existing department forms ask for one detail line per item
  ['number_details_v1', async () => {
    const { isCountable } = require('./public/templates.js');
    const depts = await db.all('SELECT id, name, fields FROM departments');
    const changed = [];
    for (const d of depts) {
      const fields = JSON.parse(d.fields || '[]'); let n = 0;
      for (const f of fields) if (f.type === 'number' && f.details === undefined && isCountable(f.label)) { f.details = true; n++; }
      if (n) { await db.run('UPDATE departments SET fields = ? WHERE id = ?', [JSON.stringify(fields), d.id]); changed.push(`${d.name} (${n})`); }
    }
    console.log(`[one-time] number details switched on: ${changed.join(', ') || 'nothing to change'}`);
  }],
  // bd_yubis_forms_v1: Business Development departments (any company) get the ready Business Development form,
  // and Yubis gets an "Admission & Operations" department with the institute form. Forms that already
  // have questions are never replaced (the log lists them).
  ['bd_yubis_forms_v1', async () => {
    const { TEMPLATES } = require('./public/templates.js');
    const bd = JSON.stringify(cleanFields(TEMPLATES['Business Development']));
    const adm = JSON.stringify(cleanFields(TEMPLATES['Admission & Operations (Institute)']));
    const companies = await db.all('SELECT id, name FROM companies ORDER BY id');
    const depts = await db.all('SELECT id, company_id, name, fields FROM departments ORDER BY id');
    const cname = (id) => (companies.find((c) => c.id === id) || {}).name;
    const isEmpty = (d) => !JSON.parse(d.fields || '[]').length;
    const log = [];
    for (const d of depts.filter((x) => /business\s*dev|\bbd\b/i.test(x.name))) {
      if (isEmpty(d)) { await db.run('UPDATE departments SET fields = ? WHERE id = ?', [bd, d.id]); log.push(`BD form added: ${cname(d.company_id)} / ${d.name}`); }
      else log.push(`BD kept (already has a form): ${cname(d.company_id)} / ${d.name}`);
    }
    for (const c of companies.filter((x) => /yubis/i.test(x.name))) {
      const d = depts.find((x) => x.company_id === c.id && /admission/i.test(x.name));
      if (d && isEmpty(d)) { await db.run('UPDATE departments SET fields = ? WHERE id = ?', [adm, d.id]); log.push(`Admission form added: ${c.name} / ${d.name}`); }
      else if (d) log.push(`Admission kept (already has a form): ${c.name} / ${d.name}`);
      else {
        const r = await db.run(`INSERT INTO departments (company_id, name, description, fields, hidden_from_hr, created_at) VALUES (?, ?, ?, ?, 0, ?)
          ON CONFLICT DO NOTHING`, [c.id, 'Admission & Operations', 'Student admissions, fees, classes & institute operations', adm, nowUtc()]);
        if (r.changes) log.push(`Admission & Operations department created: ${c.name}`);
      }
    }
    console.log(`[one-time] forms: ${log.join(' | ') || 'nothing to change'}`);
  }],
];
let oneTimeChecked = false;
async function runOneTimeSteps() {
  if (oneTimeChecked) return;
  for (const [key, step] of ONE_TIME_STEPS) {
    if (await db.get('SELECT 1 AS ok FROM settings WHERE key = ?', [key])) continue;
    // claim the step first, so two servers starting together don't both run it
    const claim = await db.run("INSERT INTO settings (key, value) VALUES (?, 'running') ON CONFLICT DO NOTHING", [key]);
    if (!claim.changes) continue;
    try { await step(); await db.run("UPDATE settings SET value = ? WHERE key = ?", [nowUtc(), key]); }
    catch (e) { await db.run('DELETE FROM settings WHERE key = ?', [key]); throw e; }
  }
  oneTimeChecked = true;
}

// =====================================================================
function createApp({ serveStatic = true } = {}) {
  const app = express();
  // let route handlers be async: errors go to the error handler instead of crashing
  for (const m of ['get', 'post', 'put', 'delete', 'use']) {
    const orig = app[m].bind(app);
    app[m] = (...args) => (m === 'get' && args.length === 1 ? orig(...args) : orig(...args.map((h) => (typeof h === 'function' && h.length < 4
      ? (req, res, next) => { try { const p = h(req, res, next); if (p && p.catch) p.catch(next); } catch (e) { next(e); } }
      : h))));
  }
  // Netlify sends function calls as /.netlify/functions/api/... ; the app expects /api/...
  app.use((req, res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) req.url = '/api' + req.url.slice('/.netlify/functions/api'.length);
    next();
  });
  const json = express.json({ limit: '1mb' }), bigJson = express.json({ limit: '4mb' });
  app.use((req, res, next) => (req.path === '/api/admin/import' ? bigJson : json)(req, res, next));
  app.use(async (req, res, next) => { db = await openDb(); await runOneTimeSteps(); next(); });

  // One-time import of the whole Netlify database (scripts/copy-from-netlify.js --to ...). REPLACES all data.
  // Only open while IMPORT_TOKEN_SHA256 is set in the host's settings, and only with the matching token.
  // One-time Super Admin login reset (scripts/reset-super-admin.js). Only open while RESET_TOKEN_SHA256 is set
  // in the host's settings, and only with the matching token. Without a password it lists the Super Admin email(s).
  app.post('/api/admin/reset-super', async (req, res) => {
    const want = process.env.RESET_TOKEN_SHA256 || '';
    if (!/^[0-9a-f]{64}$/.test(want)) return bad(res, 'Not found', 404);
    const hash = crypto.createHash('sha256').update(String(req.headers['x-reset-token'] || '')).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(want))) return bad(res, 'This reset link is not valid.', 403);
    const used = await db.get("SELECT value FROM settings WHERE key = 'reset_used'");
    if (used && used.value === want) return bad(res, 'This reset link was already used.', 410);
    const admins = await db.all("SELECT id, name, email FROM users WHERE role = 'super_admin' ORDER BY id");
    const { email, password } = req.body || {};
    if (!password) return res.json({ super_admins: admins.map((a) => ({ name: a.name, email: a.email })) });
    if (String(password).length < 8) return bad(res, 'Password must be at least 8 characters');
    const u = admins.find((a) => a.email.toLowerCase() === String(email || '').trim().toLowerCase());
    if (!u) return bad(res, 'No Super Admin with that email', 404);
    await db.run('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?', [hashPassword(String(password)), u.id]);
    await db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    // the link works once
    await db.run("INSERT INTO settings (key, value) VALUES ('reset_used', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [want]);
    res.json({ ok: true, email: u.email });
  });

  app.post('/api/admin/import', async (req, res) => {
    const want = process.env.IMPORT_TOKEN_SHA256 || '';
    if (!/^[0-9a-f]{64}$/.test(want)) return bad(res, 'Not found', 404);
    const hash = crypto.createHash('sha256').update(String(req.headers['x-import-token'] || '')).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(want))) return bad(res, 'Wrong import token', 403);
    const { writeAll } = require('./scripts/copy-from-netlify');
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
    // a single connection, so the import is one transaction
    const one = url && !url.startsWith('pglite:') ? await require('./db').openPostgres(url, { max: 1, managedSchema: true }) : null;
    try {
      const counts = await writeAll(one || db, req.body, { replace: true, log: () => {} });
      res.json({ ok: true, copied: counts });
    } catch (e) {
      bad(res, `Import failed: ${e.message}`, 400);
    } finally {
      if (one) await one.close();
    }
  });

  // who is logged in (one query: session + user + names)
  app.use(async (req, res, next) => {
    const token = parseCookies(req.headers.cookie).sid;
    if (token) {
      const s = await db.get(`SELECT s.expires_at, s.user_id, u.*, c.name AS company_name, d.name AS department_name
        FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
        WHERE s.token = ?`, [token]);
      if (s && Number(s.expires_at) > Date.now() && s.active) { req.user = publicUser(s); req.sid = token; await notePresence(req); }
      else if (s) await db.run('DELETE FROM sessions WHERE token = ?', [token]);
    }
    next();
  });
  const auth = (req, res, next) => (req.user ? next() : bad(res, 'Please log in', 401));
  const superOnly = (req, res, next) => (req.user && req.user.role === 'super_admin' ? next() : bad(res, 'Super Admin only', 403));

  // --- setup & auth ---
  app.get('/api/state', async (req, res) => {
    const setupDone = await isSetupDone();
    res.json({ setupDone, setupCodeRequired: !setupDone && setupCodeRequired(), user: req.user || null, today: localDate() });
  });

  app.post('/api/setup', async (req, res) => {
    if (await isSetupDone()) return bad(res, 'Setup already completed', 409);
    // Online, nobody may make themselves Super Admin from the public site without the one-time setup code
    // (only its SHA-256 fingerprint is stored here). ALLOW_ONLINE_SETUP=1 in Netlify's settings also allows it.
    if (setupCodeRequired()) {
      const given = String((req.body || {}).setup_code || '').trim().toUpperCase();
      const hash = crypto.createHash('sha256').update(given).digest('hex');
      const ok = given && crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(ONLINE_SETUP_CODE_SHA256));
      if (!ok) return bad(res, 'Wrong or missing setup code.', 403);
    }
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) return bad(res, 'All fields are required');
    if (String(password).length < 8) return bad(res, 'Password must be at least 8 characters');
    const r = await db.get("INSERT INTO users (name, email, password_hash, role, created_at) VALUES (?, ?, ?, 'super_admin', ?) RETURNING id",
      [String(name).trim(), String(email).trim(), hashPassword(password), nowUtc()]);
    await createSession(req, res, r.id);
    res.json({ ok: true });
  });

  const loginAttempts = new Map();
  app.post('/api/login', async (req, res) => {
    const { email, password } = req.body || {};
    const key = String(email || '').toLowerCase();
    const att = loginAttempts.get(key) || { n: 0, t: 0 };
    if (att.n >= 5 && Date.now() - att.t < 5 * 60e3) return bad(res, 'Too many attempts. Try again in a few minutes.', 429);
    const u = await db.get(`${USER_SELECT} WHERE lower(u.email) = lower(?)`, [String(email || '').trim()]);
    if (!u || !u.active || !verifyPassword(String(password || ''), u.password_hash)) {
      loginAttempts.set(key, { n: att.n + 1, t: Date.now() });
      if (u) await logLoginEvent(req, u.id, u.active ? 'failed' : 'blocked');
      return bad(res, 'Wrong email or password', 401);
    }
    loginAttempts.delete(key);
    await createSession(req, res, u.id);
    await logLoginEvent(req, u.id, 'login');
    res.json({ ok: true, user: publicUser(u) });
  });
  app.post('/api/logout', async (req, res) => {
    if (req.sid) await db.run('DELETE FROM sessions WHERE token = ?', [req.sid]);
    if (req.user) await logLoginEvent(req, req.user.id, 'logout');
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ ok: true });
  });
  app.put('/api/me/password', auth, async (req, res) => {
    const { current, next } = req.body || {};
    const u = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!verifyPassword(String(current || ''), u.password_hash)) return bad(res, 'Current password is wrong');
    if (String(next || '').length < 8) return bad(res, 'New password must be at least 8 characters');
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(next), u.id]);
    await db.run('DELETE FROM sessions WHERE user_id = ? AND token != ?', [u.id, req.sid]);
    res.json({ ok: true });
  });

  // --- companies ---
  app.get('/api/companies', auth, async (req, res) => {
    const date = DATE_RE.test(req.query.date || '') ? req.query.date : localDate();
    const [companies, depts, counts] = await Promise.all([
      db.all('SELECT * FROM companies ORDER BY name'), db.all('SELECT * FROM departments'), deptCounts(req.user, date),
    ]);
    res.json({
      date,
      companies: companies.filter((c) => canViewCompany(req.user, c.id)).map((c) => {
        const vis = depts.filter((d) => d.company_id === c.id && canViewDept(req.user, d));
        let members = 0, submitted = 0;
        for (const d of vis) { const s = counts(d.id); members += s.members; submitted += s.submitted; }
        return { ...c, departments: vis.length, members, submitted };
      }),
    });
  });
  app.get('/api/companies/:id', auth, async (req, res) => {
    const c = await db.get('SELECT * FROM companies WHERE id = ?', [Number(req.params.id)]);
    if (!c) return bad(res, 'Company not found', 404);
    if (!canViewCompany(req.user, c.id)) return bad(res, 'Not allowed', 403);
    const date = DATE_RE.test(req.query.date || '') ? req.query.date : localDate();
    const [depts, counts] = await Promise.all([db.all('SELECT * FROM departments WHERE company_id = ? ORDER BY name', [c.id]), deptCounts(req.user, date)]);
    const departments = depts.filter((d) => canViewDept(req.user, d)).map((d) => {
      const dr = deptRow(d);
      return { id: dr.id, name: dr.name, description: dr.description, field_count: dr.fields.length, ...counts(d.id) };
    });
    res.json({ ...c, date, departments });
  });
  async function saveCompany(req, res, id) {
    const name = String((req.body || {}).name || '').trim();
    if (!name) return bad(res, 'Company name is required');
    try {
      if (id) await db.run('UPDATE companies SET name = ? WHERE id = ?', [name, id]);
      else id = (await db.get('INSERT INTO companies (name, created_at) VALUES (?, ?) RETURNING id', [name, nowUtc()])).id;
    } catch (e) {
      if (isUniqueError(e)) return bad(res, 'A company with this name already exists');
      throw e;
    }
    res.json(await db.get('SELECT * FROM companies WHERE id = ?', [id]));
  }
  app.post('/api/companies', superOnly, (req, res) => saveCompany(req, res, null));
  app.put('/api/companies/:id', superOnly, (req, res) => saveCompany(req, res, Number(req.params.id)));
  app.delete('/api/companies/:id', superOnly, async (req, res) => {
    const id = Number(req.params.id);
    const n = (await db.get('SELECT COUNT(*) AS c FROM departments WHERE company_id = ?', [id])).c;
    if (n) return bad(res, `This company still has ${n} department(s). Delete those first.`);
    await db.run('UPDATE users SET company_id = NULL WHERE company_id = ?', [id]);
    await db.run('DELETE FROM companies WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // --- departments ---
  app.get('/api/departments', auth, async (req, res) => {
    const where = req.query.company_id ? 'WHERE d.company_id = ?' : '';
    const args = req.query.company_id ? [Number(req.query.company_id)] : [];
    const [rows, counts] = await Promise.all([
      db.all(`SELECT d.*, c.name AS company_name FROM departments d JOIN companies c ON c.id = d.company_id ${where} ORDER BY c.name, d.name`, args),
      deptCounts(req.user, localDate()),
    ]);
    // ?purpose=team: every department, for placing people (Super Admin / HR team members page)
    const forTeam = req.query.purpose === 'team' && managesUsers(req.user);
    res.json(rows.filter((d) => forTeam || req.user.role === 'super_admin' || canViewDept(req.user, d)).map(deptRow)
      .map((d) => (forTeam && req.user.role !== 'super_admin'
        ? { id: d.id, name: d.name, company_id: d.company_id, company_name: d.company_name } // names only - no forms or counts
        : { ...d, members: counts(d.id).members })));
  });
  app.get('/api/departments/:id', auth, async (req, res) => {
    const d = await getDept(req.params.id);
    if (!d) return bad(res, 'Department not found', 404);
    if (!canViewDept(req.user, d)) return bad(res, 'Not allowed', 403);
    const v = visClause(req.user);
    const members = await db.all(`SELECT u.id, u.name, u.email, u.role, u.designation, u.active FROM users u JOIN departments d ON d.id = u.department_id
      WHERE u.department_id = ? AND ${v.sql} ORDER BY u.name`, [d.id, ...v.args]);
    res.json({ ...d, members });
  });
  async function saveDept(req, res, id) {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return bad(res, 'Department name is required');
    const companyId = Number(b.company_id);
    if (!companyId || !(await db.get('SELECT 1 AS ok FROM companies WHERE id = ?', [companyId]))) return bad(res, 'Choose a company');
    let fields;
    try { fields = cleanFields(b.fields || []); } catch (e) { return bad(res, e.message); }
    // hidden from HR: as chosen in the editor; if not given, Finance departments start hidden
    const hideFromHr = (b.hidden_from_hr !== undefined ? !!b.hidden_from_hr : /financ|director/i.test(name)) ? 1 : 0;
    try {
      if (id) {
        const old = await db.get('SELECT company_id FROM departments WHERE id = ?', [id]);
        if (old.company_id !== companyId && await db.get('SELECT 1 AS ok FROM reports WHERE department_id = ? LIMIT 1', [id]))
          return bad(res, "This department already has reports, so it can't be moved to another company.");
        await db.run('UPDATE departments SET company_id = ?, name = ?, description = ?, fields = ?, hidden_from_hr = ? WHERE id = ?',
          [companyId, name, String(b.description || ''), JSON.stringify(fields), hideFromHr, id]);
        await db.run('UPDATE users SET company_id = ? WHERE department_id = ?', [companyId, id]);
      } else {
        id = (await db.get('INSERT INTO departments (company_id, name, description, fields, hidden_from_hr, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
          [companyId, name, String(b.description || ''), JSON.stringify(fields), hideFromHr, nowUtc()])).id;
      }
    } catch (e) {
      if (isUniqueError(e)) return bad(res, 'This company already has a department with that name');
      throw e;
    }
    res.json(await getDept(id));
  }
  // every report-form question, company by company, department by department (optionally one company)
  app.get('/api/questions.pdf', superOnly, async (req, res) => {
    const cid = Number(req.query.company_id) || null;
    const [companies, depts] = await Promise.all([
      db.all(`SELECT id, name FROM companies ${cid ? 'WHERE id = ?' : ''} ORDER BY name`, cid ? [cid] : []),
      db.all('SELECT * FROM departments ORDER BY name'),
    ]);
    if (cid && !companies.length) return bad(res, 'Company not found', 404);
    const list = companies.map((c) => ({ name: c.name, departments: depts.filter((d) => d.company_id === c.id).map(deptRow) }));
    sendQuestionsPdf(res, { companies: list, filename: cid ? `${companies[0].name}-report-questions` : 'All-report-questions' });
  });
  app.post('/api/departments', superOnly, (req, res) => saveDept(req, res, null));
  app.put('/api/departments/:id', auth, async (req, res) => {
    const dept = await db.get('SELECT * FROM departments WHERE id = ?', [Number(req.params.id)]);
    if (req.user.role === 'super_admin') {
      if (!dept) return bad(res, 'Department not found', 404);
      return saveDept(req, res, dept.id);
    }
    // C-D & Management (own company) and HR (departments it can see) may change the report form - questions only
    if (!canEditForm(req.user, dept)) return bad(res, "You can't edit this department's form", 403);
    let fields;
    try { fields = cleanFields((req.body || {}).fields || []); } catch (e) { return bad(res, e.message); }
    await db.run('UPDATE departments SET fields = ? WHERE id = ?', [JSON.stringify(fields), dept.id]);
    res.json(await getDept(dept.id));
  });
  // delete reports (Super Admin only): one, or many at once from the Reports page. Can't be undone.
  const deleteReports = async (req, ids) => {
    ids = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000);
    if (!ids.length) return 0;
    const marks = ids.map(() => '?').join(',');
    const found = await db.all(`SELECT r.id, r.report_date, u.name FROM reports r JOIN users u ON u.id = r.user_id WHERE r.id IN (${marks})`, ids);
    if (!found.length) return 0;
    await db.run(`DELETE FROM pending_done WHERE report_id IN (${marks})`, ids);
    await db.run(`DELETE FROM reports WHERE id IN (${marks})`, ids);
    console.log(`[reports deleted] by ${req.user.email}: ${found.map((r) => `#${r.id} ${r.name} ${r.report_date}`).join('; ')}`);
    return found.length;
  };
  app.delete('/api/reports/:id', superOnly, async (req, res) => {
    const n = await deleteReports(req, [req.params.id]);
    if (!n) return bad(res, 'Report not found', 404);
    res.json({ ok: true, deleted: n });
  });
  app.post('/api/reports/delete', superOnly, async (req, res) => {
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
    if (!ids.length) return bad(res, 'Choose at least one report');
    res.json({ ok: true, deleted: await deleteReports(req, ids) });
  });
  app.delete('/api/departments/:id', superOnly, async (req, res) => {
    const id = Number(req.params.id);
    const reports = (await db.get('SELECT COUNT(*) AS c FROM reports WHERE department_id = ?', [id])).c;
    if (reports) return bad(res, `This department has ${reports} report(s). Departments with reports can't be deleted.`);
    const users = (await db.get('SELECT COUNT(*) AS c FROM users WHERE department_id = ?', [id])).c;
    if (users) return bad(res, `Move this department's ${users} team member(s) to another department first.`);
    await db.run('DELETE FROM departments WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // --- users: Super Admin manages everyone; HR sees the complete team and manages everyone except Super Admins ---
  const userAdmin = (req, res, next) => (req.user && managesUsers(req.user) ? next() : bad(res, 'Only the Super Admin or HR can manage team members', 403));
  const hrMayManage = (role) => HR_MANAGED_ROLES.includes(role);
  app.get('/api/users', userAdmin, async (req, res) => {
    const where = []; const args = [];
    if (req.query.company_id) { where.push('u.company_id = ?'); args.push(Number(req.query.company_id)); }
    if (req.user.role !== 'super_admin') where.push(`u.role NOT IN (${SECRET_ROLES.map((r) => `'${r}'`).join(',')})`);
    const last = new Map((await db.all("SELECT user_id, MAX(at) AS at FROM login_events WHERE kind = 'login' GROUP BY user_id")).map((r) => [r.user_id, r.at]));
    const seen = new Map((await db.all('SELECT user_id, last_seen FROM user_presence')).map((r) => [r.user_id, r.last_seen]));
    const signedIn = new Set((await db.all('SELECT DISTINCT user_id FROM sessions WHERE expires_at > ?', [Date.now()])).map((r) => r.user_id));
    res.json((await db.all(`${USER_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.name`, args))
      .map((u) => ({ ...publicUser(u), last_login: last.get(u.id) || null, last_seen: seen.get(u.id) || null, signed_in: signedIn.has(u.id), can_edit: req.user.role === 'super_admin' || hrMayManage(u.role) })));
  });
  // login activity: sign-ins, failed sign-ins and sign-outs, newest first
  app.get('/api/login-activity', userAdmin, async (req, res) => {
    const where = []; const args = [];
    if (req.user.role !== 'super_admin') where.push(`u.role NOT IN (${SECRET_ROLES.map((r) => `'${r}'`).join(',')})`);
    if (req.query.user_id) { where.push('e.user_id = ?'); args.push(Number(req.query.user_id)); }
    if (req.query.company_id) { where.push('u.company_id = ?'); args.push(Number(req.query.company_id)); }
    if (['login', 'visit', 'failed', 'blocked', 'logout'].includes(req.query.kind)) { where.push('e.kind = ?'); args.push(req.query.kind); }
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 180);
    where.push('e.at >= ?'); args.push(new Date(Date.now() - days * 864e5).toISOString().slice(0, 19).replace('T', ' '));
    const events = await db.all(`SELECT e.id, e.user_id, e.kind, e.at, e.ip, e.device, u.name, u.email, u.role, u.designation, c.name AS company_name
      FROM login_events e JOIN users u ON u.id = e.user_id LEFT JOIN companies c ON c.id = u.company_id
      WHERE ${where.join(' AND ')} ORDER BY e.at DESC, e.id DESC LIMIT 1000`, args);
    res.json({ days, events, now: utcSql(Date.now()) });
  });
  app.post('/api/users', userAdmin, async (req, res) => {
    const b = req.body || {};
    if (!b.name || !b.email || !b.password) return bad(res, 'Name, email and password are required');
    if (String(b.password).length < 8) return bad(res, 'Password must be at least 8 characters');
    if (req.user.role === 'hr' && !hrMayManage(b.role)) return bad(res, "HR can't create this kind of account", 403);
    let p; try { p = await placement(b); } catch (e) { return bad(res, e.message); }
    try {
      const r = await db.get('INSERT INTO users (name, email, password_hash, role, company_id, department_id, designation, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
        [String(b.name).trim(), String(b.email).trim(), hashPassword(b.password), p.role, p.company_id, p.department_id, cleanDesignation(b.designation), nowUtc()]);
      res.json(await getUser(r.id));
    } catch (e) {
      if (isUniqueError(e)) return bad(res, 'A user with this email already exists');
      throw e;
    }
  });
  // delete a member for good (Super Admin only): their reports, done-notes, logins and sessions go too.
  // ?dry=1 only counts what would be deleted, for the confirmation message.
  app.delete('/api/users/:id', superOnly, async (req, res) => {
    const u = await db.get('SELECT id, name, email, role FROM users WHERE id = ?', [Number(req.params.id)]);
    if (!u) return bad(res, 'User not found', 404);
    if (u.id === req.user.id) return bad(res, "You can't delete your own account");
    if (u.role === 'super_admin') {
      const n = (await db.get("SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND active = 1 AND id <> ?", [u.id])).c;
      if (!Number(n)) return bad(res, 'You need at least one active Super Admin');
    }
    const reports = Number((await db.get('SELECT COUNT(*) AS c FROM reports WHERE user_id = ?', [u.id])).c);
    if (req.query.dry) return res.json({ ok: true, reports });
    await db.run('DELETE FROM pending_done WHERE user_id = ? OR report_id IN (SELECT id FROM reports WHERE user_id = ?)', [u.id, u.id]);
    await db.run('DELETE FROM reports WHERE user_id = ?', [u.id]);
    for (const t of ['sessions', 'login_events', 'user_presence']) await db.run(`DELETE FROM ${t} WHERE user_id = ?`, [u.id]);
    await db.run('DELETE FROM users WHERE id = ?', [u.id]);
    console.log(`[user deleted] by ${req.user.email}: #${u.id} ${u.name} <${u.email}> with ${reports} report(s)`);
    res.json({ ok: true, reports });
  });
  app.put('/api/users/:id', userAdmin, async (req, res) => {
    const b = req.body || {};
    const u = await db.get('SELECT * FROM users WHERE id = ?', [Number(req.params.id)]);
    // secret people don't exist for anyone but the Super Admin
    if (!u || (req.user.role !== 'super_admin' && SECRET_ROLES.includes(u.role))) return bad(res, 'User not found', 404);
    if (req.user.role === 'hr') {
      if (!hrMayManage(u.role)) return bad(res, "HR can't edit Super Admin accounts", 403);
      if (b.role !== undefined && !hrMayManage(b.role)) return bad(res, "HR can't give that role", 403);
    }
    let p; try { p = await placement(b, u); } catch (e) { return bad(res, e.message); }
    const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
    if (u.id === req.user.id && !active) return bad(res, "You can't deactivate your own account");
    if (u.role === 'super_admin' && (p.role !== 'super_admin' || !active)) {
      const n = (await db.get("SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND active = 1")).c;
      if (n <= 1) return bad(res, 'You need at least one active Super Admin');
    }
    if (b.password && String(b.password).length < 8) return bad(res, 'Password must be at least 8 characters');
    try {
      await db.run('UPDATE users SET name = ?, email = ?, role = ?, company_id = ?, department_id = ?, active = ?, designation = ? WHERE id = ?', [
        String(b.name ?? u.name).trim(), String(b.email ?? u.email).trim(), p.role, p.company_id, p.department_id, active,
        b.designation === undefined ? (u.designation || '') : cleanDesignation(b.designation), u.id]);
    } catch (e) {
      if (isUniqueError(e)) return bad(res, 'A user with this email already exists');
      throw e;
    }
    if (b.password) {
      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(b.password), u.id]);
      await db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    }
    if (!active) await db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    res.json(await getUser(u.id));
  });

  // --- my report (everyone except super admin) ---
  app.get('/api/my/report', auth, async (req, res) => {
    const date = DATE_RE.test(req.query.date || '') ? req.query.date : localDate();
    if (req.user.role === 'super_admin' || !req.user.department_id) return res.json({ department: null, report: null, date, history: [] });
    const [d, r, history] = await Promise.all([
      getDept(req.user.department_id),
      db.get(`${REPORT_SELECT} WHERE r.user_id = ? AND r.report_date = ?`, [req.user.id, date]),
      db.all('SELECT id, report_date, updated_at FROM reports WHERE user_id = ? ORDER BY report_date DESC LIMIT 60', [req.user.id]),
    ]);
    res.json({ department: d, report: r ? reportOut(r) : null, date, history });
  });
  app.post('/api/my/report', auth, async (req, res) => {
    const { date, data } = req.body || {};
    if (NO_REPORT_ROLES.includes(req.user.role)) return bad(res, "Your role doesn't submit daily reports");
    if (!req.user.department_id) return bad(res, 'You are not in a department yet. Ask the Super Admin.');
    if (!DATE_RE.test(String(date))) return bad(res, 'Invalid date');
    // same-day rule: reports can only be submitted or edited for today (no back-dated or post-dated reports)
    if (date !== localDate()) {
      return bad(res, date > localDate() ? "You can't submit a report for a future date. Reports are for today only."
        : "Past reports can't be added or changed. Reports can only be submitted on the same day.", 403);
    }
    const d = await getDept(req.user.department_id);
    const existing = await db.get('SELECT * FROM reports WHERE user_id = ? AND report_date = ?', [req.user.id, date]);
    const fields = existing ? JSON.parse(existing.fields_snapshot) : d.fields; // edits keep the original form
    if (!fields.length) return bad(res, 'Your department has no report form yet. Ask the Super Admin to build one.');
    let clean;
    try { clean = applyMentions(fields, cleanReportData(fields, data), await mentionable(req.user)); } catch (e) { return bad(res, e.message); }
    const now = nowUtc();
    if (existing) await db.run('UPDATE reports SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(clean), now, existing.id]);
    else await db.run('INSERT INTO reports (user_id, department_id, report_date, data, fields_snapshot, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [req.user.id, d.id, date, JSON.stringify(clean), JSON.stringify(fields), now, now]);
    res.json({ ok: true });
  });

  // --- viewing reports ---
  app.get('/api/reports', auth, async (req, res) => res.json(await queryReports(req.user, req.query)));
  app.get('/api/reports/:id', auth, async (req, res) => {
    const v = visClause(req.user);
    const r = await db.get(`${REPORT_SELECT} WHERE r.id = ? AND ${v.sql}`, [Number(req.params.id), ...v.args]);
    if (!r) return bad(res, 'Report not found, or you are not allowed to see it', 404);
    res.json({ ...reportOut(r), done: await doneNotes(r.id) });
  });

  // --- Dashboard: one call with everything the home screen needs ---
  const ATTENTION_RE = /attention|off track|blocked|behind/i;
  app.get('/api/dashboard', auth, async (req, res) => {
    const u = req.user;
    const today = localDate();
    const date = DATE_RE.test(req.query.date || '') && req.query.date <= today ? req.query.date : today;
    const v = visClause(u);
    const canSeeOthers = u.role !== 'employee';
    const out = { date, today, canSeeOthers };
    const statusOf = (r) => { const sf = r.fields.find((f) => f.type === 'select' && /status/i.test(f.label)); return sf ? r.data[sf.id] : ''; };

    const jobs = [
      db.all(`${REPORT_SELECT} WHERE ${v.sql} ORDER BY r.updated_at DESC LIMIT 8`, v.args),
      pendingOnMe(u),
    ];
    if (canSeeOthers) {
      const days = Array.from({ length: 7 }, (_, i) => shiftDate(date, i - 6));
      jobs.push(
        db.all(`SELECT u.id, u.name, u.role, d.id AS dept_id, d.name AS dept_name, c.id AS company_id, c.name AS company_name
          FROM users u JOIN departments d ON d.id = u.department_id JOIN companies c ON c.id = d.company_id
          WHERE u.active = 1 AND ${v.sql}`, v.args),
        db.all(`${REPORT_SELECT} WHERE r.report_date BETWEEN ? AND ? AND u.active = 1 AND ${v.sql}`, [days[0], date, ...v.args]),
        db.all('SELECT id, name FROM companies ORDER BY name'),
        Promise.resolve(days),
      );
    }
    const [recent, pending, people, repRows, companies, days] = await Promise.all(jobs);
    out.recent = recent.map(reportOut).map((o) => ({ id: o.id, user_name: o.user_name, user_designation: o.user_designation || '', department_name: o.department_name, company_name: o.company_name, report_date: o.report_date, updated_at: o.updated_at, status: statusOf(o) || '' }));
    out.pending = pending;

    if (canSeeOthers) {
      const reps = repRows.map(reportOut);
      const ids = new Set(people.map((p) => p.id));
      const subBy = {}; // date -> Set(user ids)
      for (const r of reps) if (ids.has(r.user_id)) (subBy[r.report_date] ||= new Set()).add(r.user_id);
      const subToday = subBy[date] || new Set();
      out.totals = { people: people.length, submitted: subToday.size };
      out.week = days.map((d) => ({ date: d, submitted: (subBy[d] || new Set()).size, people: people.length }));

      // progress per company (multi-company viewers) or per department
      const byCompany = allCompanies(u) && new Set(people.map((p) => p.company_id)).size !== 1;
      const groups = new Map();
      const addGroup = (key, init) => { if (!groups.has(key)) groups.set(key, { ...init, people: 0, submitted: 0 }); return groups.get(key); };
      if (byCompany) for (const c of companies) addGroup(c.id, { id: c.id, name: c.name, type: 'company' });
      for (const p of people) {
        const g = byCompany ? addGroup(p.company_id, { id: p.company_id, name: p.company_name, type: 'company' })
          : addGroup(p.dept_id, { id: p.dept_id, name: p.dept_name, sub: p.company_name, type: 'dept' });
        g.people++; if (subToday.has(p.id)) g.submitted++;
      }
      out.groups = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
      out.groupType = byCompany ? 'company' : 'dept';
      out.missing = people.filter((p) => !subToday.has(p.id))
        .sort((a, b) => a.company_name.localeCompare(b.company_name) || a.dept_name.localeCompare(b.dept_name) || a.name.localeCompare(b.name))
        .map((p) => ({ id: p.id, name: p.name, dept: p.dept_name, company: p.company_name, dept_id: p.dept_id }));

      const dayReps = reps.filter((r) => r.report_date === date);
      // today's reports flagged by their own Status answer
      out.attention = dayReps.map((r) => {
        const status = statusOf(r);
        if (!status || !ATTENTION_RE.test(status)) return null;
        const sumF = r.fields.find((f) => /in short/i.test(f.label)) || r.fields.find((f) => f.type === 'textarea' && r.data[f.id]);
        return { id: r.id, user_name: r.user_name, department_name: r.department_name, company_name: r.company_name, status, summary: sumF ? String(r.data[sumF.id] || '') : '' };
      }).filter(Boolean);
      // how people rated their day
      const counts = {};
      for (const r of dayReps) { const s = statusOf(r) || 'No status'; counts[s] = (counts[s] || 0) + 1; }
      out.statusCounts = Object.entries(counts).map(([status, n]) => ({ status, n }))
        .sort((a, b) => statusRank(a.status) - statusRank(b.status) || b.n - a.n);
    }

    // the viewer's own reporting (everyone except Super Admin)
    if (u.role !== 'super_admin' && u.department_id) {
      const rows = await db.all('SELECT id, report_date FROM reports WHERE user_id = ? AND report_date >= ? ORDER BY report_date DESC', [u.id, shiftDate(date, -400)]);
      const mine = new Set(rows.map((r) => r.report_date));
      const todayRep = rows.find((r) => r.report_date === date);
      let streak = 0, d = mine.has(date) ? date : shiftDate(date, -1);
      while (mine.has(d)) { streak++; d = shiftDate(d, -1); }
      out.me = { submitted: !!todayRep, report_id: todayRep ? todayRep.id : null, streak, month: [...mine].filter((x) => x.slice(0, 7) === date.slice(0, 7) && x <= date).length };
    }
    res.json(out);
  });

  // who marked which tagged line done, with their "what was done" note (shown on the report)
  const doneNotes = async (reportId) => db.all(`SELECT p.field_id, p.note, p.done_at, u.id AS user_id, u.name, u.designation
    FROM pending_done p JOIN users u ON u.id = p.user_id WHERE p.report_id = ? ORDER BY p.done_at`, [reportId]);
  app.get('/api/pending', auth, async (req, res) => res.json(await pendingOnMe(req.user)));
  // people I can @mention (for the autocomplete)
  app.get('/api/mentionable', auth, async (req, res) => {
    res.json((await mentionable(req.user)).filter((p) => p.id !== req.user.id || req.user.role !== 'super_admin')
      .map((p) => ({ id: p.id, name: p.name, role: p.role, designation: p.designation || '', department_name: p.department_name, company_name: p.company_name, me: p.id === req.user.id })));
  });
  // mark a pending item as done (or undo) - allowed if I can see the report or the answer @mentions me
  app.post('/api/pending/done', auth, async (req, res) => {
    const { report_id, field_id, undo } = req.body || {};
    const note = String((req.body || {}).note || '').trim().replace(/\r\n?/g, '\n').slice(0, 1000);
    if (!undo && note.length < 3) return bad(res, 'Write a short note on what was done before marking it done.');
    const v = visClause(req.user);
    const r = await db.get(`${REPORT_SELECT} WHERE r.id = ?`, [Number(report_id)]);
    const visible = r && await db.get(`${REPORT_SELECT} WHERE r.id = ? AND ${v.sql}`, [r.id, ...v.args]);
    const mentioned = r && mentionIds(answerText(JSON.parse(r.data)[field_id])).includes(req.user.id);
    if (!r || !(visible || mentioned) || !JSON.parse(r.fields_snapshot).some((f) => f.id === field_id)) return bad(res, 'Item not found', 404);
    if (undo) await db.run('DELETE FROM pending_done WHERE user_id = ? AND report_id = ? AND field_id = ?', [req.user.id, r.id, field_id]);
    else await db.run(`INSERT INTO pending_done (user_id, report_id, field_id, done_at, note) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user_id, report_id, field_id) DO UPDATE SET note = excluded.note, done_at = excluded.done_at`, [req.user.id, r.id, field_id, nowUtc(), note]);
    res.json({ ok: true });
  });

  // --- Filter options: the people whose reports this viewer may see ---
  app.get('/api/people', auth, async (req, res) => {
    const v = visClause(req.user);
    const where = ['u.department_id IS NOT NULL', v.sql]; const args = [...v.args];
    if (req.query.company_id) { where.push('d.company_id = ?'); args.push(Number(req.query.company_id)); }
    if (req.query.department_id) { where.push('u.department_id = ?'); args.push(Number(req.query.department_id)); }
    res.json(await db.all(`SELECT u.id, u.name, u.role, u.designation, u.active, d.id AS department_id, d.name AS department_name, d.company_id
      FROM users u JOIN departments d ON d.id = u.department_id WHERE ${where.join(' AND ')} ORDER BY u.name`, args));
  });

  // --- PDF / CSV downloads (same visibility rules as viewing) ---
  app.get('/api/reports/:id/pdf', auth, async (req, res) => {
    const v = visClause(req.user);
    const r = await db.get(`${REPORT_SELECT} WHERE r.id = ? AND ${v.sql}`, [Number(req.params.id), ...v.args]);
    if (!r) return bad(res, 'Report not found, or you are not allowed to see it', 404);
    await sendReportPdf(res, { ...reportOut(r), done: await doneNotes(r.id) });
  });
  // combined PDFs: attach the "what was done" notes to every report
  const withDone = async (reports) => {
    if (!reports.length) return reports;
    const rows = await db.all(`SELECT p.report_id, p.field_id, p.note, p.done_at, u.name FROM pending_done p JOIN users u ON u.id = p.user_id
      WHERE p.report_id IN (${reports.map(() => '?').join(',')}) ORDER BY p.done_at`, reports.map((r) => r.id));
    return reports.map((r) => ({ ...r, done: rows.filter((x) => x.report_id === r.id) }));
  };
  app.get('/api/departments/:id/export.pdf', auth, async (req, res) => {
    const d = await getDept(req.params.id);
    if (!d) return bad(res, 'Department not found', 404);
    if (!canViewDept(req.user, d)) return bad(res, 'Not allowed', 403);
    const range = pdfRange(req.query);
    const reports = await withDone((await queryReports(req.user, { from: range.from, to: range.to, user_id: req.query.user_id, department_id: d.id })).sort(byDateDeptName));
    await sendReportsPdf(res, { title: `${d.name} - Daily Reports`, subtitle: `${d.company_name}  ·  ${range.label}`, filename: `${d.company_name}-${d.name}-${range.from}${range.to !== range.from ? '-to-' + range.to : ''}`, reports });
  });
  // any filter combination from the Reports page: company / department / person / dates
  app.get('/api/reports.pdf', auth, async (req, res) => {
    const range = pdfRange(req.query);
    const q = { from: range.from, to: range.to, company_id: req.query.company_id, department_id: req.query.department_id, user_id: req.query.user_id };
    const reports = await withDone((await queryReports(req.user, q)).sort(byDateDeptName));
    const parts = [];
    if (q.company_id) { const c = await db.get('SELECT name FROM companies WHERE id = ?', [Number(q.company_id)]); if (c) parts.push(c.name); }
    if (q.department_id) { const d = await db.get('SELECT name FROM departments WHERE id = ?', [Number(q.department_id)]); if (d) parts.push(d.name); }
    if (q.user_id && reports[0]) parts.push(reports[0].user_name);
    const label = parts.join(' - ') || 'All reports';
    await sendReportsPdf(res, { title: `${label} - Daily Reports`, subtitle: range.label, filename: `${label}-${range.from}${range.to !== range.from ? '-to-' + range.to : ''}`, reports });
  });
  app.get('/api/companies/:id/export.pdf', auth, async (req, res) => {
    const c = await db.get('SELECT * FROM companies WHERE id = ?', [Number(req.params.id)]);
    if (!c) return bad(res, 'Company not found', 404);
    if (!canViewCompany(req.user, c.id)) return bad(res, 'Not allowed', 403);
    const range = pdfRange(req.query);
    const reports = await withDone((await queryReports(req.user, { from: range.from, to: range.to, company_id: c.id })).sort(byDateDeptName));
    await sendReportsPdf(res, { title: `${c.name} - Daily Reports`, subtitle: range.label, filename: `${c.name}-${range.from}${range.to !== range.from ? '-to-' + range.to : ''}`, reports });
  });
  app.get('/api/departments/:id/export.csv', auth, async (req, res) => {
    const d = await getDept(req.params.id);
    if (!d) return bad(res, 'Department not found', 404);
    if (!canViewDept(req.user, d)) return bad(res, 'Not allowed', 403);
    const reports = await queryReports(req.user, { ...req.query, department_id: d.id });
    const cols = d.fields.filter((f) => f.type !== 'section');
    for (const r of reports) for (const f of r.fields) if (f.type !== 'section' && !cols.find((c) => c.id === f.id)) cols.push(f);
    const esc = (v) => {
      let s = plainMentions(Array.isArray(v) ? v.join('; ') : String(v ?? ''));
      if (/^[=+\-@]/.test(s)) s = "'" + s; // avoid spreadsheet formula injection
      return `"${s.replace(/"/g, '""')}"`;
    };
    const head = []; const getters = [];
    for (const c of cols) {
      head.push(c.label); getters.push((r) => r.data[c.id]);
      if (c.type === 'number' && (c.details || reports.some((r) => r.data[`${c.id}__items`]))) {
        head.push(`${c.label} (details)`); getters.push((r) => (r.data[`${c.id}__items`] || []).map((t, i) => `${i + 1}. ${t}`));
      }
    }
    const lines = [['Company', 'Department', 'Date', 'Member', 'Designation', 'Last updated (UTC)', ...head].map(esc).join(',')];
    for (const r of reports) lines.push([d.company_name, d.name, r.report_date, r.user_name, r.user_designation, r.updated_at, ...getters.map((g) => g(r))].map(esc).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${`${d.company_name}-${d.name}`.replace(/[^a-z0-9]+/gi, '-')}-reports.csv"`);
    res.send('﻿' + lines.join('\r\n'));
  });

  // --- static frontend (Netlify serves /public itself, so the function skips this) ---
  if (serveStatic) app.use(express.static(path.join(__dirname, 'public')));
  app.use('/api', (req, res) => bad(res, 'Not found', 404));
  if (serveStatic) app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
  app.use((err, req, res, next) => { console.error(err); if (!res.headersSent) bad(res, 'Server error', 500); }); // eslint-disable-line no-unused-vars
  return app;
}

module.exports = { createApp };
