// Renders build/icon.svg to PNGs and a multi-size Windows .ico.
// Run with: npx electron build/make-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(__dirname, 'icon.svg'), 'utf8');
  const win = new BrowserWindow({ show: false, width: 512, height: 512, transparent: true, frame: false, webPreferences: { offscreen: true } });
  const pngs = {};
  for (const s of [...SIZES, 512]) {
    const html = `<html><body style="margin:0;background:transparent">${svg.replace('width="512" height="512"', `width="${s}" height="${s}"`)}</body></html>`;
    win.setContentSize(s, s);
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise((r) => setTimeout(r, 150));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: s, height: s });
    pngs[s] = img.resize({ width: s, height: s, quality: 'best' }).toPNG();
  }
  fs.writeFileSync(path.join(__dirname, 'icon.png'), pngs[512]);

  // ICO = header + directory + embedded PNGs
  const n = SIZES.length;
  const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(n, 4);
  const dir = Buffer.alloc(16 * n);
  let offset = 6 + 16 * n;
  SIZES.forEach((s, i) => {
    const d = pngs[s];
    dir.writeUInt8(s >= 256 ? 0 : s, i * 16); dir.writeUInt8(s >= 256 ? 0 : s, i * 16 + 1);
    dir.writeUInt16LE(1, i * 16 + 4); dir.writeUInt16LE(32, i * 16 + 6);
    dir.writeUInt32LE(d.length, i * 16 + 8); dir.writeUInt32LE(offset, i * 16 + 12);
    offset += d.length;
  });
  fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([header, dir, ...SIZES.map((s) => pngs[s])]));
  console.log('icon.png + icon.ico written');
  app.quit();
});
