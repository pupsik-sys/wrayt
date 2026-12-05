# wrayt

A very minimal writing app. Jet-black page, white text, nothing else until you need it.

![Writing in wrayt](docs/write.png)

## What it does

- **Just write.** Notes are plain Markdown files in a folder you choose (your *vault*). No account, no cloud, nothing leaves your computer.
- **Link notes** with `[[note name]]`. A new name creates the note right away.
- **Universe** (`Ctrl+G`): your notes as foggy stars. Linked notes are connected, and stars glow brighter the more connections they have. Drag one star onto another to link them.
- **Fonts like in Word**: download free fonts or add your own, per line or per note.
- **Draw** over the page in white ink (`Ctrl+D`).
- **Images**: paste or drag them in, then resize.
- **Subnotes**: drag a note onto another in the sidebar.
- **Export as PDF** (`Ctrl+P`): one continuous black page that looks exactly like the note.
- Headings `Ctrl+Shift+1/2/3`, bold `Ctrl+B`, italic `Ctrl+I`, fullscreen `F11`, zoom `Ctrl +/-`. All shortcuts are listed in Settings → Controls.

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
- `src/`: the interface. [TipTap](https://tiptap.dev) is the editor, the Universe is a plain canvas.
- Your vault holds `*.md` notes, `attachments/` for images, `drawings/` for ink, and a hidden `.simpl/` folder for settings and fonts.

## License

[MIT](LICENSE). Do what you like with it.
