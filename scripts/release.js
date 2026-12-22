// npm run release            → 0.1.0 → 0.1.1
// npm run release -- minor   → 0.1.0 → 0.2.0
// Builds the installer, uploads it to GitHub Releases (installed apps pick it up),
// then commits, tags and pushes the code.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const run = (cmd, env) => execSync(cmd, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const out = (cmd) => execSync(cmd, { cwd: root }).toString().trim();

const pkgFile = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
if (pkg.build.publish[0].owner === 'GITHUB_USER') throw new Error('Set your GitHub username in package.json → build.publish.owner');

let token;
const gh = fs.existsSync('C:/Program Files/GitHub CLI/gh.exe') ? '"C:/Program Files/GitHub CLI/gh.exe"' : 'gh';
try { token = out(gh + ' auth token'); } catch { throw new Error('Not signed in to GitHub. Run: gh auth login'); }

const kind = process.argv[2] || 'patch';
const [maj, min, pat] = pkg.version.split('.').map(Number);
pkg.version = kind === 'major' ? `${maj + 1}.0.0` : kind === 'minor' ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
console.log(`\n→ Releasing wrayt ${pkg.version}\n`);

run('npx vite build');
// electron-builder uploads several files at once and each upload made its own release if there was none yet: 0.5.5 and 0.5.9
// ended up split in two, and the download links led to the wrong half. So: one hidden draft first, public once it's complete.
const { owner, repo } = pkg.build.publish[0], tag = `v${pkg.version}`, at = `--repo ${owner}/${repo}`;
run(`${gh} release create ${tag} ${at} --draft --title ${pkg.version} --notes ""`);
// big uploads sometimes time out: retry up to 3 times (already-uploaded files are skipped)
for (let attempt = 1; ; attempt++) {
  try { run('npx electron-builder --win --publish always', { GH_TOKEN: token }); break; }
  catch (e) { if (attempt >= 3) throw e; console.log(`\nUpload failed, retrying (${attempt + 1}/3)…\n`); }
}

run(`${gh} release edit ${tag} ${at} --draft=false --latest`);

run('git add -A');
run(`git commit -m "Release ${pkg.version}"`);
run(`git tag v${pkg.version}`);
run('git push');
run(`git push origin v${pkg.version}`);

// is it really there? (the same links installed apps use)
(async () => {
  const base = `https://github.com/${owner}/${repo}/releases`;
  const ok = async () => {
    const yml = await fetch(`${base}/latest/download/latest.yml`).then((r) => (r.ok ? r.text() : ''));
    const file = yml.includes(`version: ${pkg.version}\n`) && /^path: (.+)$/m.exec(yml)?.[1];
    return !!file && (await fetch(`${base}/download/${tag}/${file}`, { method: 'HEAD' })).ok;
  };
  for (let i = 0; i < 12; i++) {
    if (await ok().catch(() => false)) return console.log(`\n✓ wrayt ${pkg.version} is live. Installed apps update on their next start.\n`);
    await new Promise((r) => setTimeout(r, 10000));
  }
  console.error(`\n✗ ${tag} is uploaded, but its download links don't work. Look at ${base}\n`);
  process.exitCode = 1;
})();
