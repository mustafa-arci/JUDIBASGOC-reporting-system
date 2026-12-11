// Multi-company Daily Report Portal - frontend (plain JS, no build step)
// Flow: Companies (#/) -> Company (#/company/:id) -> Department (#/dept/:id) -> Report (#/report/:id)

const S = { user: null, today: '' };
const $app = document.getElementById('app');

const ROLE_LABEL = {
  super_admin: 'Super Admin', director: 'Director', asst_director: 'Asst. Director',
  management: 'C-D & Management', hr: 'HR', team_lead: 'Team Lead', employee: 'Employee',
  observer: 'Secret Viewer',
};
const ROLE_HELP = {
  director: 'Views every report in every company. Submits own daily report.',
  asst_director: 'Views every report in every company. Submits own daily report.',
  management: "CEO, Manager or Executive of one company. Views every report in their own company and can edit its departments' report forms. Submits own daily report.",
  hr: "Views reports of every company, except Director and Asst. Director reports and departments hidden from HR (Finance). Sees the complete team of every company and can add or edit anyone except Super Admins. Can edit the report forms of the departments it can see. Submits own daily report.",
  team_lead: "Views their own department's reports (not leadership's). Submits own daily report.",
  employee: 'Submits and views their own daily reports.',
  super_admin: 'Manages companies, departments, forms and users. Sees everything. Does not submit reports.',
  observer: '🔒 Hidden. Views every report in every company, read-only. Does not submit reports. Only you (Super Admin) can see, add or edit this person: they never appear in team lists, @tag lists or anywhere else.',
};

// ---------- utils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const qs = (sel, root = document) => root.querySelector(sel);
const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- @mentions ----------
// Stored as @[Full Name](userId); shown as a highlighted tag; typed as "@Full Name".
const MENTION_RE = /@\[([^\]\n]{1,80})\]\((\d+)\)/g;
const plainMentions = (t) => String(t ?? '').replace(MENTION_RE, '@$1');
const mentionHtml = (t) => esc(t).replace(MENTION_RE, (m, n, id) => `<span class="mention${S.user && Number(id) === S.user.id ? ' me' : ''}">@${n}</span>`);
let mentionPeople = null;
async function loadMentionable() { if (!mentionPeople) mentionPeople = await api('GET', '/api/mentionable'); return mentionPeople; }
// type "@" in any text box marked data-mention to pick a person
function attachMentions(root = document) {
  qsa('.mention-box').forEach((b) => b.remove());
  const box = document.createElement('div');
  box.className = 'mention-box'; box.hidden = true; box.setAttribute('role', 'listbox');
  document.body.appendChild(box);
  let target = null, start = 0, matches = [], idx = 0;
  const close = () => { box.hidden = true; target = null; };
  const render = () => {
    box.innerHTML = matches.map((p, i) => `<div class="mention-opt ${i === idx ? 'on' : ''}" data-i="${i}" role="option">
      <b>${esc(p.name)}</b><span class="small muted"> ${esc(p.designation || ROLE_LABEL[p.role] || '')}${p.department_name ? ' · ' + esc(p.department_name) : ''}${p.me ? ' · you' : ''}</span></div>`).join('');
  };
  const pick = (p) => {
    const el = target; if (!el) return;
    const caret = el.selectionStart;
    const before = el.value.slice(0, start), after = el.value.slice(caret);
    const ins = '@' + p.name + ' ';
    el.value = before + ins + after;
    const pos = before.length + ins.length;
    el.setSelectionRange(pos, pos); close(); el.focus();
  };
  const update = (el) => {
    if (!mentionPeople) return;
    const caret = el.selectionStart;
    const m = el.value.slice(0, caret).match(/(^|[\s(,;:])@([^\n@]{0,40})$/u);
    if (!m) return close();
    const q = m[2].toLowerCase();
    if (mentionPeople.some((p) => q.startsWith(p.name.toLowerCase() + ' '))) return close(); // already finished
    matches = mentionPeople.filter((p) => p.name.toLowerCase().includes(q.trim())).slice(0, 8);
    if (!matches.length) return close();
    target = el; start = caret - m[2].length - 1; idx = 0; render();
    const r = el.getBoundingClientRect();
    box.style.left = `${r.left + window.scrollX}px`; box.style.top = `${r.bottom + window.scrollY + 4}px`;
    box.style.width = `${Math.min(Math.max(r.width, 240), 380)}px`; box.hidden = false;
  };
  qsa('[data-mention]', root).forEach((el) => {
    el.addEventListener('input', () => update(el));
    el.addEventListener('keydown', (e) => {
      if (box.hidden || target !== el) return;
      if (e.key === 'ArrowDown') { idx = Math.min(idx + 1, matches.length - 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { idx = Math.max(idx - 1, 0); render(); e.preventDefault(); }
      else if ((e.key === 'Enter' || e.key === 'Tab') && matches[idx]) { pick(matches[idx]); e.preventDefault(); }
      else if (e.key === 'Escape') close();
    });
    el.addEventListener('blur', () => setTimeout(close, 150));
  });
  box.addEventListener('mousedown', (e) => { const o = e.target.closest('[data-i]'); if (o) { e.preventDefault(); pick(matches[Number(o.dataset.i)]); } });
}

// ---------- light / dark theme ----------
const currentTheme = () => document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
const themeLabel = () => (currentTheme() === 'dark' ? '☀️ Light theme' : '🌙 Dark theme');
function bindThemeToggle() {
  const el = qs('#themeToggle'); if (!el) return;
  el.textContent = themeLabel();
  el.onclick = (e) => {
    e.preventDefault();
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (er) { /* private mode: theme just won't be remembered */ }
    el.textContent = themeLabel();
  };
}
const authThemeButton = () => `<button type="button" class="theme-toggle sm" id="themeToggle"></button>`;

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && S.user) { S.user = null; go('#/login'); }
    throw new Error(j.error || 'Something went wrong');
  }
  return j;
}
let toastTimer;
function toast(msg, error = false) {
  const t = qs('#toast');
  t.textContent = msg; t.className = 'toast' + (error ? ' error' : ''); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 3200);
}
function go(hash) { if (location.hash === hash) router(); else location.hash = hash; }
function hashQuery() { const i = location.hash.indexOf('?'); return new URLSearchParams(i >= 0 ? location.hash.slice(i + 1) : ''); }
function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtTime(sqlUtc) { return sqlUtc ? new Date(sqlUtc.replace(' ', 'T') + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
function addDays(iso, n) {
  const t = new Date(iso + 'T00:00'); t.setDate(t.getDate() + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

// ---------- role helpers ----------
const role = () => S.user && S.user.role;
const isSuper = () => role() === 'super_admin';
const seesAll = () => ['super_admin', 'observer', 'director', 'asst_director'].includes(role());
// HR (one department in Judibas GOC) works across every company, minus leadership reports
const allCompanies = () => seesAll() || role() === 'hr';
const managesUsers = () => isSuper() || role() === 'hr';
// report forms: Super Admin (everything), C-D & Management (own company), HR (departments it can see)
const editsForms = () => isSuper() || ['management', 'hr'].includes(role());
const submitsReports = () => S.user && !['super_admin', 'observer'].includes(role());
function homeHash() { return '#/dashboard'; }
function reportsHash() {
  if (allCompanies()) return '#/';
  if (['management', 'hr'].includes(role()) && S.user.company_id) return `#/company/${S.user.company_id}`;
  if (role() === 'team_lead' && S.user.department_id) return `#/dept/${S.user.department_id}`;
  return '#/my';
}
// breadcrumb links only where the viewer is allowed to go
const canOpenCompanies = () => allCompanies();
const canOpenCompany = (cid) => allCompanies() || (['management', 'hr', 'team_lead'].includes(role()) && S.user.company_id === cid);
const canOpenDept = (dept) => allCompanies() || (['management', 'hr'].includes(role()) && S.user.company_id === dept.company_id) || (role() === 'team_lead' && S.user.department_id === dept.id);
function trail({ company, dept, last }) {
  const items = [];
  items.push(canOpenCompanies() ? { label: 'Companies', href: '#/' } : { label: 'Companies' });
  if (company) items.push(canOpenCompany(company.id) ? { label: company.name, href: `#/company/${company.id}` } : { label: company.name });
  if (dept) items.push(canOpenDept(dept) ? { label: dept.name, href: `#/dept/${dept.id}` } : { label: dept.name });
  if (last) items.push({ label: last });
  if (items.length) delete items[items.length - 1].href;
  return crumbs(items);
}
function crumbs(items) {
  return `<div class="crumbs">${items.map((it, i) => (it.href ? `<a href="${it.href}">${esc(it.label)}</a>` : esc(it.label)) + (i < items.length - 1 ? '<span class="sep">›</span>' : '')).join('')}</div>`;
}
const roleBadge = (r) => (['director', 'asst_director', 'management'].includes(r) ?`<span class="badge">${ROLE_LABEL[r]}</span>` : r === 'hr' || r === 'team_lead' ? `<span class="badge grey">${ROLE_LABEL[r]}</span>` : '');

// ---------- layout ----------
function shell(content) {
  const h = (location.hash && location.hash !== '#' ? location.hash : '#/dashboard').split('?')[0];
  const link = (href, label, match) => `<a href="${href}" class="${(match ? match(h) : h === href) ? 'on' : ''}">${label}</a>`;
  const browse = (x) => x === '#/' || x.startsWith('#/company') || x.startsWith('#/dept') || x.startsWith('#/report/');
  const pendBadge = S.pendingCount ? ` <span class="nav-badge" title="${S.pendingCount} pending on you">${S.pendingCount}</span>` : '';
  let nav = link('#/dashboard', `📊 Dashboard${pendBadge}`) + link('#/reports', '🔎 Reports');
  if (allCompanies()) nav += link('#/', '🏢 All companies', browse);
  else if (['management', 'hr'].includes(role())) nav += link(`#/company/${S.user.company_id}`, '🏢 My company', browse);
  else if (role() === 'team_lead') nav += link(`#/dept/${S.user.department_id}`, '👥 My team', browse);
  if (submitsReports()) nav += link('#/my', '📝 My daily report');
  if (isSuper()) nav += `<div class="sec">Super Admin</div>
    ${link('#/admin/companies', 'Companies')}
    ${link('#/admin/departments', 'Departments & forms', (x) => x.startsWith('#/admin/dep'))}
    ${link('#/admin/users', 'Team members')}
    ${link('#/admin/logins', 'Login activity')}`;
  else if (role() === 'hr') nav += `<div class="sec">HR</div>${link('#/admin/users', '👤 Team members')}${link('#/admin/logins', '🔐 Login activity')}${link('#/admin/departments', '📝 Department forms', (x) => x.startsWith('#/admin/dep'))}`;
  else if (role() === 'management') nav += `<div class="sec">C-D & Management</div>${link('#/admin/departments', '📝 Department forms', (x) => x.startsWith('#/admin/dep'))}`;
  $app.innerHTML = `
  <div class="shell">
    <nav class="side">
      <div class="logo"><img src="/logo-white.png" alt="Judibas G.O.C"></div>
      <div class="brand">Daily Reports<small>${esc(S.user.company_name || (allCompanies() ? 'All companies' : ''))}</small></div>
      ${nav}
      <div class="sec">Account</div>
      ${link('#/account', 'Change password')}
      <a href="#" id="themeToggle"></a>
      <div class="me"><b>${esc(S.user.name)}</b>${S.user.designation ? `${esc(S.user.designation)}<br>` : ''}${ROLE_LABEL[role()]}${S.user.department_name ? ` · ${esc(S.user.department_name)}` : ''}
        <div><button class="sm" id="logout">Log out</button></div></div>
    </nav>
    <main class="main">${content}</main>
  </div>`;
  qs('#logout').onclick = async () => { await api('POST', '/api/logout'); S.user = null; S.pendingCount = 0; go('#/login'); };
  bindThemeToggle();
}

// ---------- form rendering ----------
function renderField(f, value, prefix = 'fld') {
  const name = `${prefix}_${f.id}`;
  const req = f.required ? ' <span class="req">*</span>' : '';
  const help = f.help ? `<div class="help">${esc(f.help)}</div>` : '';
  if (f.type === 'section') return `<div class="fsec"><h3>${esc(f.label)}</h3>${help}</div>`;
  const v = value ?? '';
  let input;
  switch (f.type) {
    case 'textarea': input = `<textarea name="${name}" data-mention>${esc(plainMentions(v))}</textarea>`; break;
    case 'number': input = `<input type="number" step="any" name="${name}" value="${esc(v)}">`; break;
    case 'date': input = `<input type="date" name="${name}" value="${esc(v)}">`; break;
    case 'time': input = `<input type="time" name="${name}" value="${esc(v)}">`; break;
    case 'select':
      input = `<select name="${name}"><option value="">— Select —</option>${(f.options || []).map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`; break;
    case 'checkboxes': {
      const arr = Array.isArray(value) ? value : [];
      input = (f.options || []).map((o) => `<label class="check"><input type="checkbox" name="${name}" value="${esc(o)}" ${arr.includes(o) ? 'checked' : ''}> <span>${esc(o)}</span></label>`).join(''); break;
    }
    case 'yesno':
      input = `<div class="actions">${['yes', 'no'].map((o) => `<label class="check"><input type="radio" name="${name}" value="${o}" ${v === o ? 'checked' : ''}> <span>${o === 'yes' ? 'Yes' : 'No'}</span></label>`).join('')}</div>`; break;
    case 'rating':
      input = `<div class="rating">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${name}" value="${n}" ${String(v) === String(n) ? 'checked' : ''}><span>${n} ★</span></label>`).join('')}</div>`; break;
    default: input = `<input type="text" name="${name}" value="${esc(plainMentions(v))}" data-mention autocomplete="off">`;
  }
  const tag = f.mention ? ' <span class="at-tag" title="Every line must @tag the person it is pending on">@ tag who</span>' : '';
  return `<label class="f"><span>${esc(f.label)}${req}${tag}</span>${input}${help}</label>`;
}
function readFields(form, fields, prefix = 'fld') {
  const data = {};
  for (const f of fields) {
    const name = `${prefix}_${f.id}`;
    if (f.type === 'section') continue;
    if (f.type === 'checkboxes') data[f.id] = qsa(`[name="${name}"]:checked`, form).map((i) => i.value);
    else if (f.type === 'yesno' || f.type === 'rating') { const c = qs(`[name="${name}"]:checked`, form); data[f.id] = c ? c.value : ''; }
    else { const el = form.elements[name]; data[f.id] = el ? el.value : ''; }
  }
  return data;
}
function showAnswer(f, v) {
  if (f.type === 'section') return `<div class="fsec"><h3>${esc(f.label)}</h3></div>`;
  let out;
  if (f.type === 'checkboxes') out = (v || []).length ? v.map(esc).join(', ') : '';
  else if (f.type === 'yesno') out = v === 'yes' ? 'Yes' : v === 'no' ? 'No' : '';
  else if (f.type === 'rating') out = v ? '★'.repeat(Number(v)) + '☆'.repeat(5 - Number(v)) + ` (${v}/5)` : '';
  else if (f.type === 'date') out = v ? esc(fmtDate(v)) : '';
  else out = mentionHtml(v);
  return `<div class="answer"><div class="q">${esc(f.label)}</div><div class="a">${out || '<span class="muted">—</span>'}</div></div>`;
}
function summary(r) {
  const f = r.fields.find((x) => ['text', 'textarea'].includes(x.type) && r.data[x.id]) || r.fields[0];
  if (!f) return '';
  const v = r.data[f.id];
  return `${esc(f.label)}: ${esc(plainMentions(Array.isArray(v) ? v.join(', ') : v))}`;
}
const progress = (sub, mem) => `<div class="bar"><i style="width:${mem ? Math.round((sub / mem) * 100) : 0}%"></i></div>
  <div class="small"><b>${sub}</b> / ${mem} submitted</div>`;

// ---------- setup / login ----------
function viewSetup() {
  $app.innerHTML = `<div class="auth"><form class="panel" id="f">
    <img class="logo for-light" src="/logo.png" alt="Judibas G.O.C"><img class="logo for-dark" src="/logo-white.png" alt="Judibas G.O.C"><h1>Welcome</h1><p class="muted">Create the <b>Super Admin</b> account. You'll add companies, departments and team members next.</p>
    ${S.setupCodeRequired ? `<label class="f"><span>Setup code</span><input type="text" name="setup_code" required autocomplete="off" placeholder="XXXX-XXXX-XXXX" style="text-transform:uppercase;letter-spacing:.08em"><div class="help">The one-time code you were given to set up this portal.</div></label>` : ''}
    <label class="f"><span>Your name</span><input type="text" name="name" required></label>
    <label class="f"><span>Your email (used to log in)</span><input type="email" name="email" required></label>
    <label class="f"><span>Password</span><input type="password" name="password" minlength="8" required><div class="help">At least 8 characters.</div></label>
    <div class="err" id="err"></div><button style="width:100%">Create Super Admin</button></form>${authThemeButton()}</div>`;
  bindThemeToggle();
  qs('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/setup', Object.fromEntries(new FormData(e.target))); go('#/admin/companies'); }
    catch (er) { qs('#err').textContent = er.message; }
  };
}
function viewLogin() {
  $app.innerHTML = `<div class="auth"><form class="panel" id="f">
    <img class="logo for-light" src="/logo.png" alt="Judibas G.O.C"><img class="logo for-dark" src="/logo-white.png" alt="Judibas G.O.C"><h1>Daily Reports</h1><p class="muted">Log in to submit and view daily reports.</p>
    <label class="f"><span>Email</span><input type="email" name="email" required autofocus></label>
    <label class="f"><span>Password</span><input type="password" name="password" required></label>
    <div class="err" id="err"></div><button style="width:100%">Log in</button>
    <p class="help" style="text-align:center;margin-top:14px">Forgot your password? Ask your Super Admin to reset it.</p></form>${authThemeButton()}</div>`;
  bindThemeToggle();
  qs('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/login', Object.fromEntries(new FormData(e.target))); go('#/dashboard'); }
    catch (er) { qs('#err').textContent = er.message; }
  };
}

// ---------- Dashboard (home page for everyone) ----------
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const statusBadge = (s) => /attention/i.test(s)
  ? `<span class="badge warn">⚠ ${esc(s)}</span>`
  : `<span class="badge bad">⛔ ${esc(s)}</span>`;

function weekChart(week) {
  // single series: share of people who submitted, per day (0-100%)
  const last = week.length - 1;
  return `<div class="chart" role="img" aria-label="Daily submission rate, last 7 days">
    <div class="chart-plot">
      <div class="chart-grid" style="bottom:100%"><span>100%</span></div>
      <div class="chart-grid" style="bottom:50%"><span>50%</span></div>
      ${week.map((d, i) => {
        const p = pct(d.submitted, d.people);
        const tip = `${fmtDate(d.date)} · ${d.submitted} of ${d.people} submitted (${p}%)`;
        return `<div class="chart-col" data-tip="${esc(tip)}" tabindex="0" aria-label="${esc(tip)}">
          ${i === last ? `<div class="chart-val" style="bottom:calc(${p}% + 4px)">${p}%</div>` : ''}
          <div class="chart-bar" style="height:${Math.max(p, d.submitted ? 2 : 0)}%"></div>
        </div>`;
      }).join('')}
    </div>
    <div class="chart-x">${week.map((d) => `<span>${new Date(d.date + 'T00:00').toLocaleDateString(undefined, { weekday: 'short' })}</span>`).join('')}</div>
    <div class="chart-tip" hidden></div>
  </div>`;
}
function bindChart() {
  const chart = qs('.chart'); if (!chart) return;
  const tip = qs('.chart-tip', chart);
  const show = (col) => {
    tip.textContent = col.dataset.tip; tip.hidden = false;
    const c = chart.getBoundingClientRect(), b = col.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(b.left - c.left + b.width / 2, 90), c.width - 90)}px`;
  };
  qsa('.chart-col', chart).forEach((col) => {
    col.onmouseenter = () => show(col); col.onfocus = () => show(col);
    col.onmouseleave = () => (tip.hidden = true); col.onblur = () => (tip.hidden = true);
  });
}

// red alert panel: work waiting on the person looking at the dashboard
function pendingPanel(p) {
  if (!p) return '';
  if (!p.count) {
    return `<div class="panel pend clear"><b>✓ Nothing is pending on you.</b>
      <span class="small muted">When someone @tags you on a pending task, it shows up here.</span></div>`;
  }
  const groups = [
    ['report', '⛔ Your daily report'],
    ['mention', '📌 Pending on you: tagged by others'],
    ['self', '🔁 Your own tasks: you tagged yourself'],
  ];
  const itemHtml = (it) => (it.kind === 'report'
    ? `<div class="pend-item"><div class="pend-body"><b>Today's report isn't submitted yet.</b>
         <div class="small muted">Submit it before the end of the day.</div></div>
         <div class="pend-actions"><a class="btn sm" href="#/my">Submit now →</a></div></div>`
    : `<div class="pend-item">
         <div class="pend-body"><div class="pend-text">${mentionHtml(it.text)}</div>
           <div class="small muted">${it.kind === 'self' ? `From your report on ${fmtDate(it.date)}`
             : `${esc(it.from)} ${roleBadge(it.from_role)} · ${esc(it.dept)}${allCompanies() ? ' · ' + esc(it.company) : ''} · ${fmtDate(it.date)}`} · <i>${esc(it.field)}</i></div></div>
         <div class="pend-actions">${it.can_open ? `<a class="btn ghost sm" href="#/report/${it.report_id}">Open</a>` : ''}
           <button type="button" class="sm done-btn" data-r="${it.report_id}" data-f="${esc(it.field_id)}">✓ Done</button></div>
       </div>`);
  return `<div class="panel pend">
    <div class="panel-head"><h2><span class="alert-dot" aria-hidden="true">!</span> Pending on you <span class="count-badge">${p.count}</span></h2>
      <span class="small muted">tasks you were @tagged on, last 14 days · mark done when handled</span></div>
    ${groups.map(([k, label]) => {
      const list = p.items.filter((i) => i.kind === k);
      return list.length ? `<div class="pend-group"><div class="pend-label">${label} <span class="small muted">(${list.length})</span></div>${list.map(itemHtml).join('')}</div>` : '';
    }).join('')}
    ${p.more ? `<p class="small muted">+ ${p.more} more older items</p>` : ''}
  </div>`;
}
function statusOverview(list, dayWord) {
  if (!list || !list.length) return `<p class="muted small">No reports ${dayWord} yet.</p>`;
  const total = list.reduce((a, s) => a + s.n, 0);
  const kind = (s) => (/off track|blocked|behind/i.test(s) ? ['⛔', 'bad'] : /attention/i.test(s) ? ['⚠', 'warn'] : /no status/i.test(s) ? ['–', 'grey'] : ['✓', 'ok']);
  return list.map(({ status, n }) => {
    const [icon, cls] = kind(status);
    return `<div class="srow"><span class="badge ${cls}">${icon} ${esc(status)}</span>
      <div class="bar s-${cls}"><i style="width:${pct(n, total)}%"></i></div><b>${n}</b></div>`;
  }).join('');
}

async function viewDashboard() {
  const date = hashQuery().get('date') || S.today;
  const d = await api('GET', `/api/dashboard?date=${date}`);
  S.pendingCount = d.pending ? d.pending.count : 0;
  const isToday = d.date === d.today;
  const dayWord = isToday ? 'today' : `on ${fmtDate(d.date)}`;
  const first = esc(String(S.user.name).split(' ')[0]);

  // my report banner (everyone except Super Admin). Today's missing report is shown in the red panel instead.
  let me = '';
  if (d.me) {
    // same-day rule: only today's report can be added or edited
    me = d.me.submitted
      ? `<div class="banner done"><div><b>✓ Your report for ${isToday ? 'today' : fmtDate(d.date)} is submitted.</b><div class="small muted">${isToday ? 'Thanks! You can still edit it until the end of today.' : 'Past reports are locked.'}</div></div>
          <div class="actions"><a class="btn ghost sm" href="#/report/${d.me.report_id}">View</a>${isToday ? `<a class="btn sm" href="#/my">Edit</a>` : ''}</div></div>`
      : isToday ? ''
      : `<div class="banner missed"><div><b>No report was submitted for ${fmtDate(d.date)}.</b><div class="small muted">Reports can only be submitted on the same day.</div></div></div>`;
  }

  // quick actions
  const qa = [];
  if (isSuper()) qa.push('<a class="btn ghost sm" href="#/admin/companies">+ Company</a>', '<a class="btn ghost sm" href="#/admin/dept/new">+ Department</a>', '<a class="btn ghost sm" href="#/admin/users">+ Team member</a>');
  if (role() === 'management') qa.push(`<a class="btn ghost sm" href="/api/companies/${S.user.company_id}/export.pdf?from=${d.date}&to=${d.date}" download>⬇ Company PDF</a>`);
  if (role() === 'hr') qa.push('<a class="btn ghost sm" href="#/admin/users">+ Team member</a>');
  if (role() === 'team_lead') qa.push(`<a class="btn ghost sm" href="/api/departments/${S.user.department_id}/export.pdf?from=${d.date}&to=${d.date}" download>⬇ Team PDF</a>`);
  if (d.canSeeOthers) qa.push(`<a class="btn ghost sm" href="${reportsHash()}">Browse reports</a>`);

  let body = '';
  if (d.canSeeOthers) {
    const t = d.totals; const missing = d.missing.length;
    const weekAvg = pct(d.week.reduce((a, w) => a + w.submitted, 0), d.week.reduce((a, w) => a + w.people, 0));
    const kpis = `<div class="kpis">
      <div class="kpi"><div class="kpi-label">Submitted ${dayWord}</div><div class="kpi-num">${t.submitted}<span>/ ${t.people}</span></div>
        <div class="bar"><i style="width:${pct(t.submitted, t.people)}%"></i></div><div class="small muted">${pct(t.submitted, t.people)}% of people</div></div>
      <div class="kpi"><div class="kpi-label">Still to submit</div><div class="kpi-num">${missing}</div><div class="small muted">${missing ? 'see the list below' : 'everyone is done 🎉'}</div></div>
      <div class="kpi"><div class="kpi-label">Need attention</div><div class="kpi-num">${d.attention.length}</div><div class="small muted">reports flagged by their status</div></div>
      <div class="kpi"><div class="kpi-label">7-day average</div><div class="kpi-num">${weekAvg}<span>%</span></div><div class="small muted">submission rate</div></div>
      <div class="kpi ${d.pending.count ? 'kpi-alert' : ''}"><div class="kpi-label">${d.pending.count ? '<span class="alert-dot sm">!</span> ' : ''}Pending on you</div><div class="kpi-num">${d.pending.count}</div><div class="small muted">${d.pending.count ? 'see the red panel above' : 'all clear ✓'}</div></div>
    </div>`;
    const groups = d.groups.length ? d.groups.map((g) => `
      <a class="grow" href="${g.type === 'company' ? `#/company/${g.id}?date=${d.date}` : `#/dept/${g.id}?from=${d.date}&to=${d.date}`}">
        <div class="grow-head"><b>${esc(g.name)}</b><span class="small muted">${g.submitted}/${g.people} · ${pct(g.submitted, g.people)}%</span></div>
        <div class="bar"><i style="width:${pct(g.submitted, g.people)}%"></i></div>
      </a>`).join('') : '<div class="empty">Nothing to show yet.</div>';
    const attention = d.attention.length ? d.attention.map((a) => `
      <a class="feed-item" href="#/report/${a.id}">
        <div class="feed-top"><b>${esc(a.user_name)}</b>${statusBadge(a.status)}</div>
        <div class="small muted">${esc(a.department_name)}${allCompanies() ? ' · ' + esc(a.company_name) : ''}</div>
        ${a.summary ? `<div class="small feed-text">${mentionHtml(a.summary)}</div>` : ''}
      </a>`).join('') : `<p class="muted small">No report ${dayWord} is marked "Needs Attention", "Off Track", "Blocked" or "Behind Target". 👍</p>`;
    const byDept = {};
    d.missing.forEach((m) => { const k = allCompanies() ? `${m.company} · ${m.dept}` : m.dept; (byDept[k] ||= []).push(m); });
    const missingHtml = missing ? Object.entries(byDept).map(([k, list]) => `
      <div class="miss-group"><div class="small muted">${esc(k)}</div>
        <div class="chips">${list.map((m) => `<span class="chip">${esc(m.name)}</span>`).join('')}</div></div>`).join('')
      : `<p class="muted small">Everyone has submitted ${dayWord}. 🎉</p>`;

    body = `${kpis}
      <div class="dash-grid">
        <div>
          <div class="panel"><div class="panel-head"><h2>${d.groupType === 'company' ? 'Companies' : 'Departments'} ${dayWord}</h2><span class="small muted">click to open</span></div>${groups}</div>
          <div class="panel"><div class="panel-head"><h2>How the day went</h2><span class="small muted">status people picked ${dayWord}</span></div>${statusOverview(d.statusCounts, dayWord)}</div>
          <div class="panel"><div class="panel-head"><h2>Last 7 days</h2><span class="small muted">share of people who submitted</span></div>${weekChart(d.week)}</div>
        </div>
        <div>
          <div class="panel"><div class="panel-head"><h2>⚠ Needs attention</h2></div>${attention}</div>
          <div class="panel"><div class="panel-head"><h2>Not submitted yet</h2><span class="small muted">${missing} ${missing === 1 ? 'person' : 'people'}</span></div><div class="miss ${missing > 12 ? 'collapsed' : ''}">${missingHtml}</div>
            ${missing > 12 ? '<button class="ghost sm" id="showAll" type="button">Show everyone</button>' : ''}</div>
        </div>
      </div>`;
  } else if (d.me) {
    body = `<div class="kpis">
      <div class="kpi"><div class="kpi-label">Daily streak</div><div class="kpi-num">${d.me.streak}<span>day${d.me.streak === 1 ? '' : 's'}</span></div><div class="small muted">reports in a row</div></div>
      <div class="kpi"><div class="kpi-label">This month</div><div class="kpi-num">${d.me.month}</div><div class="small muted">reports submitted</div></div>
      <div class="kpi ${d.pending.count ? 'kpi-alert' : ''}"><div class="kpi-label">${d.pending.count ? '<span class="alert-dot sm">!</span> ' : ''}Pending on you</div><div class="kpi-num">${d.pending.count}</div><div class="small muted">${d.pending.count ? 'see the red panel above' : 'all clear ✓'}</div></div>
    </div>`;
  }

  const recent = d.recent.length ? d.recent.map((r) => `
    <a class="feed-item row" href="#/report/${r.id}">
      <div><b>${esc(r.user_name)}</b> <span class="small muted">${esc(r.department_name)}${allCompanies() ? ' · ' + esc(r.company_name) : ''}</span></div>
      <div class="small muted">${fmtDate(r.report_date)}</div>
    </a>`).join('') : '<p class="muted small">No reports yet.</p>';

  shell(`
    <div class="page-head">
      <div><h1>${greeting()}, ${first} 👋</h1>
        <div class="muted">${fmtDate(d.date)}${isToday ? ' · today' : ''}${S.user.company_name ? ' · ' + esc(S.user.company_name) : ''}</div></div>
      <div class="actions">${qa.join('')}
        <label class="f" style="margin:0"><span>Date</span><input type="date" id="d" value="${d.date}" max="${d.today}"></label></div>
    </div>
    ${pendingPanel(d.pending)}
    ${me}
    ${body}
    <div class="panel"><div class="panel-head"><h2>Recent activity</h2>${d.me ? '<a class="small" href="#/my">My reports →</a>' : ''}</div>${recent}</div>
  `);
  qs('#d').onchange = (e) => go(`#/dashboard?date=${e.target.value}`);
  // "✓ Done" asks for a short note on what was done (required) before it's marked done
  qsa('.done-btn').forEach((b) => (b.onclick = () => {
    const item = b.closest('.pend-item');
    if (item.querySelector('.done-form')) return item.querySelector('textarea').focus();
    b.style.display = 'none';
    item.insertAdjacentHTML('beforeend', `<form class="done-form">
      <label class="f" style="margin:0"><span>What was done? <span class="req">*</span></span>
        <textarea rows="2" required minlength="3" maxlength="1000" placeholder="e.g. Sent the portfolio samples to Emma by email"></textarea></label>
      <div class="err"></div>
      <div class="actions" style="margin:6px 0 0"><button class="sm">✓ Mark done</button><button type="button" class="ghost sm cancel">Cancel</button></div>
    </form>`);
    const form = item.querySelector('.done-form'); const ta = form.querySelector('textarea'); ta.focus();
    form.querySelector('.cancel').onclick = () => { form.remove(); b.style.display = ''; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const note = ta.value.trim();
      if (note.length < 3) { form.querySelector('.err').textContent = 'Write a short note on what was done.'; return ta.focus(); }
      form.querySelector('button').disabled = true;
      try {
        await api('POST', '/api/pending/done', { report_id: Number(b.dataset.r), field_id: b.dataset.f, note });
        toast('Marked as done ✓'); router();
      } catch (er) { form.querySelector('.err').textContent = er.message; form.querySelector('button').disabled = false; }
    };
  }));
  bindChart();
  const sa = qs('#showAll'); if (sa) sa.onclick = () => { qs('.miss').classList.remove('collapsed'); sa.remove(); };
}

// ---------- Reports page: filter by company / department / person / dates ----------
async function viewReports() {
  const q = hashQuery();
  const f = {
    company: q.get('company') || '', dept: q.get('dept') || '', user: q.get('user') || '',
    from: q.get('from') || addDays(S.today, -6), to: q.get('to') || S.today,
  };
  const others = role() !== 'employee';
  const multiCompany = allCompanies();
  const [companies, depts, people] = others ? await Promise.all([
    multiCompany ? api('GET', '/api/companies').then((x) => x.companies) : Promise.resolve([]),
    api('GET', `/api/departments${f.company ? `?company_id=${f.company}` : ''}`),
    api('GET', `/api/people?${new URLSearchParams({ ...(f.company && { company_id: f.company }), ...(f.dept && { department_id: f.dept }) })}`),
  ]) : [[], [], []];
  const params = new URLSearchParams({ from: f.from, to: f.to, ...(f.company && { company_id: f.company }), ...(f.dept && { department_id: f.dept }), ...(f.user && { user_id: f.user }) });
  const reports = await api('GET', `/api/reports?${params}`);

  const opt = (v, label, sel) => `<option value="${v}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(label)}</option>`;
  const range = f.from === f.to ? fmtDate(f.from) : `${fmtDate(f.from)} – ${fmtDate(f.to)}`;
  const people_ = new Set(reports.map((r) => r.user_id)).size;
  const chosen = [
    f.company && (companies.find((c) => String(c.id) === f.company) || {}).name,
    f.dept && (depts.find((d) => String(d.id) === f.dept) || {}).name,
    f.user && (people.find((p) => String(p.id) === f.user) || {}).name,
  ].filter(Boolean);

  shell(`
    <div class="page-head">
      <div>${crumbs([{ label: 'Reports' }])}<h1>Reports</h1>
        <div class="muted">${others ? 'Filter by company, department, person and dates.' : 'Your own reports. Pick the dates to see.'}</div></div>
      <div class="actions">
        ${f.dept ? `<a class="btn ghost sm" href="/api/departments/${f.dept}/export.csv?${new URLSearchParams({ from: f.from, to: f.to, ...(f.user && { user_id: f.user }) })}">Export CSV</a>` : ''}
        <a class="btn sm" href="/api/reports.pdf?${params}" download>⬇ Download PDF</a>
      </div>
    </div>
    <form class="panel filters" id="flt">
      ${multiCompany ? `<label class="f"><span>Company</span><select name="company">${opt('', 'All companies', f.company)}${companies.map((c) => opt(c.id, c.name, f.company)).join('')}</select></label>` : ''}
      ${others ? `<label class="f"><span>Department</span><select name="dept">${opt('', 'All departments', f.dept)}${depts.map((d) => opt(d.id, multiCompany && !f.company ? `${d.name} (${d.company_name})` : d.name, f.dept)).join('')}</select></label>
      <label class="f"><span>Person</span><select name="user">${opt('', 'Everyone', f.user)}${people.map((p) => opt(p.id, `${p.name}${p.active ? '' : ' (disabled)'}`, f.user)).join('')}</select></label>` : ''}
      <label class="f"><span>From</span><input type="date" name="from" value="${f.from}" max="${S.today}"></label>
      <label class="f"><span>To</span><input type="date" name="to" value="${f.to}" max="${S.today}"></label>
      <div class="quick">
        <button type="button" class="ghost sm" data-r="0">Today</button>
        <button type="button" class="ghost sm" data-r="6">Last 7 days</button>
        <button type="button" class="ghost sm" data-r="29">Last 30 days</button>
        <button type="button" class="ghost sm" data-r="month">This month</button>
        ${f.company || f.dept || f.user ? '<button type="button" class="ghost sm" id="clear">✕ Clear filters</button>' : ''}
      </div>
    </form>
    <div class="result-line"><b>${reports.length}</b> report${reports.length === 1 ? '' : 's'}${others ? ` from <b>${people_}</b> ${people_ === 1 ? 'person' : 'people'}` : ''} · ${range}${chosen.length ? ' · ' + chosen.map((c) => `<span class="badge">${esc(c)}</span>`).join(' ') : ''}</div>
    <div class="panel table-wrap" style="padding:0">
      ${reports.length ? `${isSuper() ? `<div class="del-bar"><label class="check"><input type="checkbox" id="selall"> <span>Select all ${reports.length}</span></label>
          <button type="button" class="ghost sm danger" id="delsel" disabled>🗑 Delete selected</button></div>` : ''}
        <table><thead><tr>${isSuper() ? '<th style="width:28px"></th>' : ''}<th>Date</th>${others ? '<th>Person</th>' : ''}<th>${multiCompany ? 'Company / Department' : 'Department'}</th><th>Summary</th><th></th></tr></thead><tbody>
        ${reports.map((r) => `<tr class="click" data-id="${r.id}">${isSuper() ? `<td><input type="checkbox" class="rsel" value="${r.id}" aria-label="Select report"></td>` : ''}<td style="white-space:nowrap">${fmtDate(r.report_date)}</td>
          ${others ? `<td><b>${esc(r.user_name)}</b> ${roleBadge(r.user_role)}${r.user_designation ? `<div class="small muted">${esc(r.user_designation)}</div>` : ''}</td>` : ''}
          <td>${multiCompany ? `${esc(r.company_name)}<div class="small muted">${esc(r.department_name)}</div>` : esc(r.department_name)}</td>
          <td class="trunc muted">${summary(r)}</td>
          <td><a class="btn ghost sm" href="/api/reports/${r.id}/pdf" download title="Download this report as PDF">PDF</a></td></tr>`).join('')}
      </tbody></table>` : `<div class="empty" style="border:0">No reports match these filters.</div>`}
    </div>
  `);

  const form = qs('#flt');
  const apply = (changes = {}) => {
    const cur = Object.fromEntries(new FormData(form));
    const next = { ...cur, ...changes };
    const p = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    go(`#/reports?${p}`);
  };
  // changing a broader filter resets the narrower ones, so choices always match
  form.addEventListener('change', (e) => {
    const n = e.target.name;
    if (n === 'company') apply({ dept: '', user: '' });
    else if (n === 'dept') apply({ user: '' });
    else apply();
  });
  form.onsubmit = (e) => { e.preventDefault(); apply(); };
  qsa('.quick [data-r]', form).forEach((b) => (b.onclick = () => {
    const r = b.dataset.r;
    apply(r === 'month' ? { from: S.today.slice(0, 8) + '01', to: S.today } : { from: addDays(S.today, -Number(r)), to: S.today });
  }));
  const clear = qs('#clear'); if (clear) clear.onclick = () => apply({ company: '', dept: '', user: '' });
  qsa('tr.click').forEach((tr) => (tr.onclick = (e) => { if (!e.target.closest('a, input, label') && !e.target.querySelector?.('.rsel')) go(`#/report/${tr.dataset.id}`); }));
  // Super Admin: select reports and delete them
  if (qs('#delsel')) {
    const boxes = qsa('.rsel');
    const sync = () => {
      const n = boxes.filter((b) => b.checked).length;
      qs('#delsel').disabled = !n; qs('#delsel').textContent = n ? `🗑 Delete ${n} selected` : '🗑 Delete selected';
      qs('#selall').checked = n === boxes.length; qs('#selall').indeterminate = n > 0 && n < boxes.length;
    };
    boxes.forEach((b) => (b.onchange = sync));
    qs('#selall').onchange = (e) => { boxes.forEach((b) => (b.checked = e.target.checked)); sync(); };
    qs('#delsel').onclick = async () => {
      const ids = boxes.filter((b) => b.checked).map((b) => Number(b.value));
      if (!confirm(`Delete ${ids.length} report${ids.length === 1 ? '' : 's'}?\n\nThis can't be undone.`)) return;
      qs('#delsel').disabled = true;
      try { const o = await api('POST', '/api/reports/delete', { ids }); toast(`${o.deleted} report${o.deleted === 1 ? '' : 's'} deleted`); router(); }
      catch (er) { toast(er.message); sync(); }
    };
  }
}

// ---------- 1. Companies ----------
async function viewCompanies() {
  if (!allCompanies()) return go(reportsHash());
  const date = hashQuery().get('date') || S.today;
  const o = await api('GET', `/api/companies?date=${date}`);
  const mem = o.companies.reduce((a, c) => a + c.members, 0), sub = o.companies.reduce((a, c) => a + c.submitted, 0);
  shell(`
    <div class="page-head">
      <div>${crumbs([{ label: 'Companies' }])}<h1>All companies</h1>
        <div class="muted">${sub} of ${mem} people submitted for ${fmtDate(date)}</div></div>
      <div class="actions">
        ${isSuper() ? '<a class="btn ghost" href="#/admin/companies">+ Add company</a>' : ''}
        <label class="f" style="margin:0"><span>Date</span><input type="date" id="d" value="${date}" max="${S.today}"></label>
      </div>
    </div>
    ${o.companies.length ? `<div class="grid">${o.companies.map((c) => `
      <a class="card" href="#/company/${c.id}?date=${date}">
        <div class="name">${esc(c.name)}</div>
        <div class="muted small">${c.departments} department${c.departments === 1 ? '' : 's'}</div>
        ${progress(c.submitted, c.members)}
      </a>`).join('')}</div>`
      : `<div class="empty">No companies yet.${isSuper() ? ' <a href="#/admin/companies">Add the first one</a>.' : ''}</div>`}
  `);
  qs('#d').onchange = (e) => go(`#/?date=${e.target.value}`);
}

// ---------- 2. Company ----------
async function viewCompany(id) {
  const date = hashQuery().get('date') || S.today;
  const c = await api('GET', `/api/companies/${id}?date=${date}`);
  if (role() === 'team_lead') return go(`#/dept/${S.user.department_id}`);
  const mem = c.departments.reduce((a, d) => a + d.members, 0), sub = c.departments.reduce((a, d) => a + d.submitted, 0);
  shell(`
    <div class="page-head">
      <div>${trail({ company: c })}<h1>${esc(c.name)}</h1>
        <div class="muted">${sub} of ${mem} people submitted for ${fmtDate(date)}${role() === 'hr' ? ' · Director, Asst. Director and Finance reports are not shown to HR' : ''}</div></div>
      <div class="actions">
        ${isSuper() ? `<a class="btn ghost" href="#/admin/dept/new?company=${c.id}">+ Add department</a>` : ''}
        <a class="btn" href="/api/companies/${c.id}/export.pdf?from=${date}&to=${date}" download>Download PDF</a>
        <label class="f" style="margin:0"><span>Date</span><input type="date" id="d" value="${date}" max="${S.today}"></label>
      </div>
    </div>
    ${c.departments.length ? `<div class="grid">${c.departments.map((d) => `
      <a class="card" href="#/dept/${d.id}?from=${date}&to=${date}">
        <div class="name">${esc(d.name)}</div>
        <div class="muted small">${esc(d.description || `${d.field_count} question form`)}</div>
        ${progress(d.submitted, d.members)}
        <div class="small muted">${d.total_reports} reports total</div>
      </a>`).join('')}</div>`
      : `<div class="empty">No departments in this company yet.${isSuper() ? ` <a href="#/admin/dept/new?company=${c.id}">Add one</a>.` : ''}</div>`}
  `);
  qs('#d').onchange = (e) => go(`#/company/${id}?date=${e.target.value}`);
}

// ---------- 3. Department ----------
async function viewDept(id) {
  const q = hashQuery();
  const from = q.get('from') || S.today, to = q.get('to') || S.today, uid = q.get('user') || '';
  const [d, reports] = await Promise.all([
    api('GET', `/api/departments/${id}`),
    api('GET', `/api/reports?department_id=${id}&from=${from}&to=${to}${uid ? `&user_id=${uid}` : ''}`),
  ]);
  const company = { id: d.company_id, name: d.company_name };
  const submittedIds = new Set(reports.map((r) => r.user_id));
  const missing = from === to ? d.members.filter((m) => m.active && !submittedIds.has(m.id) && (!uid || String(m.id) === uid)) : [];
  const exportUrl = `/api/departments/${id}/export.csv?from=${from}&to=${to}${uid ? `&user_id=${uid}` : ''}`;
  const pdfUrl = exportUrl.replace('export.csv', 'export.pdf');
  shell(`
    <div class="page-head">
      <div>${trail({ company, dept: d })}<h1>${esc(d.name)}</h1>
        <div class="muted">${esc(d.company_name)}${d.description ? ' · ' + esc(d.description) : ''}</div></div>
      <div class="actions">
        ${isSuper() ? `<a class="btn ghost sm" href="#/admin/dept/${d.id}">Edit form</a>` : ''}
        <a class="btn ghost sm" href="${exportUrl}">Export CSV</a>
        <a class="btn sm" href="${pdfUrl}" download>Download PDF</a>
      </div>
    </div>
    <div class="panel"><form class="inline" id="filt">
      <label class="f"><span>From</span><input type="date" name="from" value="${from}"></label>
      <label class="f"><span>To</span><input type="date" name="to" value="${to}"></label>
      <label class="f"><span>Member</span><select name="user"><option value="">Everyone</option>
        ${d.members.map((m) => `<option value="${m.id}" ${String(m.id) === uid ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <button class="ghost">Apply</button>
      <button type="button" class="ghost" id="today">Today</button>
      <button type="button" class="ghost" id="last7">Last 7 days</button>
    </form></div>
    ${missing.length ? `<div class="panel"><h3>Not submitted yet (${missing.length})</h3>
      ${missing.map((m) => `<span class="badge warn" style="margin:2px">${esc(m.name)}</span>`).join(' ')}</div>` : ''}
    <div class="panel" style="padding:0">
      ${reports.length ? `<table><thead><tr><th>Date</th><th>Member</th><th>Summary</th><th>Last updated</th></tr></thead><tbody>
        ${reports.map((r) => `<tr class="click" data-id="${r.id}"><td>${fmtDate(r.report_date)}</td><td><b>${esc(r.user_name)}</b> ${roleBadge(r.user_role)}</td>
          <td class="trunc muted">${summary(r)}</td><td class="small muted">${fmtTime(r.updated_at)}</td></tr>`).join('')}
      </tbody></table>` : `<div class="empty" style="border:0">No reports for this period.</div>`}
    </div>
  `);
  qs('#filt').onsubmit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams(new FormData(e.target)); if (!p.get('user')) p.delete('user');
    go(`#/dept/${id}?${p}`);
  };
  qs('#today').onclick = () => go(`#/dept/${id}?from=${S.today}&to=${S.today}${uid ? `&user=${uid}` : ''}`);
  qs('#last7').onclick = () => go(`#/dept/${id}?from=${addDays(S.today, -6)}&to=${S.today}${uid ? `&user=${uid}` : ''}`);
  qsa('tr.click').forEach((tr) => (tr.onclick = () => go(`#/report/${tr.dataset.id}`)));
}

// ---------- 4. Report ----------
async function viewReport(id) {
  const r = await api('GET', `/api/reports/${id}`);
  const mine = r.user_id === S.user.id;
  shell(`
    <div class="page-head">
      <div>${trail({ company: { id: r.company_id, name: r.company_name }, dept: { id: r.department_id, company_id: r.company_id, name: r.department_name }, last: `${r.user_name} · ${r.report_date}` })}
        <h1>${esc(r.user_name)} ${roleBadge(r.user_role)}</h1>
        <div class="muted">${r.user_designation ? `<b class="designation">${esc(r.user_designation)}</b> · ` : ''}${esc(r.company_name)} · ${esc(r.department_name)} · Daily report for ${fmtDate(r.report_date)}</div></div>
      <div class="actions">
        ${mine && r.report_date === S.today ? `<a class="btn ghost sm" href="#/my">Edit my report</a>` : ''}
        <a class="btn sm" href="/api/reports/${r.id}/pdf" download>Download PDF</a>
        ${isSuper() ? '<button type="button" class="ghost sm danger" id="rdel">🗑 Delete report</button>' : ''}
      </div>
    </div>
    <div class="panel">
      ${r.fields.map((f) => showAnswer(f, r.data[f.id]) + (r.done || []).filter((d) => d.field_id === f.id).map((d) => `<div class="done-note">
        <div class="small"><b>✓ Done by ${esc(d.name)}</b>${d.designation ? ` <span class="muted">· ${esc(d.designation)}</span>` : ''} <span class="muted">· ${fmtTime(d.done_at)}</span></div>
        ${d.note ? `<div class="done-note-text">${esc(d.note)}</div>` : '<div class="small muted">No note (marked done before notes were required).</div>'}</div>`).join('')).join('')}
      <p class="small muted" style="margin:14px 0 0">Submitted ${fmtTime(r.created_at)}${r.updated_at !== r.created_at ? ` · last edited ${fmtTime(r.updated_at)}` : ''}</p>
    </div>
  `);
  if (qs('#rdel')) qs('#rdel').onclick = async () => {
    if (!confirm(`Delete ${r.user_name}'s report for ${fmtDate(r.report_date)}?\n\nThis can't be undone.${r.report_date === S.today ? ' They will be able to submit today\'s report again.' : ''}`)) return;
    try { await api('DELETE', `/api/reports/${r.id}`); toast('Report deleted'); history.length > 1 ? history.back() : go(reportsHash()); }
    catch (er) { toast(er.message); }
  };
}

// ---------- My daily report ----------
async function viewMy() {
  if (isSuper()) return go('#/');
  const date = hashQuery().get('date') || S.today;
  const [m] = await Promise.all([api('GET', `/api/my/report?date=${date}`), loadMentionable().catch(() => [])]);
  if (!m.department) return shell(`<h1>My daily report</h1><div class="empty">You're not in a department yet. Ask the Super Admin to add you to one.</div>`);
  const fields = m.report ? m.report.fields : m.department.fields;
  const isToday = date === S.today; // same-day rule: only today's report can be added or edited
  const status = m.report
    ? `<span class="badge ok">Submitted</span> <span class="small muted">last saved ${fmtTime(m.report.updated_at)}</span>`
    : isToday ? `<span class="badge warn">Not submitted</span>` : `<span class="badge grey">No report</span>`;
  const body = isToday
    ? `<form class="panel" id="rf">
        <h2>${esc(m.department.name)} · ${fmtDate(date)}</h2>
        ${fields.length ? fields.map((f) => renderField(f, m.report ? m.report.data[f.id] : undefined)).join('')
          : `<div class="empty">Your department doesn't have a report form yet.</div>`}
        <div class="err" id="err"></div>
        ${fields.length ? `<div class="actions"><button>${m.report ? 'Update report' : 'Submit report'}</button>
          ${m.report ? `<a href="#/report/${m.report.id}">View submitted report</a>` : ''}</div>` : ''}
        <p class="help" style="margin-top:12px">🔒 Reports can only be submitted and edited on the same day.</p>
      </form>`
    : `<div class="panel">
        <h2>${esc(m.department.name)} · ${fmtDate(date)}</h2>
        <div class="locked-note">🔒 Past reports are locked. Reports can only be submitted and edited on the same day.</div>
        ${m.report ? m.report.fields.map((f) => showAnswer(f, m.report.data[f.id])).join('')
          : '<div class="empty">No report was submitted for this day.</div>'}
        <div class="actions" style="margin-top:12px"><a class="btn sm" href="#/my">Go to today's report →</a></div>
      </div>`;
  shell(`
    <div class="page-head">
      <div>${crumbs([{ label: m.department.company_name }, { label: m.department.name }, { label: 'My report' }])}
        <h1>My daily report</h1><div>${status}</div></div>
      <label class="f" style="margin:0"><span>${isToday ? 'Today' : 'Viewing date'}</span><input type="date" id="d" value="${date}" max="${S.today}"></label>
    </div>
    <div class="side-layout">
      ${body}
      <div class="panel"><h3>My recent reports</h3>
        <div class="list">${(m.history || []).map((h) => `<a href="#/my?date=${h.report_date}" class="${h.report_date === date ? 'on' : ''}"><span>${fmtDate(h.report_date)}</span><span class="badge ok">✓</span></a>`).join('') || '<p class="muted small">Nothing yet — your first report will show up here.</p>'}</div>
      </div>
    </div>
  `);
  qs('#d').onchange = (e) => go(`#/my?date=${e.target.value}`);
  const form = qs('#rf');
  if (!form) return; // past date: read-only
  attachMentions(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = qs('button', form); btn.disabled = true;
    try { await api('POST', '/api/my/report', { date, data: readFields(form, fields) }); toast('Report saved ✓'); router(); }
    catch (er) { qs('#err').textContent = er.message; btn.disabled = false; }
  };
}

// ---------- Super Admin: companies ----------
async function viewAdminCompanies() {
  const editId = hashQuery().get('edit');
  const { companies } = await api('GET', '/api/companies');
  const editing = editId ? companies.find((c) => String(c.id) === editId) : null;
  shell(`
    <div class="page-head"><div>${crumbs([{ label: 'Super Admin' }, { label: 'Companies' }])}<h1>Companies</h1>
      <div class="muted">Each company has its own departments, team members and reports.</div></div></div>
    <div class="two">
      <div class="panel" style="padding:0">
        ${companies.length ? `<table><thead><tr><th>Company</th><th>Departments</th><th>People</th><th></th></tr></thead><tbody>
        ${companies.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${c.departments}</td><td>${c.members}</td>
          <td style="text-align:right;white-space:nowrap"><a class="btn ghost sm" href="#/admin/companies?edit=${c.id}">Rename</a>
          <a class="btn ghost sm" href="#/admin/departments?company=${c.id}">Departments</a>
          <a class="btn ghost sm" href="#/company/${c.id}">Reports</a></td></tr>`).join('')}
        </tbody></table>` : '<div class="empty" style="border:0">No companies yet. Add your first one →</div>'}
      </div>
      <form class="panel" id="cf">
        <h2>${editing ? `Rename ${esc(editing.name)}` : 'Add company'}</h2>
        <label class="f"><span>Company name</span><input type="text" name="name" value="${esc(editing ? editing.name : '')}" required></label>
        <div class="err" id="err"></div>
        <div class="actions"><button>${editing ? 'Save' : 'Add company'}</button>
          ${editing ? `<a href="#/admin/companies">Cancel</a><button type="button" class="danger sm" id="del" style="margin-left:auto">Delete</button>` : ''}</div>
      </form>
    </div>`);
  qs('#cf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const c = await api(editing ? 'PUT' : 'POST', editing ? `/api/companies/${editing.id}` : '/api/companies', Object.fromEntries(new FormData(e.target)));
      toast(editing ? 'Saved' : `${c.name} added — now add its departments`);
      go(editing ? '#/admin/companies' : `#/admin/dept/new?company=${c.id}`);
    } catch (er) { qs('#err').textContent = er.message; }
  };
  if (editing) qs('#del').onclick = async () => {
    if (!confirm(`Delete company "${editing.name}"?`)) return;
    try { await api('DELETE', `/api/companies/${editing.id}`); toast('Company deleted'); go('#/admin/companies'); }
    catch (er) { toast(er.message, true); }
  };
}

// ---------- Super Admin: departments ----------
async function viewAdminDepts() {
  const cid = hashQuery().get('company') || '';
  const [{ companies }, depts] = await Promise.all([api('GET', '/api/companies'), api('GET', `/api/departments${cid ? `?company_id=${cid}` : ''}`)]);
  shell(`
    <div class="page-head">
      <div>${crumbs([{ label: isSuper() ? 'Super Admin' : ROLE_LABEL[role()] }, { label: 'Departments & forms' }])}<h1>${isSuper() ? 'Departments & report forms' : 'Department report forms'}</h1>
        <div class="muted">${isSuper() ? 'Each department has its own daily report form.' : 'You can change the questions of these departments’ daily report forms.'}</div></div>
      <div class="actions">
        <select id="cf" style="width:auto"><option value="">All companies</option>${companies.map((c) => `<option value="${c.id}" ${String(c.id) === cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        ${isSuper() ? `<a class="btn" href="#/admin/dept/new${cid ? `?company=${cid}` : ''}">+ New department</a>` : ''}
      </div>
    </div>
    ${!companies.length ? `<div class="empty">Add a company first. <a href="#/admin/companies">Add company</a></div>` :
      depts.length ? `<div class="panel" style="padding:0"><table><thead><tr><th>Company</th><th>Department</th><th>Form</th><th>People</th><th></th></tr></thead><tbody>
      ${depts.map((d) => `<tr><td>${esc(d.company_name)}</td><td><b>${esc(d.name)}</b>${Number(d.hidden_from_hr) ? ' <span class="badge grey" title="HR cannot see this department">🔒 Hidden from HR</span>' : ''}<div class="small muted">${esc(d.description)}</div></td>
        <td>${d.fields.length} question${d.fields.length === 1 ? '' : 's'}</td><td>${d.members}</td>
        <td style="text-align:right;white-space:nowrap"><a class="btn ghost sm" href="#/admin/dept/${d.id}">Edit form</a>
          <a class="btn ghost sm" href="#/dept/${d.id}">Reports</a></td></tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">No departments yet. Create one, e.g. <b>Sales</b>, <b>HR</b>, <b>Management</b>.</div>`}
  `);
  qs('#cf').onchange = (e) => go(`#/admin/departments${e.target.value ? `?company=${e.target.value}` : ''}`);
}

// TEMPLATES (ready-made forms) live in public/templates.js, loaded before this file
const TYPE_LABEL = { section: '— Section heading —', text:'Short text', textarea: 'Long text', number: 'Number', date: 'Date', time: 'Time', select: 'Dropdown', checkboxes: 'Checkboxes (multi)', yesno: 'Yes / No', rating: 'Rating 1–5' };
const newId = () => 'f_' + Math.random().toString(36).slice(2, 10);

async function viewDeptEditor(id) {
  const isNew = id === 'new';
  if (isNew && !isSuper()) return go('#/admin/departments');
  const formsOnly = !isSuper(); // C-D & Management / HR: questions only
  const { companies } = await api('GET', '/api/companies');
  if (!companies.length) return go('#/admin/companies');
  const d = isNew ? { name: '', description: '', company_id: Number(hashQuery().get('company')) || companies[0].id, fields: [] } : await api('GET', `/api/departments/${id}`);
  let fields = d.fields.map((f) => ({ ...f, options: f.options || [] }));

  shell(`
    <div class="page-head">
      <div>${crumbs([{ label: isSuper() ? 'Super Admin' : ROLE_LABEL[role()] }, { label: 'Departments', href: '#/admin/departments' }, { label: isNew ? 'New' : d.name }])}
        <h1>${isNew ? 'New department' : esc(d.name)}</h1></div>
      <div class="actions">${isNew || formsOnly ? '' : '<button class="danger sm" id="del">Delete department</button>'}</div>
    </div>
    <div class="two">
      <div>
        <div class="panel">
          ${formsOnly ? '<div class="locked-note">🔒 You can change this form’s questions. Department name, company and settings are managed by the Super Admin.</div>' : ''}
          <label class="f"><span>Company</span><select id="dc" ${formsOnly ? 'disabled' : ''}>${companies.map((c) => `<option value="${c.id}" ${c.id === d.company_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="f"><span>Department name</span><input type="text" id="dn" value="${esc(d.name)}" placeholder="e.g. Sales" ${formsOnly ? 'disabled' : ''}></label>
          <label class="f"><span>Description (optional)</span><input type="text" id="dd" value="${esc(d.description)}" ${formsOnly ? 'disabled' : ''}></label>
          <label class="check" style="${formsOnly ? 'display:none' : ''}"><input type="checkbox" id="dh" ${(isNew ? /financ|director/i.test(d.name) : Number(d.hidden_from_hr)) ? 'checked' : ''}> <span><b>Hide from HR</b>: HR can't see this department's reports or people (on by default for Finance and Director departments)</span></label>
        </div>
        <div class="panel">
          <div class="page-head" style="margin-bottom:12px"><h2 style="margin:0">Report form questions</h2>
            <select id="tpl" style="width:auto"><option value="">Start from a template…</option>${Object.keys(TEMPLATES).map((k) => `<option>${k}</option>`).join('')}</select></div>
          <div id="flist"></div>
          <button class="ghost" id="add" type="button">+ Add question</button>
        </div>
        <div class="err" id="err"></div>
        <div class="actions"><button id="save">${isNew ? 'Create department' : 'Save changes'}</button><a href="#/admin/departments">Cancel</a></div>
        ${isNew ? '' : '<p class="help">Changing the form only affects new reports. Old reports keep the questions they were written with.</p>'}
      </div>
      <div class="panel" style="position:sticky;top:20px"><h2>Live preview</h2><p class="small muted">This is what team members will fill in.</p><form id="prev"></form></div>
    </div>
  `);

  const preview = () => {
    qs('#prev').innerHTML = fields.length
      ? fields.filter((f) => f.label.trim()).map((f) => renderField(f, undefined, 'pv')).join('') + '<button type="button" disabled>Submit report</button>'
      : '<div class="empty">Add questions to see the preview.</div>';
  };
  const drawList = () => {
    qs('#flist').innerHTML = fields.length ? fields.map((f, i) => `
      <div class="fcard" data-i="${i}">
        <div class="row">
          <input type="text" data-k="label" value="${esc(f.label)}" placeholder="Question, e.g. What did you complete today?">
          <select data-k="type">${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </div>
        <input type="text" data-k="help" value="${esc(f.help || '')}" placeholder="Help text (optional)" style="margin-top:8px">
        ${f.type === 'select' || f.type === 'checkboxes' ? `<textarea data-k="options" placeholder="One option per line" style="margin-top:8px;min-height:70px">${esc(f.options.join('\n'))}</textarea>` : ''}
        <div class="tools">
          ${f.type === 'section' ? '<span class="small muted">Section heading (no answer)</span>' : `<div class="actions" style="gap:14px"><label class="check"><input type="checkbox" data-k="required" ${f.required ? 'checked' : ''}> <span>Required</span></label>${['text', 'textarea'].includes(f.type) ? `<label class="check" title="Each line must @tag the person the task is pending on"><input type="checkbox" data-k="mention" ${f.mention ? 'checked' : ''}> <span>Must @tag who it's pending on</span></label>` : ''}</div>`}
          <div class="actions">
            <button type="button" class="ghost sm" data-a="up" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="ghost sm" data-a="down" ${i === fields.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="danger sm" data-a="rm">Remove</button>
          </div>
        </div>
      </div>`).join('') : '<div class="empty" style="margin-bottom:12px">No questions yet. Add one or pick a template.</div>';
    preview();
  };
  drawList();

  const list = qs('#flist');
  list.addEventListener('input', (e) => {
    const card = e.target.closest('.fcard'); const k = e.target.dataset.k; if (!card || !k || k === 'type') return;
    const f = fields[card.dataset.i];
    if (k === 'required') f.required = e.target.checked;
    else if (k === 'mention') f.mention = e.target.checked;
    else if (k === 'options') f.options = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
    else f[k] = e.target.value;
    preview();
  });
  list.addEventListener('change', (e) => {
    if (e.target.dataset.k === 'type') { fields[e.target.closest('.fcard').dataset.i].type = e.target.value; drawList(); }
  });
  list.addEventListener('click', (e) => {
    const a = e.target.dataset.a; if (!a) return;
    const i = Number(e.target.closest('.fcard').dataset.i);
    if (a === 'rm') fields.splice(i, 1);
    if (a === 'up') [fields[i - 1], fields[i]] = [fields[i], fields[i - 1]];
    if (a === 'down') [fields[i + 1], fields[i]] = [fields[i], fields[i + 1]];
    drawList();
  });
  qs('#add').onclick = () => { fields.push({ id: newId(), label: '', type: 'text', required: false, help: '', options: [] }); drawList(); qsa('#flist .fcard input[data-k=label]').pop().focus(); };
  qs('#tpl').onchange = (e) => {
    const name = e.target.value; const t = TEMPLATES[name]; e.target.value = ''; if (!t) return;
    if (fields.length && !confirm('Replace the current questions with this template?')) return;
    fields = t.map((f) => ({ id: newId(), help: '', required: false, options: [], ...f }));
    if (!qs('#dn').value) { qs('#dn').value = name.split(' / ')[0]; qs('#dn').dispatchEvent(new Event('input')); }
    drawList();
  };
  // new department: a Finance name switches "Hide from HR" on, until the admin changes the box themselves
  let hideTouched = !isNew;
  qs('#dh').addEventListener('change', () => { hideTouched = true; });
  qs('#dn').addEventListener('input', () => { if (!hideTouched) qs('#dh').checked = /financ|director/i.test(qs('#dn').value); });
  qs('#save').onclick = async () => {
    const body = { company_id: qs('#dc').value, name: qs('#dn').value, description: qs('#dd').value, fields, hidden_from_hr: qs('#dh').checked };
    try {
      const saved = await api(isNew ? 'POST' : 'PUT', isNew ? '/api/departments' : `/api/departments/${id}`, body);
      toast(isNew ? 'Department created' : 'Saved');
      go(`#/admin/departments?company=${saved.company_id}`);
    } catch (er) { qs('#err').textContent = er.message; }
  };
  if (!isNew && !formsOnly) qs('#del').onclick = async () => {
    if (!confirm(`Delete "${d.name}"?`)) return;
    try { await api('DELETE', `/api/departments/${id}`); toast('Department deleted'); go('#/admin/departments'); }
    catch (er) { toast(er.message, true); }
  };
}

// ---------- Super Admin: users ----------
const TF = { q: '', dept: '', role: '', status: '' }; // Team members search & filters (kept while you move around)
async function viewUsers() {
  const q = hashQuery(); const cid = q.get('company') || ''; const editId = q.get('edit'); const bulk = q.get('bulk') === '1';
  const back = `#/admin/users${cid ? `?company=${cid}` : ''}`;
  const [users, depts, { companies }] = await Promise.all([
    api('GET', `/api/users${cid ? `?company_id=${cid}` : ''}`), api('GET', '/api/departments?purpose=team'), api('GET', '/api/companies'),
  ]);
  const editing = editId ? users.find((x) => String(x.id) === editId && x.can_edit !== false) || null : null;
  const u = editing || { name: '', email: '', role: 'employee', company_id: Number(cid) || (companies[0] && companies[0].id), department_id: null, active: true };
  // HR may only give these roles; Super Admin may give any
  const roleChoices = isSuper() ? Object.keys(ROLE_LABEL) : Object.keys(ROLE_LABEL).filter((r) => !['super_admin', 'observer'].includes(r));
  const deptOptions = (companyId, sel) => {
    const list = depts.filter((d) => d.company_id === Number(companyId));
    return list.length ? list.map((d) => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join('') : '<option value="">— No departments in this company —</option>';
  };
  shell(`
    <div class="page-head"><div>${crumbs([{ label: isSuper() ? 'Super Admin' : 'HR' }, { label: 'Team members' }])}<h1>Team members</h1>
      <div class="muted">Create logins. What each person can see depends on their role.</div></div>
      <div class="actions" style="margin:0">
        ${bulk ? '' : `<a class="btn ghost" href="#/admin/users?${cid ? `company=${cid}&` : ''}bulk=1">👥 Bulk add</a>`}
        <select id="cfilter" style="width:auto"><option value="">All companies</option>${companies.map((c) => `<option value="${c.id}" ${String(c.id) === cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      </div>
    </div>
    <div class="two">
      <div class="panel" style="padding:0">
        ${users.length ? `<div class="tm-filters">
          <input type="search" id="tq" placeholder="🔍 Search name, email or designation…" value="${esc(TF.q)}">
          <select id="tdept"><option value="">All departments</option>${[...new Set(users.filter((x) => x.department_name).map((x) => x.department_name))].sort().map((n) => `<option ${TF.dept === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
          <select id="trole"><option value="">All roles</option>${[...new Set(users.map((x) => x.role))].map((r) => `<option value="${r}" ${TF.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>
          <select id="tstat"><option value="">Active & inactive</option><option value="active" ${TF.status === 'active' ? 'selected' : ''}>Active only</option><option value="disabled" ${TF.status === 'disabled' ? 'selected' : ''}>Inactive only</option></select>
          <span class="small muted" id="tcount"></span>
        </div>
        <table><thead><tr><th>Name</th><th>Company / Department</th><th>Role</th><th></th></tr></thead><tbody id="tbody"></tbody></table>
        <div class="empty" id="tnone" style="border:0" hidden>No team members match your search.</div>` : '<div class="empty" style="border:0">No team members here yet.</div>'}
      </div>
      ${bulk ? `<div class="panel" id="bulk">
        <h2>Bulk add team members</h2>
        <div class="muted small" style="margin-bottom:12px">Add people to any company, department and role in one go: every row of the file says where that person goes.</div>
        <div class="bulk-step"><b>1. Download the template</b>
          <div class="help" style="margin:4px 0 8px">Columns: <b>Full name, Email, Designation, Company, Department, Role, Password</b>. The Excel file has dropdowns with your current companies, their departments and the roles.</div>
          <div class="actions" style="margin:0"><button type="button" class="ghost sm" id="btx">⬇ Excel template</button><button type="button" class="ghost sm" id="btc">⬇ CSV template</button></div>
        </div>
        <div class="bulk-step"><b>2. Upload your filled file</b>
          <label class="f" style="margin-top:8px"><input type="file" id="bf" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain">
            <div class="help" id="bfinfo">Excel (.xlsx) or CSV.</div></label>
          <details id="bpaste"><summary class="small">Or paste rows instead</summary>
            <textarea id="bt" rows="8" style="margin-top:8px" placeholder="Ali Raza, ali@company.com, Upwork Bidder&#10;Sara Khan, sara@company.com, BD Lead, Business Development, MyPass2026, Team Lead"></textarea>
            <div class="help">One person per row, in this order: Full name, Email, Designation, Company, Department, Role, Password. You can paste straight from Excel or Google Sheets.</div>
          </details>
        </div>
        <div class="err" id="berr"></div>
        <div class="actions"><button type="button" id="bgo">Add everyone</button><a href="${back}">Cancel</a></div>
        <div id="bres"></div>
      </div>` : `<form class="panel" id="uf">
        <h2>${editing ? `Edit ${esc(editing.name)}` : 'Add team member'}</h2>
        <label class="f"><span>Full name</span><input type="text" name="name" value="${esc(u.name)}" required></label>
        <label class="f"><span>Designation</span><input type="text" name="designation" value="${esc(u.designation || '')}" maxlength="80" placeholder="e.g. Sales Executive, HR Manager, CEO"><div class="help">Their job title. Shown on their reports and in the @tag list.</div></label>
        <label class="f"><span>Email (login)</span><input type="email" name="email" value="${esc(u.email)}" required></label>
        <label class="f"><span>${editing ? 'New password (leave empty to keep)' : 'Password'}</span><input type="text" name="password" ${editing ? '' : 'required'} minlength="8" autocomplete="new-password"><div class="help">At least 8 characters. Share it privately; they can change it after logging in.</div></label>
        <label class="f"><span>Role</span><select name="role" id="ur">
          ${roleChoices.map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}
        </select><div class="help" id="rh"></div></label>
        <div id="place">
          <label class="f"><span>Company</span><select id="uc">${companies.map((c) => `<option value="${c.id}" ${c.id === u.company_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="f"><span>Department</span><select name="department_id" id="ud">${deptOptions(u.company_id || (companies[0] && companies[0].id), u.department_id)}</select>
            <div class="help">They fill in this department's daily report form.</div></label>
        </div>
        ${editing ? `<label class="check" style="margin-bottom:14px"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> <span>Account active (can log in)</span></label>` : ''}
        <div class="err" id="err"></div>
        <div class="actions"><button>${editing ? 'Save' : 'Add member'}</button>${editing ? `<a href="${back}">Cancel</a>` : ''}</div>
      </form>`}
    </div>
  `);
  const row = (x) => `<tr><td><b>${esc(x.name)}</b> ${x.active ? '' : '<span class="badge grey">Inactive</span>'}${x.designation ? `<div class="small designation">${esc(x.designation)}</div>` : ''}<div class="small muted">${esc(x.email)}</div><div class="small muted"><a href="#/admin/logins?user=${x.id}" class="presence-link">${presenceLine(x)}</a></div></td>
    <td>${x.company_name ? `${esc(x.company_name)}<div class="small muted">${esc(x.department_name || '')}</div>` : '<span class="muted">—</span>'}</td>
    <td>${ROLE_LABEL[x.role]}${x.role === 'observer' ? ' <span class="badge grey" title="Only you can see this person">🔒 Hidden</span>' : ''}</td>
    <td class="row-actions">${x.can_edit === false ? '<span class="small muted">view only</span>' : `<a class="btn ghost sm" href="#/admin/users?${cid ? `company=${cid}&` : ''}edit=${x.id}">Edit</a>${
      x.id === S.user.id ? '' : `<button type="button" class="ghost sm" data-toggle="${x.id}">${x.active ? 'Deactivate' : 'Activate'}</button>`}`}</td></tr>`;
  const renderRows = () => {
    if (!qs('#tbody')) return;
    const words = TF.q.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = users.filter((x) => {
      const hay = `${x.name} ${x.email} ${x.designation || ''} ${x.company_name || ''} ${x.department_name || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w))
        && (!TF.dept || x.department_name === TF.dept)
        && (!TF.role || x.role === TF.role)
        && (!TF.status || (TF.status === 'active' ? x.active : !x.active));
    });
    qs('#tbody').innerHTML = shown.map(row).join('');
    qs('#tnone').hidden = shown.length > 0;
    qs('#tcount').textContent = shown.length === users.length ? `${users.length} people` : `${shown.length} of ${users.length}`;
  };
  if (qs('#tbody')) {
    // a remembered department/role that isn't in this list would hide everyone
    for (const [k, id] of [['dept', '#tdept'], ['role', '#trole']]) if (TF[k] && qs(id).value !== TF[k]) TF[k] = '';
    qs('#tq').oninput = (e) => { TF.q = e.target.value; renderRows(); };
    for (const [k, id] of [['dept', '#tdept'], ['role', '#trole'], ['status', '#tstat']]) qs(id).onchange = (e) => { TF[k] = e.target.value; renderRows(); };
  }
  renderRows();
  // one-click Activate / Deactivate
  if (qs('#tbody')) qs('#tbody').onclick = async (e) => {
    const b = e.target.closest('[data-toggle]'); if (!b) return;
    const x = users.find((p) => String(p.id) === b.dataset.toggle); if (!x) return;
    if (x.active && !confirm(`Deactivate ${x.name}?\n\nThey won't be able to log in or submit reports until you activate them again. Their past reports stay.`)) return;
    b.disabled = true;
    try {
      const nu = await api('PUT', `/api/users/${x.id}`, { active: !x.active });
      x.active = nu.active; toast(`${x.name} is now ${x.active ? 'active' : 'inactive'}`); renderRows();
    } catch (er) { b.disabled = false; toast(er.message); }
  };
  qs('#cfilter').onchange = (e) => go(`#/admin/users${e.target.value ? `?company=${e.target.value}` : ''}${bulk ? `${e.target.value ? '&' : '?'}bulk=1` : ''}`);
  if (bulk) return wireBulkAdd({ users, depts, companies, deptOptions, back, allowedRoles: roleChoices.filter((r) => !['super_admin', 'observer'].includes(r)) });
  const syncRole = () => {
    const r = qs('#ur').value;
    qs('#rh').textContent = ROLE_HELP[r];
    qs('#place').hidden = ['super_admin', 'observer'].includes(r);
  };
  syncRole();
  qs('#ur').onchange = syncRole;
  qs('#uc').onchange = (e) => (qs('#ud').innerHTML = deptOptions(e.target.value, null));
  qs('#uf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target); const body = Object.fromEntries(fd);
    if (editing) { body.active = fd.has('active'); if (!body.password) delete body.password; }
    try {
      await api(editing ? 'PUT' : 'POST', editing ? `/api/users/${editing.id}` : '/api/users', body);
      toast(editing ? 'Saved' : 'Team member added'); go(back);
    } catch (er) { qs('#err').textContent = er.message; }
  };
}

// ---------- Team members: bulk add ----------
// Columns: Full name, Email, Designation, Company, Department, Role, Password. With a header row (as in
// the templates) columns are matched by their names, so their order doesn't matter.
const BULK_COLS = ['name', 'email', 'designation', 'company', 'dept', 'role', 'password'];
function bulkColumns(header) {
  const find = (re, taken) => header.findIndex((h, i) => !taken.includes(i) && re.test(h));
  const map = {}; const taken = [];
  for (const [k, re] of [['email', /mail|login/i], ['password', /pass/i], ['role', /role/i], ['company', /compan/i], ['dept', /dep/i], ['designation', /designation|title|position|job/i], ['name', /name/i]]) {
    const i = find(re, taken); if (i >= 0) { map[k] = i; taken.push(i); }
  }
  return map;
}
function bulkRowsFromTable(table) {
  const rows = []; let map = null;
  table.forEach((cells, i) => {
    cells = cells.map((c) => String(c ?? '').trim());
    if (!cells.some(Boolean)) return; // blank row
    if (!map && !rows.length && cells.some((c) => /e-?mail/i.test(c)) && !cells.some((c) => c.includes('@'))) { map = bulkColumns(cells); return; } // header row
    const m = map || Object.fromEntries(BULK_COLS.map((k, j) => [k, j]));
    const r = { line: i + 1 };
    for (const k of BULK_COLS) r[k] = m[k] === undefined ? '' : cells[m[k]] || '';
    rows.push(r);
  });
  return rows;
}
// pasted or CSV text -> table of cells (tab-separated when pasted from a spreadsheet, else CSV)
function textToTable(text) {
  text = text.replace(/^﻿/, '');
  if (text.includes('\t')) return text.split(/\r?\n/).map((l) => l.split('\t').map((c) => c.trim().replace(/^"([\s\S]*)"$/, '$1').replace(/""/g, '"')));
  const sep = (text.split(/\r?\n/)[0].match(/;/g) || []).length > (text.split(/\r?\n/)[0].match(/,/g) || []).length ? ';' : ',';
  const table = []; let row = []; let cur = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); table.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  row.push(cur); table.push(row);
  return table;
}
// .xlsx -> table of cells of its first sheet (an .xlsx is a zip of XML files; no library needed)
async function xlsxToTable(buf) {
  const v = new DataView(buf); const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a valid Excel (.xlsx) file.');
  const entries = {};
  for (let p = v.getUint32(eocd + 16, true), n = v.getUint16(eocd + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true); const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true); const extra = v.getUint16(p + 30, true); const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    entries[new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen))] = { method, size, local };
    p += 46 + nameLen + extra + comment;
  }
  const read = async (name) => {
    const e = entries[name]; if (!e) return null;
    const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    const data = bytes.subarray(start, start + e.size);
    if (e.method === 0) return new TextDecoder().decode(data);
    if (e.method !== 8) throw new Error('This Excel file uses a format the portal cannot read. Save it as .xlsx or CSV.');
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const all = (doc, tag) => [...doc.getElementsByTagNameNS('*', tag)];
  const wb = await read('xl/workbook.xml'); if (!wb) throw new Error('This file is not a valid Excel (.xlsx) file.');
  const firstSheet = all(xml(wb), 'sheet')[0];
  const rid = firstSheet && [...firstSheet.attributes].find((a) => a.localName === 'id' && a.prefix).value;
  const rels = all(xml(await read('xl/_rels/workbook.xml.rels')), 'Relationship');
  let target = (rels.find((r) => r.getAttribute('Id') === rid) || {}).getAttribute?.('Target') || 'worksheets/sheet1.xml';
  target = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const sst = await read('xl/sharedStrings.xml');
  const shared = sst ? all(xml(sst), 'si').map((si) => all(si, 't').map((t) => t.textContent).join('')) : [];
  const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const table = [];
  for (const rowEl of all(xml(await read(target)), 'row')) {
    const r = Number(rowEl.getAttribute('r')) - 1; const cells = [];
    for (const c of all(rowEl, 'c')) {
      const t = c.getAttribute('t'); const val = all(c, 'v')[0]; let text = '';
      if (t === 's') text = shared[Number(val && val.textContent)] || '';
      else if (t === 'inlineStr') text = all(c, 't').map((x) => x.textContent).join('');
      else if (val) text = t === 'b' ? (val.textContent === '1' ? 'TRUE' : 'FALSE') : val.textContent;
      cells[c.getAttribute('r') ? colIndex(c.getAttribute('r')) : cells.length] = text;
    }
    table[r >= 0 ? r : table.length] = cells;
  }
  return [...table].map((x) => x || []);
}
async function readBulkFile(file) {
  const buf = await file.arrayBuffer();
  if (/\.xlsx$/i.test(file.name)) return xlsxToTable(buf);
  if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files can\'t be read. In Excel use File → Save As → "Excel Workbook (.xlsx)" or "CSV", then upload that.');
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); }
  return textToTable(text);
}
// "Team Lead", "team_lead", "Manager"... -> role key
function bulkRole(text, allowed) {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const alias = { 'team leader': 'team_lead', lead: 'team_lead', 'c-d': 'management', management: 'management', manager: 'management', ceo: 'management',
    'assistant director': 'asst_director', 'asst director': 'asst_director', 'human resource': 'hr', 'human resources': 'hr', staff: 'employee' };
  const key = allowed.find((k) => k === t.replace(/[ .-]+/g, '_') || ROLE_LABEL[k].toLowerCase() === t) || alias[t];
  return allowed.includes(key) ? key : null;
}
function randomPassword() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint32Array(10))].map((n) => abc[n % abc.length]).join('');
}
function wireBulkAdd({ users, depts, companies, deptOptions, back, allowedRoles }) {
  let fileRows = null; // rows from the uploaded file (used instead of the paste box)
  const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  qs('#btx').onclick = () => save(new Blob([buildTeamTemplate(
    companies.map((c) => ({ name: c.name, departments: depts.filter((d) => d.company_id === c.id).map((d) => d.name) })),
    allowedRoles.map((k) => ROLE_LABEL[k]),
  )], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'team-members-template.xlsx');
  qs('#btc').onclick = () => save(new Blob([`﻿${TEAM_COLUMNS.join(',')}\r\n`], { type: 'text/csv' }), 'team-members-template.csv');
  qs('#bf').onchange = async (e) => {
    const f = e.target.files[0]; fileRows = null; qs('#berr').innerHTML = '';
    if (!f) { qs('#bfinfo').textContent = 'Excel (.xlsx) or CSV.'; return; }
    try {
      fileRows = bulkRowsFromTable(await readBulkFile(f));
      qs('#bfinfo').innerHTML = fileRows.length ? `✅ <b>${fileRows.length}</b> ${fileRows.length === 1 ? 'person' : 'people'} found in ${esc(f.name)}.`
        : `No people found in ${esc(f.name)}. Type them on the first sheet, below the header row.`;
      qs('#bpaste').hidden = true;
    } catch (er) { e.target.value = ''; qs('#bpaste').hidden = false; qs('#bfinfo').textContent = 'Excel (.xlsx) or CSV.'; qs('#berr').textContent = er.message || 'Could not read this file.'; }
  };
  qs('#bgo').onclick = async () => {
    qs('#berr').innerHTML = ''; qs('#bres').innerHTML = '';
    const same = (a, b) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
    const rows = fileRows || bulkRowsFromTable(textToTable(qs('#bt').value));
    if (!rows.length) { qs('#berr').textContent = 'Upload your filled template (or paste at least one person).'; return; }
    const known = new Set(users.map((x) => x.email.toLowerCase())); const seen = new Set(); const errors = [];
    for (const r of rows) {
      const bad = (m) => errors.push(`Row ${r.line} (${r.name || r.email || 'empty'}): ${m}`);
      if (r.role) { r.roleKey = bulkRole(r.role, allowedRoles); if (!r.roleKey) bad(`role "${r.role}" isn't one of: ${allowedRoles.map((k) => ROLE_LABEL[k]).join(', ')}`); }
      else r.roleKey = allowedRoles.includes('employee') ? 'employee' : allowedRoles[0];
      if (!r.name) bad('full name is missing');
      if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(r.email)) bad('email is missing or not valid');
      const key = r.email.toLowerCase();
      if (seen.has(key)) bad('this email is in the list twice'); else if (known.has(key)) bad('someone with this email already exists');
      seen.add(key);
      const company = r.company && companies.find((c) => same(c.name, r.company));
      if (!r.company) bad('company is missing');
      else if (!company) bad(`no company called "${r.company}"`);
      else if (!r.dept) bad('department is missing');
      else {
        const d = depts.find((x) => x.company_id === company.id && same(x.name, r.dept));
        if (d) { r.department_id = d.id; r.companyName = company.name; } else bad(`no department called "${r.dept}" in ${company.name}`);
      }
      if (r.password && r.password.length < 8) bad('password must be at least 8 characters');
    }
    if (errors.length) {
      qs('#berr').innerHTML = `Nothing was added. Please fix these rows in your file first:<ul>${errors.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`;
      return;
    }
    const nCompanies = new Set(rows.map((r) => r.companyName)).size;
    if (!confirm(`Add ${rows.length} ${rows.length === 1 ? 'person' : 'people'} to ${nCompanies === 1 ? rows[0].companyName : `${nCompanies} companies`}?`)) return;
    qs('#bgo').disabled = true;
    for (const [i, r] of rows.entries()) {
      qs('#bgo').textContent = `Adding ${i + 1} of ${rows.length}…`;
      if (!r.password) { r.password = randomPassword(); r.generated = true; }
      try { await api('POST', '/api/users', { name: r.name, email: r.email, designation: r.designation, password: r.password, role: r.roleKey, department_id: r.department_id }); r.ok = true; }
      catch (er) { r.error = er.message; }
    }
    const added = rows.filter((r) => r.ok);
    const deptName = (id) => (depts.find((d) => d.id === id) || {}).name || '';
    qs('#bgo').remove(); qs('#bt').disabled = true; qs('#bf').disabled = true;
    qs('#bres').innerHTML = `
      <h3 style="margin-top:18px">${added.length} of ${rows.length} added</h3>
      <table><thead><tr><th>Name</th><th>Login</th><th>Password</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td><b>${esc(r.name)}</b><div class="small muted">${esc([r.companyName, deptName(r.department_id), ROLE_LABEL[r.roleKey]].filter(Boolean).join(' · '))}</div></td><td class="small">${esc(r.email)}</td>
        <td class="small">${r.ok ? `<code>${esc(r.password)}</code>` : ''}</td><td>${r.ok ? '<span class="badge ok">Added</span>' : `<span class="badge warn">Not added</span><div class="small">${esc(r.error)}</div>`}</td></tr>`).join('')}
      </tbody></table>
      <div class="help" style="margin:10px 0">Share each password privately; everyone can change theirs after logging in. Passwords are shown only now.</div>
      <div class="actions">${added.length ? '<button type="button" id="bdl">⬇ Download logins (CSV)</button>' : ''}<a class="btn ghost" href="${back}">Done</a></div>`;
    if (added.length) qs('#bdl').onclick = () => {
      const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
      const csv = [['Name', 'Email (login)', 'Password', 'Designation', 'Company', 'Department', 'Role'],
        ...added.map((r) => [r.name, r.email, r.password, r.designation, r.companyName, deptName(r.department_id), ROLE_LABEL[r.roleKey]])].map((l) => l.map(cell).join(',')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
      a.download = `new-team-logins-${S.today}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
  };
}

// ---------- Login activity (Super Admin & HR) ----------
function timeAgo(sqlUtc) {
  const s = Math.max(0, (Date.now() - new Date(sqlUtc.replace(' ', 'T') + 'Z')) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} day${s < 86400 * 2 ? '' : 's'} ago`;
  return fmtTime(sqlUtc).split(',')[0];
}
const LOGIN_KIND = {
  login: ['Signed in', 'ok'], visit: ['Opened the portal', ''], failed: ['Wrong password', 'warn'], blocked: ['Tried while inactive', 'warn'], logout: ['Signed out', 'grey'],
};
const ONLINE_MS = 5 * 60e3; // "online now" = active in the last 5 minutes
const sqlMs = (t) => (t ? Date.parse(t.replace(' ', 'T') + 'Z') : 0);
const isOnlineNow = (u) => u.active && u.signed_in && Date.now() - sqlMs(u.last_seen) < ONLINE_MS; // signed out = offline at once
function presenceLine(u) {
  if (isOnlineNow(u)) return '<span class="online-dot"></span><b class="online-txt">Online now</b>';
  if (u.last_seen) return `Last active <span title="${esc(fmtTime(u.last_seen))}">${timeAgo(u.last_seen)}</span>`;
  return u.last_login ? `Last login ${timeAgo(u.last_login)}` : 'Not seen yet';
}
async function viewLogins() {
  const q = hashQuery();
  const f = { user: q.get('user') || '', company: q.get('company') || '', kind: q.get('kind') || '', days: q.get('days') || '7' };
  const params = new URLSearchParams({ days: f.days });
  if (f.user) params.set('user_id', f.user); if (f.company) params.set('company_id', f.company); if (f.kind) params.set('kind', f.kind);
  const [{ events, days }, users, { companies }] = await Promise.all([
    api('GET', `/api/login-activity?${params}`), api('GET', '/api/users'), api('GET', '/api/companies'),
  ]);
  const logins = events.filter((e) => e.kind === 'login');
  const failed = events.filter((e) => e.kind === 'failed' || e.kind === 'blocked');
  const since = Date.now() - days * 864e5;
  // accounts in the chosen company / person; "active" = signed in, opened the portal or was seen in this period
  const inScope = users.filter((u) => u.active && (!f.company || String(u.company_id) === f.company) && (!f.user || String(u.id) === f.user));
  const activeIds = new Set([...events.filter((e) => e.kind === 'login' || e.kind === 'visit').map((e) => e.user_id),
    ...inScope.filter((u) => sqlMs(u.last_seen) >= since).map((u) => u.id)]);
  const online = inScope.filter(isOnlineNow).sort((a, b) => sqlMs(b.last_seen) - sqlMs(a.last_seen));
  const notActive = inScope.filter((u) => !activeIds.has(u.id));
  const periodLabel = { 1: 'last 24 hours', 7: 'last 7 days', 30: 'last 30 days', 90: 'last 90 days', 180: 'last 180 days' }[days] || `last ${days} days`;
  const sel = (id, opts, val) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const who = (u) => esc([u.company_name, u.department_name].filter(Boolean).join(' / ') || ROLE_LABEL[u.role]);
  const person = (u, muted) => `<div style="margin-bottom:8px"><b>${esc(u.name)}</b><div class="small muted">${who(u)}</div><div class="small ${muted ? 'muted' : ''}">${presenceLine(u)}</div></div>`;
  shell(`
    <div class="page-head"><div>${crumbs([{ label: isSuper() ? 'Super Admin' : 'HR' }, { label: 'Login activity' }])}<h1>Login activity</h1>
      <div class="muted">Who is online, who signed in or opened the portal, when, and from which device. Kept for 180 days.</div></div>
      ${events.length ? '<button type="button" class="ghost" id="lcsv">⬇ Download CSV</button>' : ''}
    </div>
    <div class="panel tm-filters" style="padding:14px">
      ${sel('lu', [['', 'Everyone'], ...users.map((u) => [u.id, `${u.name}${u.company_name ? ` — ${u.company_name}` : ''}`])], f.user)}
      ${sel('lc', [['', 'All companies'], ...companies.map((c) => [c.id, c.name])], f.company)}
      ${sel('lk', [['', 'All events'], ['login', 'Sign-ins'], ['visit', 'Opened the portal'], ['failed', 'Wrong passwords'], ['blocked', 'Tried while inactive'], ['logout', 'Sign-outs']], f.kind)}
      ${sel('ld', [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 180 days']], String(days))}
    </div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">Online now</div><div class="kpi-num">${online.length}</div><div class="small muted">active in the last 5 min</div></div>
      <div class="kpi"><div class="kpi-label">People active</div><div class="kpi-num">${activeIds.size}<span>/ ${inScope.length}</span></div><div class="small muted">${periodLabel}</div></div>
      <div class="kpi"><div class="kpi-label">Sign-ins</div><div class="kpi-num">${logins.length}</div><div class="small muted">${periodLabel}</div></div>
      <div class="kpi"><div class="kpi-label">Failed attempts</div><div class="kpi-num">${failed.length}</div><div class="small muted">wrong password or inactive</div></div>
    </div>
    <div class="side-layout">
      <div class="panel" style="padding:0">
        ${events.length ? `<table><thead><tr><th>When</th><th>Person</th><th>Event</th><th>Device</th></tr></thead><tbody>
        ${events.map((e) => `<tr><td class="small"><b>${esc(fmtTime(e.at))}</b><div class="muted">${timeAgo(e.at)}</div></td>
          <td><a href="#/admin/logins?user=${e.user_id}&days=${days}"><b>${esc(e.name)}</b></a>${e.designation ? `<div class="small designation">${esc(e.designation)}</div>` : ''}<div class="small muted">${esc(e.company_name || ROLE_LABEL[e.role] || '')}</div></td>
          <td><span class="badge ${LOGIN_KIND[e.kind][1]}">${LOGIN_KIND[e.kind][0]}</span></td>
          <td class="small">${esc(e.device)}<div class="muted">${esc(e.ip || '')}</div></td></tr>`).join('')}
        </tbody></table>${events.length >= 1000 ? '<div class="help" style="padding:10px 14px">Showing the newest 1,000 events. Pick a shorter period or one person to see the rest.</div>' : ''}`
        : `<div class="empty" style="border:0">No activity recorded in the ${periodLabel}${f.user || f.company || f.kind ? ' for this filter' : ''} yet.</div>`}
      </div>
      <div>
        <div class="panel">
          <h2>🟢 Online now</h2>
          ${online.length ? online.map((u) => person(u, false)).join('') : '<div class="small muted">Nobody right now.</div>'}
        </div>
        <div class="panel">
          <h2>Not active</h2>
          <div class="small muted" style="margin-bottom:10px">Active accounts with no activity in the ${periodLabel}.</div>
          ${notActive.length ? notActive.map((u) => person(u, true)).join('') : '<div class="small muted">Everyone was active. 🎉</div>'}
        </div>
      </div>
    </div>`);
  const apply = () => {
    const p = new URLSearchParams();
    for (const [k, id] of [['user', '#lu'], ['company', '#lc'], ['kind', '#lk'], ['days', '#ld']]) if (qs(id).value) p.set(k, qs(id).value);
    go(`#/admin/logins?${p}`);
  };
  for (const id of ['#lu', '#lc', '#lk', '#ld']) qs(id).onchange = apply;
  if (qs('#lcsv')) qs('#lcsv').onclick = () => {
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [['When', 'Name', 'Email', 'Company', 'Event', 'Device', 'IP'],
      ...events.map((e) => [fmtTime(e.at), e.name, e.email, e.company_name || '', LOGIN_KIND[e.kind][0], e.device, e.ip])].map((l) => l.map(cell).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = `login-activity-${S.today}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}

// ---------- Account ----------
function viewAccount() {
  shell(`
    <div class="page-head"><div><h1>Change password</h1><div class="muted">${esc(S.user.email)}</div></div></div>
    <form class="panel" id="pf" style="max-width:480px">
      <label class="f"><span>Current password</span><input type="password" name="current" required></label>
      <label class="f"><span>New password</span><input type="password" name="next" minlength="8" required></label>
      <div class="err" id="err"></div><button>Update password</button>
    </form>`);
  qs('#pf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('PUT', '/api/me/password', Object.fromEntries(new FormData(e.target))); toast('Password updated'); e.target.reset(); }
    catch (er) { qs('#err').textContent = er.message; }
  };
}

// ---------- router ----------
const ROUTES = [
  [/^#\/dashboard$/, viewDashboard],
  [/^#\/reports$/, viewReports],
  [/^#\/$/, viewCompanies],
  [/^#\/company\/(\d+)$/, viewCompany],
  [/^#\/dept\/(\d+)$/, viewDept],
  [/^#\/report\/(\d+)$/, viewReport],
  [/^#\/my$/, viewMy],
  [/^#\/admin\/companies$/, viewAdminCompanies, true],
  [/^#\/admin\/departments$/, viewAdminDepts, 'forms'],
  [/^#\/admin\/dept\/(new|\d+)$/, viewDeptEditor, 'forms'],
  [/^#\/admin\/users$/, viewUsers, 'users'],
  [/^#\/admin\/logins$/, viewLogins, 'users'],
  [/^#\/account$/, viewAccount],
];
async function router() {
  try {
    const st = await api('GET', '/api/state');
    Object.assign(S, { user: st.user, today: st.today, setupCodeRequired: !!st.setupCodeRequired });
    const path = (location.hash && location.hash !== '#' ? location.hash : '#/dashboard').split('?')[0];
    if (!st.setupDone) return viewSetup();
    if (!S.user) return viewLogin();
    if (path === '#/login' || path === '#/setup' || path === '#' ) return go(homeHash());
    for (const [re, fn, superOnly] of ROUTES) {
      const m = path.match(re);
      if (m) {
        const allowed = superOnly === 'users' ? managesUsers() : superOnly === 'forms' ? editsForms() : !superOnly || isSuper();
        if (!allowed) return go(homeHash());
        return await fn(...m.slice(1));
      }
    }
    go(homeHash());
  } catch (er) {
    if (S.user) shell(`<div class="empty">${esc(er.message)}<br><br><a href="${homeHash()}">Back to start</a></div>`);
    else $app.innerHTML = `<div class="boot">${esc(er.message)}</div>`;
  }
}
window.addEventListener('hashchange', router);
router();
