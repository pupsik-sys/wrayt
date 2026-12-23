// The icon on the phone's home screen: build/icon.svg on a full black square (iOS rounds the corners itself).
// Run with: npx electron catch/make-icon.js
const { app, BrowserWindow } = require('electron'), fs = require('fs'), path = require('path');
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.svg'), 'utf8').replace(/<circle[^>]*\/>/g, '').replace('viewBox="0 0 512 512" width="512" height="512"', 'viewBox="56 40 400 400" width="180" height="180"');
  const win = new BrowserWindow({ show: false, width: 180, height: 180, useContentSize: true, frame: false, backgroundColor: '#000000', webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:0;background:#000">${svg}</body>`)); await new Promise((r) => setTimeout(r, 300));
  fs.writeFileSync(path.join(__dirname, 'page', 'icon.png'), (await win.webContents.capturePage({ x: 0, y: 0, width: 180, height: 180 })).resize({ width: 180, height: 180, quality: 'best' }).toPNG()); app.quit();
});
