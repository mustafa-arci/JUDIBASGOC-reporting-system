// Builds the "Bulk add team members" Excel template from the live companies and departments.
// Each row picks its own Company, Department (dropdown limited to that company) and Role.
// Works in the browser (download button) and in Node (tests). An .xlsx is a zip of XML files;
// entries are stored uncompressed, so no library is needed.
const TEAM_COLUMNS = ['Full name', 'Email (login)', 'Designation', 'Company', 'Department', 'Role', 'Password'];
const TEAM_ROLES = ['Employee', 'Team Lead', 'HR', 'C-D & Management', 'Director', 'Asst. Director'];

function buildTeamTemplate(companies, roles = TEAM_ROLES, rowsCount = 500, rawFiles = false) {
  // companies: [{ name, departments: [name, ...] }]
  const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = (i) => String.fromCharCode(65 + i);
  const cell = (ref, text, s) => (text === '' || text == null ? `<c r="${ref}" s="${s}"/>`
    : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(text)}</t></is></c>`);
  const row = (r, cells, ht) => `<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.join('')}</row>`;
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const withDepts = companies.filter((c) => c.departments.length);
  const last = rowsCount + 1;

  // styles: 0 normal · 1 header · 2 yellow input · 3 title · 4 note · 5 table cell · 6 table header
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="14"/><color rgb="FF3B1C8C"/><name val="Arial"/></font><font><i/><sz val="10"/><color rgb="FF555555"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF5B2BD6"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF9DB"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDE7FB"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD9D3EA"/></left><right style="thin"><color rgb="FFD9D3EA"/></right><top style="thin"><color rgb="FFD9D3EA"/></top><bottom style="thin"><color rgb="FFD9D3EA"/></bottom><diagonal/></border></borders>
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

  // Sheet 3 "Lists" (hidden): A = companies; C/D = company + department pairs, grouped by company
  const pairs = withDepts.flatMap((c) => c.departments.map((d) => [c.name, d]));
  const listRows = [row(1, [cell('A1', 'Company', 6), cell('C1', 'Company', 6), cell('D1', 'Department', 6)])];
  for (let i = 0; i < Math.max(withDepts.length, pairs.length); i++) {
    const r = i + 2; const cells = [];
    if (withDepts[i]) cells.push(cell(`A${r}`, withDepts[i].name, 0));
    if (pairs[i]) cells.push(cell(`C${r}`, pairs[i][0], 0), cell(`D${r}`, pairs[i][1], 0));
    listRows.push(row(r, cells));
  }
  const sheetLists = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>
<cols><col min="1" max="1" width="28" customWidth="1"/><col min="3" max="3" width="28" customWidth="1"/><col min="4" max="4" width="34" customWidth="1"/></cols>
<sheetData>${listRows.join('')}</sheetData></worksheet>`;

  // Sheet 1 "Team members": header + yellow input rows with dropdowns
  const widths = [24, 30, 22, 22, 28, 18, 16];
  const dataRows = [row(1, TEAM_COLUMNS.map((h, i) => cell(`${col(i)}1`, h, 1)), 22)];
  for (let r = 2; r <= last; r++) dataRows.push(row(r, TEAM_COLUMNS.map((_, i) => cell(`${col(i)}${r}`, '', 2))));
  const companyList = `Lists!$A$2:$A$${Math.max(2, withDepts.length + 1)}`;
  const deptList = 'OFFSET(Lists!$D$1,MATCH($D2,Lists!$C:$C,0)-1,0,MAX(1,COUNTIF(Lists!$C:$C,$D2)),1)';
  const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${NS}>
<sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${dataRows.join('')}</sheetData>
<dataValidations count="5">
<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Company" error="Pick a company from the list." sqref="D2:D${last}"><formula1>${x(companyList)}</formula1></dataValidation>
<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Department" error="Pick the Company first, then one of its departments from the list." sqref="E2:E${last}"><formula1>${x(deptList)}</formula1></dataValidation>
<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Role" error="Pick a role from the list (empty = Employee)." sqref="F2:F${last}"><formula1>${x(`"${roles.join(',')}"`)}</formula1></dataValidation>
<dataValidation type="custom" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="Email" error="This doesn't look like an email address." sqref="B2:B${last}"><formula1>ISNUMBER(SEARCH("@",B2))</formula1></dataValidation>
<dataValidation type="textLength" operator="greaterThanOrEqual" allowBlank="1" showErrorMessage="1" errorTitle="Password" error="Passwords need at least 8 characters. Leave it empty to get a random one." sqref="G2:G${last}"><formula1>8</formula1></dataValidation>
</dataValidations>
<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;

  // Sheet 2 "Instructions"
  const exC = withDepts[0] || { name: 'Corzella', departments: ['Business Development'] };
  const exC2 = withDepts[1] || exC;
  const guide = [
    ['Full name', 'Yes', 'First and last name.', 'Ali Raza'],
    ['Email (login)', 'Yes', 'Their login. Must be unique.', 'ali.raza@company.com'],
    ['Designation', 'No', 'Job title, shown on their reports.', 'Upwork Bidder'],
    ['Company', 'Yes', 'Pick from the dropdown.', exC.name],
    ['Department', 'Yes', 'Pick the Company first; the dropdown then shows only that company\'s departments.', exC.departments[0]],
    ['Role', 'No', `One of: ${roles.join(', ')}. Empty = Employee.`, 'Employee'],
    ['Password', 'No', 'At least 8 characters. Empty = a random password, shown and downloadable after the upload.', 'Welcome2026'],
  ];
  let r = 1; const ins = [];
  const put = (cells, ht) => { ins.push(row(r, cells, ht)); r++; };
  put([cell('A1', 'How to add your team in bulk', 3)], 24); r++;
  const steps = [
    '1. On the "Team members" sheet, type one person per row in the yellow cells. Different companies, departments and roles can be mixed in one file.',
    '2. Company, Department and Role have dropdowns: pick the Company first, then the Department.',
    '3. Save the file, then in the portal open Team members → 👥 Bulk add and upload it.',
    '4. Every row is checked first. If a row has a problem, nothing is added and the portal tells you which row to fix.',
    '5. Download the logins list at the end and share each password privately.',
  ];
  const stepRows = steps.map((_, i) => r + i);
  for (const t of steps) put([cell(`A${r}`, t, 4)], 28);
  r++;
  put([cell(`A${r}`, 'Columns', 3)], 22);
  put(['Column', 'Required?', 'What to enter', 'Example'].map((h, i) => cell(`${col(i)}${r}`, h, 6)));
  for (const g of guide) put(g.map((v, i) => cell(`${col(i)}${r}`, v, 5)), 30);
  r++;
  const exTitle = r;
  put([cell(`A${r}`, 'Example rows (type yours on the "Team members" sheet, not here)', 3)], 22);
  put(TEAM_COLUMNS.map((h, i) => cell(`${col(i)}${r}`, h, 1)));
  put(['Ali Raza', 'ali.raza@company.com', 'Upwork Bidder', exC.name, exC.departments[0], 'Employee', ''].map((v, i) => cell(`${col(i)}${r}`, v, 5)));
  put(['Sara Khan', 'sara.khan@company.com', 'Team Lead', exC2.name, exC2.departments[exC2.departments.length - 1], 'Team Lead', 'Welcome2026'].map((v, i) => cell(`${col(i)}${r}`, v, 5)));
  r++;
  const legend = r;
  put([cell(`A${r}`, 'Yellow cells = where you type. Columns marked "No" can be left empty. The hidden "Lists" sheet feeds the dropdowns: don\'t edit it.', 4)], 28);
  const sheet2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${NS}>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>
<cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="26" customWidth="1"/><col min="3" max="3" width="58" customWidth="1"/><col min="4" max="4" width="24" customWidth="1"/><col min="5" max="5" width="26" customWidth="1"/><col min="6" max="6" width="14" customWidth="1"/><col min="7" max="7" width="14" customWidth="1"/></cols>
<sheetData>${ins.join('')}</sheetData>
<mergeCells count="${stepRows.length + 2}">${stepRows.map((n) => `<mergeCell ref="A${n}:G${n}"/>`).join('')}<mergeCell ref="A${exTitle}:G${exTitle}"/><mergeCell ref="A${legend}:G${legend}"/></mergeCells>
<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;

  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook ${NS}><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Team members" sheetId="1" r:id="rId1"/><sheet name="Instructions" sheetId="2" r:id="rId2"/><sheet name="Lists" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet1,
    'xl/worksheets/sheet2.xml': sheet2,
    'xl/worksheets/sheet3.xml': sheetLists,
  };
  return rawFiles ? files : zipStored(files);
}

// zip with uncompressed ("stored") entries
function zipStored(files) {
  const enc = new TextEncoder();
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const parts = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = enc.encode(text); const nm = enc.encode(name); const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 10, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(12, 0x5b21, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 10, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(14, 0x5b21, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, offset, true);
    parts.push(new Uint8Array(h.buffer), nm, data); central.push(new Uint8Array(c.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const cdSize = central.reduce((s, b) => s + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, Object.keys(files).length, true); e.setUint16(10, Object.keys(files).length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0)); let p = 0;
  for (const b of all) { out.set(b, p); p += b.length; }
  return out;
}
if (typeof module !== 'undefined') module.exports = { buildTeamTemplate, TEAM_COLUMNS, TEAM_ROLES };
