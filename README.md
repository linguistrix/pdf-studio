# PDF Studio

A 100% client-side, air-gapped PDF workspace that runs directly in your browser (or on GitHub Pages) with zero server, zero uploads, and zero installs.

## Features
- **Visual page grid:** Drop multiple PDFs and PNG/JPG/WebP images, color-coded by source, with thumbnail zoom.
- **Drag-and-drop reorder:** Reorder single pages or multi-selected groups (`Click`, `Ctrl+Click`, `Shift+Click`, `Odd`/`Even`/`Invert`), with full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
- **Page tools:** Rotate left/right, duplicate, reverse order, delete, insert blank pages, and **Alternate Mix** (interleave two PDFs for duplex scans).
- **Split & extract:** Split every $N$ pages, split by custom page ranges (`1-3, 4-end`), or extract selected pages (bundles multi-file outputs into a `.zip`).
- **PDF ↔ Images:** Convert images to PDF pages or export PDF pages as PNG/JPG.
- **Preview, Sign & Stamp:** Draw signatures, add text stamps (including Unicode), or upload PNG signatures (auto-scrubbed of EXIF) and drag/resize them on any page.
- **Watermarks, Page Numbers & Privacy Strip:** Add diagonal watermarks, custom page numbering, or strip all document/page metadata (Producer, timestamps/timezone, XMP, `/PieceInfo`, and optional `/Annots`).
- **Encrypted PDFs:** Handles both owner-locked (permissions-locked) and user-password PDFs locally via `PDF.js` and exports clean, unlocked high-res pages.
- **Themes:** Respects system light/dark preference with **Terracotta (Light)** and **Burgundy (Dark)** themes plus a manual toggle.

## Security & Privacy
- **100% local & air-gapped:** All libraries (`PDF.js`, `pdf-lib`, `JSZip`) are vendored in `lib/`.
- **Strict CSP:** Enforces `default-src 'none'; connect-src 'none'; script-src 'self'` (no network egress, no `eval`).
- **Hardened PDF.js:** Loads PDFs with `isEvalSupported: false` and `enableXfa: false`.

## Usage
Double-click `index.html` locally in Chrome or Edge, or host the folder statically (e.g., GitHub Pages).

## Credits
- **Created by:** [Antigravity](https://antigravity.google) (Google DeepMind) with [@linguistrix](https://github.com/linguistrix)
- **Built on:** [PDF.js](https://mozilla.github.io/pdf.js/), [pdf-lib](https://pdf-lib.js.org/), and [JSZip](https://stuk.github.io/jszip/)

