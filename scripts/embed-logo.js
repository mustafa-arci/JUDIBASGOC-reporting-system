// Rebuild pdf-logo.js from public/logo.png (run after changing the logo):  node scripts/embed-logo.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const b64 = fs.readFileSync(path.join(root, 'public', 'logo.png')).toString('base64');
fs.writeFileSync(path.join(root, 'pdf-logo.js'),
  "// Judibas G.O.C logo for PDFs, embedded so it also works inside a Netlify Function.\n"
  + '// Regenerate after changing public/logo.png:  node scripts/embed-logo.js\n'
  + `module.exports = Buffer.from('${b64}', 'base64');\n`);
console.log('pdf-logo.js updated');
