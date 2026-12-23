// npm run site: copies Catch (catch/page and catch/server) into the website's folder beside this one. Putting it online is a separate step.
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..'), site = path.join(root, '..', 'site');
if (!fs.existsSync(path.join(site, 'netlify.toml'))) throw new Error('No website folder at ' + site);
fs.rmSync(path.join(site, 'public', 'catch'), { recursive: true, force: true });
fs.cpSync(path.join(root, 'catch', 'page'), path.join(site, 'public', 'catch'), { recursive: true });
fs.mkdirSync(path.join(site, 'netlify', 'functions'), { recursive: true });
fs.copyFileSync(path.join(root, 'catch', 'server', 'catch.mjs'), path.join(site, 'netlify', 'functions', 'catch.mjs'));
console.log('Catch copied to ' + site);
