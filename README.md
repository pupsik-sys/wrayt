# wrayt

A very minimal writing app. Jet-black page, white text, nothing else until you need it.

![Writing in wrayt](docs/write.png)

## What it does

- **Just write.** Notes are plain Markdown files in a folder you choose (your *vault*). No account, and nothing leaves your computer unless you want it to.
- **Link notes** with `[[note name]]`. A new name creates the note right away.
- **Find** (`Ctrl+K`): what you edited last is right there; type to search every note and canvas.
- **Universe** (`Ctrl+G`): your notes as foggy stars. Linked notes are connected, and stars glow brighter the more connections they have. Drag one star onto another to link them.
- **Fonts like in Word**: download free fonts or add your own, per line or per note.
- **Draw** in white ink right where your cursor is (`Ctrl+D`). The space grows with your drawing, and when you're done it's a picture in your text: resize it, put words beside it, double-click to draw more.
- **Canvas**: an endless dotted board for ideas. Text with everything the editor can do, your notes as live windows, pictures, shapes, frames, a pen, and arrows that stay attached. Draw a shape and just start writing in it. The keys are the ones Figma uses, and everything lines up as you move it. `Ctrl+J` shows all your canvases as small pictures, in groups you make.
- **Images**: paste or drag them in, then resize.
- **Subnotes**: the sidebar sorts itself by your links, like the Universe: a main note with its linked notes under it. Drag a note somewhere else and it stays there.
- **Google Drive or OneDrive**, if you like: your vault can live in the folder of their desktop app, so it's backed up and on all your computers (Settings → General).
- **Export as PDF** (`Ctrl+E`): one continuous black page that looks exactly like the note or canvas.
- Headings `Ctrl+Shift+1/2/3`, bold `Ctrl+B`, italic `Ctrl+I`, fullscreen `F11`, zoom `Ctrl +/-`. All shortcuts are listed in Settings → Controls.

![A canvas](docs/canvas.png)

![The Universe view](docs/universe.png)

## Download (Windows)

Get the latest installer from **[Releases](https://github.com/pupsik-sys/simpl-releases/releases/latest)** and run it. It installs for your user only and updates itself when a new version is out.

Windows may show *"Windows protected your PC"* because the app isn't code-signed. Click **More info → Run anyway**.

## Build it yourself

Needs [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start          # build and run the app
npm run dist       # make a Windows installer in release/
```

`npx vite` opens the interface in a browser with sample notes (no files are touched), which is handy for working on the design.

### How it's put together

- `electron/`: the desktop side (files, fonts, PDF export, updates). The page can only reach files inside your vault.
- `src/`: the interface. [TipTap](https://tiptap.dev) is the editor, the Universe is drawn on a plain HTML canvas. `node --test` runs the tests.
- Your vault holds `*.md` notes, `attachments/` for images and drawings (SVG), `canvases/` for canvases (the open [JSON Canvas](https://jsoncanvas.org) format), and a hidden `.simpl/` folder for settings and fonts.

## License

[MIT](LICENSE). Do what you like with it.
