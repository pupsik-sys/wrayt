// Fonts live in <vault>/.simpl/fonts/<Family>/ with a fonts.json manifest,
// so they travel with the notes. Open-source fonts come from Fontsource (Google Fonts + more).
const { app, ipcMain, dialog, BrowserWindow, shell } = require('electron');
const path = require('path');
const fs = require('fs/promises');

const API = 'https://api.fontsource.org/v1/fonts';
const SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'];

module.exports = function registerFonts(getVault) {
  const dir = () => path.join(getVault(), '.simpl', 'fonts');
  const manifestFile = () => path.join(dir(), 'fonts.json');
  // folder/file names: no separators, no "..", no control chars, sane length
  const safe = (s) => {
    const v = String(s ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/^\.+/, '').trim().slice(0, 120);
    if (!v) throw new Error('Bad name');
    return v;
  };
  // resolve a path under the fonts folder, refuse anything that escapes it
  const inFonts = (...parts) => {
    const base = path.resolve(dir());
    const p = path.resolve(base, ...parts);
    if (!p.startsWith(base + path.sep)) throw new Error('Path outside fonts folder');
    return p;
  };
  const FONT_FILE = /^[^\\/:*?"<>|]+\.(woff2?|ttf|otf)$/i;

  async function manifest() {
    try { return JSON.parse(await fs.readFile(manifestFile(), 'utf8')); } catch { return []; }
  }
  async function saveManifest(m) {
    await fs.mkdir(dir(), { recursive: true });
    await fs.writeFile(manifestFile(), JSON.stringify(m, null, 2));
  }

  // whole catalogue, cached for a week
  ipcMain.handle('fonts:catalog', async () => {
    const cache = path.join(app.getPath('userData'), 'font-catalog.json');
    try {
      const c = JSON.parse(await fs.readFile(cache, 'utf8'));
      if (Date.now() - c.at < 7 * 864e5) return c.list;
    } catch {}
    const res = await fetch(API);
    if (!res.ok) throw new Error('Could not reach the font library');
    const list = (await res.json())
      .filter((f) => f.category !== 'icons' && f.subsets.includes('latin'))
      .map((f) => ({ id: f.id, family: f.family, category: f.category }));
    await fs.writeFile(cache, JSON.stringify({ at: Date.now(), list }));
    return list;
  });

  // installed fonts with their bytes, ready for FontFace()
  ipcMain.handle('fonts:installed', async () => {
    const m = await manifest();
    const out = [];
    for (const f of m) {
      const files = [];
      for (const file of f.files) {
        try {
          if (typeof file.file !== 'string' || !FONT_FILE.test(file.file)) continue; // fonts.json comes from the vault: don't trust it
          files.push({ weight: String(file.weight || '400'), style: file.style === 'italic' ? 'italic' : 'normal',
            unicodeRange: typeof file.unicodeRange === 'string' ? file.unicodeRange : undefined,
            data: await fs.readFile(inFonts(safe(f.family), file.file)) });
        } catch {}
      }
      if (files.length) out.push({ family: f.family, source: f.source, files });
    }
    return out;
  });

  ipcMain.handle('fonts:download', async (_, id) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/.test(id)) throw new Error('Bad font id');
    const res = await fetch(`${API}/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error('Font not found');
    const info = await res.json();
    const weights = Object.keys(info.variants).map(Number);
    const near = (w) => weights.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
    const wanted = [...new Set([near(400), near(700)])];
    const folder = inFonts(safe(info.family));
    await fs.mkdir(folder, { recursive: true });
    const files = [];
    for (const w of wanted) {
      for (const style of ['normal', 'italic']) {
        const v = info.variants[w]?.[style];
        if (!v) continue;
        for (const sub of SUBSETS) {
          const url = v[sub]?.url?.woff2;
          if (typeof url !== 'string' || !url.startsWith('https://')) continue;
          const r = await fetch(url);
          if (!r.ok) continue;
          const file = `${w}-${style}-${sub}.woff2`;
          await fs.writeFile(path.join(folder, file), Buffer.from(await r.arrayBuffer()));
          files.push({ file, weight: String(w), style, unicodeRange: info.unicodeRange?.[sub] });
        }
      }
    }
    if (!files.length) throw new Error('No downloadable files for this font');
    const m = (await manifest()).filter((f) => f.family !== info.family);
    m.push({ family: info.family, source: 'library', id, files });
    await saveManifest(m);
    return info.family;
  });

  ipcMain.handle('fonts:upload', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: 'Add font files', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
    });
    if (r.canceled) return [];
    const m = await manifest();
    const added = new Set();
    for (const src of r.filePaths) {
      const base = path.basename(src).replace(/\.(ttf|otf|woff2?)$/i, '');
      const weight = /black|heavy/i.test(base) ? '900' : /extrabold/i.test(base) ? '800' : /semibold/i.test(base) ? '600'
        : /bold/i.test(base) ? '700' : /medium/i.test(base) ? '500' : /light/i.test(base) ? '300' : '400';
      const style = /italic|oblique/i.test(base) ? 'italic' : 'normal';
      const family = safe(base
        .replace(/[-_ ]?(extra|semi|demi)?(bold|black|heavy|medium|light|thin|regular|italic|oblique|book)+/gi, '')
        .replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()) || base;
      const folder = inFonts(family);
      await fs.mkdir(folder, { recursive: true });
      const file = path.basename(src);
      await fs.copyFile(src, path.join(folder, file));
      let entry = m.find((f) => f.family === family);
      if (!entry) { entry = { family, source: 'upload', files: [] }; m.push(entry); }
      entry.files = entry.files.filter((x) => x.file !== file).concat({ file, weight, style });
      added.add(family);
    }
    await saveManifest(m);
    return [...added];
  });

  ipcMain.handle('fonts:remove', async (_, family) => {
    const m = await manifest();
    try { await shell.trashItem(inFonts(safe(family))); } catch {}
    await saveManifest(m.filter((f) => f.family !== family));
  });
};
