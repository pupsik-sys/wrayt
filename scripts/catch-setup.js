// node scripts/catch-setup.js: makes Catch belong to the wrayt on this PC. Writes a new secret into wrayt's own folder (wrayt
// locks it when it starts next) and prints its fingerprint, which goes to the website as CATCH_OWNER. The secret itself is never shown.
const fs = require('fs'), path = require('path'), { randomBytes, createHash } = require('crypto');
const file = path.join(process.env.APPDATA, 'wrayt', 'catch.json'), secret = randomBytes(32).toString('base64url');
if (fs.existsSync(file)) { console.error('Catch is already set up on this PC: ' + file); process.exit(1); }
fs.writeFileSync(file, JSON.stringify({ owner: secret }), { flag: 'wx' });
console.log('CATCH_OWNER=' + createHash('sha256').update(secret).digest('hex'));
