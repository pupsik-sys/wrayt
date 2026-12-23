// In-memory stand-in for the desktop file API, so the UI can be previewed in a plain browser.
import { fileName } from './names.js';

export function mockApi() {
  const files = new Map(Object.entries({
    'Field notes': '## Today\n\nMost good ideas start with [[curiosity]]. The rest is [[practice]].\n\nSee also [[reading list]] and [[the night sky]].',
    curiosity: 'Questions worth keeping: [[open questions]], [[sketches]] and [[projects]].',
    projects: 'In progress: [[habits]], [[writing]].',
    writing: 'Drafts for [[essays]] and [[editing]].',
    essays: 'List: [[essay ideas]], [[style]], [[rhythm]].',
    practice: '', 'reading list': '[[the night sky]]', 'the night sky': '', 'open questions': '', sketches: '', habits: '[[morning pages]]',
    editing: '', 'essay ideas': '', style: '', rhythm: '', 'morning pages': '',
  }));
  let settings = {};
  const drawings = new Map(), sketches = new Map(), canvases = new Map();
  let fonts = [];
  const caught = new Map(location.hash === '#catch' ? ['why do we save the best for last?', 'Film idea: start with the ending, then let the audience wonder how it got there', 'call grandma', 'book: Momo', 'A title that is a question\n\n- short\n- honest\n- a little strange'].map((t, i) => [`2026-12-2${i}-14053${i}-0123456789abcde${i}`, t]) : []);
  const images = new Map();
  let inCloud = null, onProgress = () => {}, stop = false; // Google Drive, played: Settings → General → Move my vault there
  return {
    vaultClouds: async () => (inCloud ? { 'C:/demo vault': inCloud } : {}),
    missingVault: async () => null,
    restoreVault: async () => [],
    onVault: () => {},
    cloudState: async () => ({ found: [{ id: 'google', kind: 'google', label: 'Google Drive' }, { id: 'onedrive', kind: 'onedrive', label: 'OneDrive' }], here: inCloud, name: 'demo vault' }),
    moveToCloud: async (id) => { stop = false; for (let i = 0; i <= 80 && !stop; i++) { onProgress(i, 80); await new Promise((r) => setTimeout(r, 25)); } if (stop) return { error: 'stopped' }; inCloud = id === 'google' ? 'Google Drive' : 'OneDrive'; return { ok: true }; },
    stopCloud: async () => { stop = true; },
    showVault: async () => {},
    onCloudProgress: (fn) => { onProgress = fn; },
    currentVault: async () => 'C:/demo vault',
    pickVault: async () => 'C:/demo vault',
    recentVaults: async () => ['C:/demo vault', 'C:/another vault'],
    switchVault: async (v) => v,
    list: async () => [...files].map(([name, text], i) => ({ name, text, mtime: -i })),
    read: async (n) => files.get(n) ?? '',
    write: async (n, t) => void files.set(n, t),
    create: async (n) => { n = fileName(n).trim() || 'Untitled'; let name = n, i = 2; while (files.has(name)) name = `${n} ${i++}`; files.set(name, ''); return name; },
    rename: async (a, b) => { b = fileName(b).trim(); if (files.has(b)) return a; files.set(b, files.get(a)); files.delete(a); return b; },
    trash: async (n) => void files.delete(n),
    readDrawing: async (n) => drawings.get(n) ?? null,
    writeDrawing: async (n, s) => void (s ? drawings.set(n, s) : drawings.delete(n)),
    backupNote: async () => {},
    readSketch: async (rel) => sketches.get(rel) ?? null,
    writeSketch: async (rel, svg) => void sketches.set(rel, svg),
    dropSketch: async (rel) => void sketches.delete(rel),
    copyPng: async () => true,
    listCanvases: async () => [...canvases].map(([name, text]) => ({ name, text, mtime: 0 })),
    readCanvas: async (n) => canvases.get(n) ?? '',
    writeCanvas: async (n, t) => void canvases.set(n, t),
    createCanvas: async (n) => { n = fileName(n).trim() || 'Canvas'; let name = n, i = 2; while (canvases.has(name)) name = `${n} ${i++}`; canvases.set(name, ''); return name; },
    renameCanvas: async (a, b) => { b = fileName(b).trim(); if (canvases.has(b)) return a; canvases.set(b, canvases.get(a)); canvases.delete(a); return b; },
    trashCanvas: async (n) => void canvases.delete(n),
    // Catch, played: add #catch to the address
    catchState: async () => (location.hash === '#catch' ? { paired: true } : null),
    catchPair: async () => ({ link: 'https://wrayt.netlify.app/catch/#B' + 'x'.repeat(86) + '.' + 'y'.repeat(32) }),
    catchLook: async () => ({ got: [] }),
    catchList: async () => [...caught].map(([id, text]) => ({ id, text })),
    catchWrite: async (id, text) => { caught.set(id, text); return {}; },
    catchAdd: async (id, text) => void caught.set(id, text),
    catchTrash: async (id) => { caught.delete(id); return {}; },
    catchCopy: async () => {},
    onCatch: (fn) => { window.catchOne = (text) => { const id = `2026-12-23-14${String(caught.size).padStart(4, '0')}-${Math.random().toString(16).slice(2, 10)}00000000`; caught.set(id, text); fn([id]); }; },
    fontCatalog: async () => (await (await fetch('https://api.fontsource.org/v1/fonts')).json())
      .filter((f) => f.category !== 'icons' && f.subsets.includes('latin')).map((f) => ({ id: f.id, family: f.family, category: f.category })),
    installedFonts: async () => fonts,
    downloadFont: async (id) => {
      const info = await (await fetch('https://api.fontsource.org/v1/fonts/' + id)).json();
      const files = [];
      for (const style of ['normal', 'italic']) {
        const url = info.variants['400']?.[style]?.latin?.url?.woff2;
        if (url) files.push({ weight: '400', style, data: await (await fetch(url)).arrayBuffer() });
      }
      fonts.push({ family: info.family, source: 'library', files });
      return info.family;
    },
    uploadFonts: async () => [],
    removeFont: async (f) => { fonts = fonts.filter((x) => x.family !== f); },
    saveImage: async (bytes, mime) => { const rel = `attachments/image-${images.size}.png`; images.set(rel, URL.createObjectURL(new Blob([bytes], { type: mime }))); return rel; },
    imageUrl: (rel) => images.get(rel) || rel,
    readClipImage: async () => null,
    fetchImage: async (url) => { const rel = `attachments/web-${images.size}.png`; images.set(rel, url); return rel; },
    copyImage: async () => true,
    getSettings: async () => settings,
    setSettings: async (s) => void (settings = s),
  };
}
