// Branded PDF output for daily reports (Judibas G.O.C colors + logo).
const PDFDocument = require('pdfkit');

const LOGO = require('./pdf-logo'); // PNG bytes, embedded so it works inside a Netlify Function too
const TIME_ZONE = process.env.APP_TIMEZONE || 'Asia/Karachi';
const NAVY = '#03033a', VIOLET = '#8b55f5', ORCHID = '#d064de', MUTED = '#6b6a85', LINE = '#e7e3f1', SOFT = '#f7f5fc';
const ROLE_LABEL = {
  super_admin: 'Super Admin', director: 'Director', asst_director: 'Asst. Director',
  management: 'C-D & Management', hr: 'HR', team_lead: 'Team Lead', employee: 'Employee',
};
const MARGIN = 34; // compact layout

// The built-in PDF font covers Western characters only; swap the few common
// extras and replace anything else so the PDF never shows garbage.
const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
function clean(s) {
  return String(s ?? '')
    .replace(/[★✓✔]/g, '*').replace(/[☆]/g, '-').replace(/\r\n?/g, '\n')
    .replace(/[^\n\x20-\x7e\xa0-\xff]/g, (ch) => (WINANSI_EXTRA.has(ch) ? ch : '?'));
}
function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function fmtTime(sqlUtc) {
  return sqlUtc ? new Date(sqlUtc.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: TIME_ZONE }) : '';
}
function answerText(f, v) {
  if (f.type === 'checkboxes') return (v || []).join(', ');
  if (f.type === 'yesno') return v === 'yes' ? 'Yes' : v === 'no' ? 'No' : '';
  if (f.type === 'rating') return v ? `${v} / 5` : '';
  if (f.type === 'date') return v ? fmtDate(v) : '';
  return String(v ?? '').replace(/@\[([^\]\n]{1,80})\]\((\d+)\)/g, '@$1'); // @mentions as plain @Name
}

const width = (doc) => doc.page.width - MARGIN * 2;
const bottomLimit = (doc) => doc.page.height - MARGIN - 14;
function ensureSpace(doc, needed) { if (doc.y + needed > bottomLimit(doc)) { doc.addPage(); doc.y = MARGIN; } }

function brandBand(doc) {
  const g = doc.linearGradient(0, 0, doc.page.width, 0);
  g.stop(0, VIOLET).stop(1, ORCHID);
  doc.save().rect(0, 0, doc.page.width, 4).fill(g).restore();
}
// slim page header: small logo, title, subtitle on one side
function pageHeader(doc, title, subtitle) {
  brandBand(doc);
  doc.image(LOGO, MARGIN, 16, { height: 30 });
  doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY).text(clean(title), MARGIN + 40, 18, { width: width(doc) - 40, lineBreak: false });
  if (subtitle) doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(clean(subtitle), MARGIN + 40, 35, { width: width(doc) - 40, lineBreak: false });
  doc.y = 56; doc.x = MARGIN;
}

const STATUS_RE = /status/i;
const toneColor = (s) => (/off track|blocked|behind/i.test(s) ? '#b4361a' : /attention|minor|issue|risk|delay/i.test(s) ? '#b45309' : '#15803d');

// one report, compact: person strip, then only the answered questions.
// Short answers sit 3 to a row; long ones (and numbers with their detail lines) take the full width.
function writeReport(doc, r) {
  const w = width(doc);
  const statusF = r.fields.find((f) => f.type === 'select' && STATUS_RE.test(f.label));
  const status = statusF ? String(r.data[statusF.id] || '') : '';

  // person strip
  ensureSpace(doc, 60);
  const y0 = doc.y;
  doc.save().roundedRect(MARGIN, y0, w, 34, 5).fill(SOFT).restore();
  doc.save().rect(MARGIN, y0, 3, 34).fill(VIOLET).restore();
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text(clean(r.user_name), MARGIN + 11, y0 + 6, { width: w * 0.55, lineBreak: false });
  const who = [r.user_designation, ROLE_LABEL[r.user_role], r.company_name, r.department_name].filter(Boolean).join('  ·  ');
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(clean(who), MARGIN + 11, y0 + 20, { width: w * 0.62, lineBreak: false, ellipsis: true });
  doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text(fmtDate(r.report_date), MARGIN + w * 0.6, y0 + 6, { width: w * 0.4 - 10, align: 'right', lineBreak: false });
  const unanswered = r.fields.filter((f) => f.type !== 'section' && !clean(answerText(f, r.data[f.id])).trim()).length;
  const right = `Sent ${fmtTime(r.created_at)}${r.updated_at !== r.created_at ? ` · edited ${fmtTime(r.updated_at)}` : ''}${unanswered ? ` · ${unanswered} unanswered` : ''}`;
  if (status) {
    doc.font('Helvetica-Bold').fontSize(7.5);
    const sw = doc.widthOfString(clean(status)) + 12; const sx = MARGIN + w - 10 - sw;
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(right, MARGIN + w * 0.3, y0 + 21, { width: w * 0.7 - 16 - sw, align: 'right', lineBreak: false });
    doc.save().roundedRect(sx, y0 + 18, sw, 12, 6).fill(toneColor(status)).restore();
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff').text(clean(status), sx + 6, y0 + 20.5, { lineBreak: false });
  } else {
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(right, MARGIN + w * 0.3, y0 + 21, { width: w * 0.7 - 10, align: 'right', lineBreak: false });
  }
  doc.x = MARGIN; doc.y = y0 + 42;

  const COLS = 3, GAP = 12;
  let cells = []; // short answers waiting to be laid out in a row
  const flush = () => {
    while (cells.length) {
      const row = cells.splice(0, COLS);
      const colW = (w - GAP * (row.length - 1)) / row.length; // 1 or 2 answers share the full width
      const hs = row.map((c) => {
        doc.font('Helvetica-Bold').fontSize(6.8); const lh = doc.heightOfString(c.label, { width: colW, characterSpacing: 0.2 });
        doc.font(c.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9); const vh = doc.heightOfString(c.value, { width: colW });
        return lh + 1.5 + vh;
      });
      const h = Math.max(...hs);
      ensureSpace(doc, h + 6);
      const y = doc.y;
      row.forEach((c, i) => {
        const x = MARGIN + i * (colW + GAP);
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor(MUTED).text(c.label, x, y, { width: colW, characterSpacing: 0.2 });
        doc.font(c.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(c.color || NAVY).text(c.value, x, doc.y + 1.5, { width: colW });
      });
      doc.x = MARGIN; doc.y = y + h + 5;
    }
  };
  const fullWidth = (label, body, extra) => {
    flush();
    doc.font('Helvetica-Bold').fontSize(6.8); const lh = doc.heightOfString(label, { width: w });
    doc.font('Helvetica').fontSize(9); const bh = doc.heightOfString(body, { width: w, lineGap: 1 });
    ensureSpace(doc, lh + (bh < 220 ? bh : 14) + 4); // keep a block's lines together (very long ones may split)
    doc.font('Helvetica-Bold').fontSize(6.8);
    doc.fillColor(MUTED).text(label, MARGIN, doc.y, { width: w, characterSpacing: 0.2 });
    doc.font('Helvetica').fontSize(9).fillColor(NAVY).text(body, MARGIN, doc.y + 1.5, { width: w, lineGap: 1 });
    if (extra) extra();
    doc.y += 4;
  };

  let skipped = 0; let pendingSection = null;
  for (const f of r.fields) {
    if (f.type === 'section') { pendingSection = f.label.replace(/^\s*\d+[.)]\s*/, ''); continue; }
    const items = f.type === 'number' ? (r.data[`${f.id}__items`] || []) : [];
    const v = clean(answerText(f, r.data[f.id])).trim();
    if (!v) { skipped++; continue; }
    if (pendingSection) { // a section heading only when something under it was answered
      flush();
      ensureSpace(doc, 34);
      doc.y += 2;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(VIOLET).text(clean(pendingSection).toUpperCase(), MARGIN, doc.y, { width: w, characterSpacing: 0.5 });
      const ly = doc.y + 1.5; doc.save().moveTo(MARGIN, ly).lineTo(MARGIN + w, ly).lineWidth(0.6).strokeColor('#eadcff').stroke().restore();
      doc.y = ly + 4; pendingSection = null;
    }
    const label = clean(f.label).toUpperCase();
    const done = (r.done || []).filter((x) => x.field_id === f.id);
    if (items.length) {
      fullWidth(`${label}  ·  ${v}`, items.map((t, i) => `${i + 1}. ${clean(t)}`).join('\n'));
    } else if (!done.length && !v.includes('\n') && v.length <= 70) {
      cells.push({ label, value: v, bold: f.type === 'number' || f === statusF, color: f === statusF ? toneColor(v) : null });
    } else {
      fullWidth(label, v, () => {
        for (const d of done) {
          const line = `Done by ${clean(d.name)} (${fmtTime(d.done_at)})${d.note ? ': ' + clean(d.note) : ''}`;
          doc.font('Helvetica').fontSize(8).fillColor('#15803d').text(line, MARGIN + 8, doc.y + 1, { width: w - 8 });
        }
      });
    }
  }
  flush();
}

// shorten text with "..." so it fits one table cell (uses the current font/size)
function fit(doc, s, maxW) {
  if (doc.widthOfString(s) <= maxW) return s;
  while (s.length > 1 && doc.widthOfString(s + '...') > maxW) s = s.slice(0, -1);
  return s.trimEnd() + '...';
}
function coverPage(doc, { title, subtitle, reports }) {
  pageHeader(doc, title, subtitle);
  const w = width(doc);
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`${reports.length} report${reports.length === 1 ? '' : 's'}`, MARGIN, doc.y, { width: w });
  doc.y += 4;
  if (!reports.length) {
    doc.font('Helvetica-Oblique').fontSize(10).fillColor(MUTED).text('No reports found for this selection.', { width: w });
    return;
  }
  const cols = [{ k: 'Date', w: 0.18 }, { k: 'Member', w: 0.27 }, { k: 'Designation', w: 0.2 }, { k: 'Department', w: 0.23 }, { k: 'Status', w: 0.12 }];
  const row = (vals, bold, fill, colors = []) => {
    ensureSpace(doc, 15);
    const y = doc.y;
    if (fill) doc.save().rect(MARGIN, y - 2, w, 14).fill(fill).restore();
    let x = MARGIN + 5;
    vals.forEach((v, i) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 7 : 8).fillColor(bold ? MUTED : (colors[i] || NAVY))
        .text(fit(doc, clean(v), cols[i].w * w - 8), x, y, { lineBreak: false });
      x += cols[i].w * w;
    });
    doc.y = y + 14;
  };
  row(cols.map((c) => c.k.toUpperCase()), true, SOFT);
  reports.forEach((r, i) => {
    const sf = r.fields.find((f) => f.type === 'select' && STATUS_RE.test(f.label)); const st = sf ? String(r.data[sf.id] || '') : '';
    row([fmtDate(r.report_date), r.user_name, r.user_designation || ROLE_LABEL[r.user_role] || '', r.department_name, st], false, i % 2 ? '#fbfaff' : null, [null, null, null, null, st ? toneColor(st) : null]);
  });
  doc.y += 8;
}

function footers(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const keep = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // allow writing in the bottom margin without a new page
    doc.font('Helvetica').fontSize(7).fillColor(MUTED)
      .text(`Judibas G.O.C  ·  Daily Reports  ·  Page ${i + 1} of ${range.count}`, MARGIN, doc.page.height - 22, { width: width(doc), align: 'center', lineBreak: false });
    doc.page.margins.bottom = keep;
  }
}

function newDoc(title) {
  return new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true, info: { Title: clean(title), Author: 'Judibas G.O.C Daily Reports' } });
}
function safeName(s) { return String(s).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'report'; }

// Stream a single report, in the same company layout as the combined PDFs (title, summary row, report).
function sendReportPdf(res, r) {
  sendReportsPdf(res, {
    title: `${r.company_name} - Daily Report`,
    subtitle: `${r.department_name}  ·  ${r.user_name}  ·  ${fmtDate(r.report_date)}`,
    filename: `${r.user_name}-${r.report_date}`,
    reports: [r],
  });
}
// Stream several reports: a compact summary table, then the reports one after another (no page per report).
function sendReportsPdf(res, { title, subtitle, filename, reports }) {
  const doc = newDoc(title);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName(filename)}.pdf"`);
  doc.pipe(res);
  coverPage(doc, { title, subtitle, reports });
  reports.forEach((r, i) => {
    if (i) { // a little space and a rule between reports
      ensureSpace(doc, 90);
      doc.y += 6; doc.save().moveTo(MARGIN, doc.y).lineTo(MARGIN + width(doc), doc.y).lineWidth(0.8).strokeColor(LINE).stroke().restore(); doc.y += 8;
    } else ensureSpace(doc, 90);
    writeReport(doc, r);
  });
  footers(doc);
  doc.end();
}

// Every report-form question, company by company and department by department (Super Admin reference).
const Q_TYPE = { text: 'Short text', textarea: 'Long text', number: 'Number', date: 'Date', time: 'Time', select: 'Dropdown (pick one)', checkboxes: 'Checkboxes (pick any)', yesno: 'Yes / No', rating: 'Rating 1-5' };
function sendQuestionsPdf(res, { companies, filename }) {
  const title = 'Report Form Questions';
  const doc = newDoc(title);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName(filename)}.pdf"`);
  doc.pipe(res);
  const w = width(doc);
  const nDepts = companies.reduce((n, c) => n + c.departments.length, 0);
  const qCount = (d) => d.fields.filter((f) => f.type !== 'section').length;
  const nQs = companies.reduce((n, c) => n + c.departments.reduce((m, d) => m + qCount(d), 0), 0);
  const single = companies.length === 1; // one company: its own header, its departments table, then its questions - no extra page
  const asOf = fmtDate(new Date().toISOString().slice(0, 10));
  if (single) pageHeader(doc, `${companies[0].name} - Report Form Questions`, `${nDepts} department${nDepts === 1 ? '' : 's'}  ·  ${nQs} questions  ·  as of ${asOf}`);
  else pageHeader(doc, title, `${companies.length} compan${companies.length === 1 ? 'y' : 'ies'}  ·  ${nDepts} departments  ·  ${nQs} questions  ·  as of ${asOf}`);

  // contents table
  const cols = single ? [{ k: 'Department', w: 0.8 }, { k: 'Questions', w: 0.2 }] : [{ k: 'Company', w: 0.34 }, { k: 'Department', w: 0.46 }, { k: 'Questions', w: 0.2 }];
  const row = (vals, bold, fill) => {
    ensureSpace(doc, 15);
    const y = doc.y;
    if (fill) doc.save().rect(MARGIN, y - 2, w, 14).fill(fill).restore();
    let x = MARGIN + 5;
    vals.forEach((v, i) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 7 : 8.5).fillColor(bold ? MUTED : NAVY)
        .text(fit(doc, clean(v), cols[i].w * w - 8), x, y, { lineBreak: false });
      x += cols[i].w * w;
    });
    doc.y = y + 14;
  };
  row(cols.map((c) => c.k.toUpperCase()), true, SOFT);
  let i = 0;
  for (const c of companies) {
    const lead = (v) => (single ? [] : [v]);
    if (!c.departments.length) row([...lead(c.name), '(no departments)', ''], false, i++ % 2 ? '#fbfaff' : null);
    c.departments.forEach((d, j) => row([...lead(j ? '' : c.name), d.name, String(qCount(d))], false, i++ % 2 ? '#fbfaff' : null));
  }

  for (const c of companies) {
    if (!c.departments.length) continue;
    if (single) { doc.y += 10; } else {
    doc.addPage();
    pageHeader(doc, c.name, `${c.departments.length} department${c.departments.length === 1 ? '' : 's'}  ·  daily report questions`); }
    c.departments.forEach((d, di) => {
      ensureSpace(doc, 70);
      if (di) doc.y += 8;
      // department bar
      const y = doc.y;
      doc.save().roundedRect(MARGIN, y, w, 20, 3).fill(SOFT).restore();
      doc.save().rect(MARGIN, y, 3, 20).fill(VIOLET).restore();
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text(clean(d.name), MARGIN + 10, y + 5, { width: w - 120, lineBreak: false });
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(`${qCount(d)} question${qCount(d) === 1 ? '' : 's'}`, MARGIN + w - 110, y + 6.5, { width: 100, align: 'right', lineBreak: false });
      doc.y = y + 24; doc.x = MARGIN;
      if (d.description) { doc.font('Helvetica-Oblique').fontSize(8).fillColor(MUTED).text(clean(d.description), MARGIN + 10, doc.y, { width: w - 10 }); doc.y += 3; }
      if (!d.fields.length) { doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(MUTED).text('No questions yet.', MARGIN + 10, doc.y, { width: w - 10 }); return; }
      let n = 0;
      for (const f of d.fields) {
        if (f.type === 'section') {
          ensureSpace(doc, 34);
          doc.y += 4;
          doc.font('Helvetica-Bold').fontSize(8).fillColor(VIOLET).text(clean(f.label).toUpperCase(), MARGIN + 10, doc.y, { width: w - 10, characterSpacing: 0.4 });
          doc.y += 2;
          continue;
        }
        n++;
        const notes = [Q_TYPE[f.type] || f.type];
        if (f.required) notes.push('Required');
        if (f.type === 'number') notes.push(f.details ? `one detail line per item${f.detailsLabel ? ` (${f.detailsLabel})` : ''}` : 'no detail lines');
        if (f.mention) notes.push('@mention who it is pending on');
        const extra = [];
        if (f.options && f.options.length) extra.push('Options: ' + f.options.join('  /  '));
        if (f.help) extra.push('Hint: ' + f.help);
        doc.font('Helvetica-Bold').fontSize(9);
        const lh = doc.heightOfString(clean(f.label), { width: w - 34 });
        ensureSpace(doc, lh + 12 + extra.length * 11);
        const qy = doc.y;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text(`${n}.`, MARGIN + 10, qy, { width: 20, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text(clean(f.label), MARGIN + 30, qy, { width: w - 34 });
        doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(clean(notes.join('  ·  ')), MARGIN + 30, doc.y + 0.5, { width: w - 34 });
        for (const e of extra) doc.font('Helvetica').fontSize(7.5).fillColor('#4a4870').text(clean(e), MARGIN + 30, doc.y + 0.5, { width: w - 34 });
        doc.y += 4;
      }
    });
  }
  footers(doc);
  doc.end();
}

module.exports = { sendReportPdf, sendReportsPdf, sendQuestionsPdf, fmtDate };
