// Builds the "Bulk add team members" templates the portal offers for download:
//   public/downloads/team-members-template.xlsx  (Excel, with an Instructions sheet)
//   public/downloads/team-members-template.csv   (same columns, for any spreadsheet app)
// Run: node scripts/make-team-template.js   (no extra packages: the .xlsx is zipped XML)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'public', 'downloads');
const HEADERS = ['Full name', 'Email (login)', 'Designation', 'Department', 'Password', 'Role'];
const ROLES = ['Employee', 'Team Lead', 'HR', 'C-D & Management', 'Director', 'Asst. Director'];
const ROWS = 300; // yellow input rows on the first sheet

const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i) => String.fromCharCode(65 + i);
const cell = (ref, text, s) => (text === '' || text == null ? `<c r="${ref}" s="${s}"/>`
  : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(text)}</t></is></c>`);
const row = (r, cells, ht) => `<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.join('')}</row>`;

// styles: 0 normal · 1 header · 2 yellow input · 3 title · 4 note (wrapped) · 5 table cell (wrapped) · 6 table header
const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5">
  <font><sz val="10"/><name val="Arial"/></font>
  <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
  <font><b/><sz val="14"/><color rgb="FF3B1C8C"/><name val="Arial"/></font>
  <font><i/><sz val="10"/><color rgb="FF555555"/><name val="Arial"/></font>
  <font><b/><sz val="10"/><name val="Arial"/></font>
</fonts>
<fills count="5">
  <fill><patternFill patternType="none"/></fill>
  <fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF5B2BD6"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFFFF9DB"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFEDE7FB"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
  <border><left/><right/><top/><bottom/><diagonal/></border>
  <border><left style="thin"><color rgb="FFD9D3EA"/></left><right style="thin"><color rgb="FFD9D3EA"/></right><top style="thin"><color rgb="FFD9D3EA"/></top><bottom style="thin"><color rgb="FFD9D3EA"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
  <xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
  <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
  <xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
  <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const widths = [26, 32, 24, 28, 18, 20];

// Sheet 1: where people type their team (header + yellow input rows)
const dataRows = [row(1, HEADERS.map((h, i) => cell(`${col(i)}1`, h, 1)), 22)];
for (let r = 2; r <= ROWS + 1; r++) dataRows.push(row(r, HEADERS.map((_, i) => cell(`${col(i)}${r}`, '', 2))));
const last = ROWS + 1;
const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${NS}>
<sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${dataRows.join('')}</sheetData>
<dataValidations count="3">
  <dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Role" error="Pick a role from the list, or leave it empty to use the role chosen on the Bulk add page." sqref="F2:F${last}"><formula1>${x(`"${ROLES.join(',')}"`)}</formula1></dataValidation>
  <dataValidation type="custom" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="Email" error="This doesn't look like an email address." sqref="B2:B${last}"><formula1>ISNUMBER(SEARCH("@",B2))</formula1></dataValidation>
  <dataValidation type="textLength" operator="greaterThanOrEqual" allowBlank="1" showErrorMessage="1" errorTitle="Password" error="Passwords need at least 8 characters. Leave it empty to get a random one." sqref="E2:E${last}"><formula1>8</formula1></dataValidation>
</dataValidations>
<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;

// Sheet 2: instructions, column guide and an example row
const guide = [
  ['Full name', 'Yes', 'First and last name.', 'Ali Raza'],
  ['Email (login)', 'Yes', 'Their login. Must be unique.', 'ali.raza@corzella.com'],
  ['Designation', 'No', 'Job title, shown on their reports.', 'Upwork Bidder'],
  ['Department', 'No', 'Exactly as it appears in the portal for the company you choose. Empty = the department chosen on the Bulk add page.', 'Business Development'],
  ['Password', 'No', 'At least 8 characters. Empty = a random password (shown and downloadable after the upload).', 'Corzella2026'],
  ['Role', 'No', `One of: ${ROLES.join(', ')}. Empty = the role chosen on the Bulk add page.`, 'Employee'],
];
let r = 1; const ins = [];
const put = (cells, ht) => { ins.push(row(r, cells, ht)); r++; };
put([cell('A1', 'How to add your team in bulk', 3)], 24);
r++;
for (const t of [
  '1. Go to the "Team members" sheet and type one person per row in the yellow cells (delete nothing above row 2).',
  '2. Save the file (Excel .xlsx or CSV both work).',
  '3. In the portal: Team members → 👥 Bulk add → choose the company, default department and default role → "Upload Excel or CSV".',
  '4. Every row is checked first. If a row has a problem, nothing is added and the portal tells you which row to fix.',
  '5. Download the logins list at the end and share each password privately.',
]) put([cell(`A${r}`, t, 4)]);
r++;
put(['What to enter', '', '', ''].map((h, i) => cell(`${col(i)}${r}`, i ? '' : h, 3)), 22);
put(['Column', 'Required?', 'What to enter', 'Example'].map((h, i) => cell(`${col(i)}${r}`, h, 6)));
for (const g of guide) put(g.map((v, i) => cell(`${col(i)}${r}`, v, 5)), 30);
r++;
put([cell(`A${r}`, 'Example of a filled-in row (type yours on the "Team members" sheet, not here)', 3)], 22);
put(HEADERS.map((h, i) => cell(`${col(i)}${r}`, h, 1)));
put(['Ali Raza', 'ali.raza@corzella.com', 'Upwork Bidder', 'Business Development', '', 'Employee'].map((v, i) => cell(`${col(i)}${r}`, v, 5)));
put(['Sara Khan', 'sara.khan@corzella.com', 'BD Lead', 'Business Development', 'Corzella2026', 'Team Lead'].map((v, i) => cell(`${col(i)}${r}`, v, 5)));
r++;
put([cell(`A${r}`, 'Yellow cells = where you type. Columns with "No" can be left empty.', 4)]);
const sheet2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${NS}>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols><col min="1" max="1" width="26" customWidth="1"/><col min="2" max="2" width="30" customWidth="1"/><col min="3" max="3" width="60" customWidth="1"/><col min="4" max="4" width="28" customWidth="1"/><col min="5" max="5" width="16" customWidth="1"/><col min="6" max="6" width="14" customWidth="1"/></cols>
<sheetData>${ins.join('')}</sheetData>
<mergeCells count="6">${[3, 4, 5, 6, 7].map((n) => `<mergeCell ref="A${n}:F${n}"/>`).join('')}<mergeCell ref="A${r - 1}:F${r - 1}"/></mergeCells>
<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;

const files = {
  '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
  '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook ${NS}><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Team members" sheetId="1" r:id="rId1"/><sheet name="Instructions" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  'xl/styles.xml': styles,
  'xl/worksheets/sheet1.xml': sheet1,
  'xl/worksheets/sheet2.xml': sheet2,
};

// minimal ZIP writer (deflate)
function zip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text, 'utf8'); const comp = zlib.deflateRawSync(data); const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x5b21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x5b21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(h, nameBuf, comp); centrals.push(c, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'team-members-template.xlsx'), zip(files));
fs.writeFileSync(path.join(OUT, 'team-members-template.csv'), `﻿${HEADERS.join(',')}\r\n`);
console.log('Templates written to', OUT);
