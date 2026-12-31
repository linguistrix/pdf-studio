/* PDF Studio — 100% Client-Side, Air-Gapped Local PDF Workspace */
(() => {
  // Configure local PDF.js worker safely for both file:// and http(s)://
  if (window.location.protocol !== 'file:' && window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
  }

  // Safe localStorage wrappers (prevents crashes on strict file:// privacy profiles)
  const safeStorage = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    remove(k) { try { localStorage.removeItem(k); } catch {} }
  };

  // Theme handling: respects system light (Terracotta) / dark (Burgundy) by default,
  // with a 3-way cycle button: Auto -> Terracotta Light -> Burgundy Dark
  const THEME_KEY = 'pdf_studio_theme';
  function applyTheme(mode) {
    const root = document.documentElement;
    const btn = document.getElementById('btnThemeToggle');
    const icon = document.getElementById('themeIcon');
    if (mode === 'light') {
      root.setAttribute('data-theme', 'light');
      if (icon) icon.textContent = '☀';
      if (btn) btn.title = 'Theme: Light (Terracotta) — click to switch';
    } else if (mode === 'dark') {
      root.setAttribute('data-theme', 'dark');
      if (icon) icon.textContent = '☾';
      if (btn) btn.title = 'Theme: Dark (Burgundy) — click to switch';
    } else {
      root.removeAttribute('data-theme');
      if (icon) icon.textContent = '◐';
      if (btn) btn.title = 'Theme: System Auto (Terracotta / Burgundy) — click to switch';
    }
  }
  let currentTheme = safeStorage.get(THEME_KEY) || 'auto';
  applyTheme(currentTheme);
  document.getElementById('btnThemeToggle')?.addEventListener('click', () => {
    currentTheme = currentTheme === 'auto' ? 'light' : currentTheme === 'light' ? 'dark' : 'auto';
    if (currentTheme === 'auto') safeStorage.remove(THEME_KEY);
    else safeStorage.set(THEME_KEY, currentTheme);
    applyTheme(currentTheme);
  });

  const SOURCE_COLORS = [
    '#c45530', '#a62c4b', '#d97706', '#0d9488', '#7c3aed',
    '#2563eb', '#b91c1c', '#4d7c0f', '#be185d', '#0369a1'
  ];

  // Application State
  const state = {
    sources: new Map(), // sourceId -> { id, name, type, color, bytes, pdfJsDoc, isEncrypted, mimeType, width, height }
    pages: [],          // Array of { uid, sourceId, pageIndex (0-based), rotation (0|90|180|270), thumbUrl, stamps: [] }
    selected: new Set(),
    lastSelectedIdx: null,
    history: [],
    future: [],
    watermark: {
      enabled: false,
      text: 'CONFIDENTIAL',
      size: 54,
      opacity: 0.22,
      rotation: 45,
      color: '#dc2626'
    },
    pageNumbers: {
      enabled: false,
      format: '{n} / {total}',
      position: 'bottom-center',
      start: 1,
      size: 11
    },
    metadata: {
      filename: 'merged.pdf',
      title: '',
      author: '',
      subject: '',
      strip: false,
      stripAnnots: false
    },
    previewIdx: null,
    dragSrcIdx: null
  };

  let uidCounter = 1;
  const nextUid = () => `p_${uidCounter++}`;
  let sourceCounter = 1;

  // DOM References
  const $ = (id) => document.getElementById(id);
  const el = {
    fileInput: $('fileInput'),
    emptyState: $('emptyState'),
    pageGrid: $('pageGrid'),
    subbar: $('subbar'),
    sourcesBar: $('sourcesBar'),
    dragOverlay: $('dragOverlay'),
    pageCountLabel: $('pageCountLabel'),
    selectedCountLabel: $('selectedCountLabel'),
    zoomSlider: $('zoomSlider'),
    toast: $('toast'),
    watermarkDot: $('watermarkDot'),
    // Buttons
    btnAddBlank: $('btnAddBlank'),
    btnEmptyBlank: $('btnEmptyBlank'),
    btnUndo: $('btnUndo'),
    btnRedo: $('btnRedo'),
    btnAlternateMix: $('btnAlternateMix'),
    btnWatermark: $('btnWatermark'),
    btnMetadata: $('btnMetadata'),
    btnExportImages: $('btnExportImages'),
    btnSplit: $('btnSplit'),
    btnExportPdf: $('btnExportPdf'),
    btnSelectAll: $('btnSelectAll'),
    btnSelectOdd: $('btnSelectOdd'),
    btnSelectEven: $('btnSelectEven'),
    btnSelectInvert: $('btnSelectInvert'),
    btnSelectNone: $('btnSelectNone'),
    btnRotateLeft: $('btnRotateLeft'),
    btnRotateRight: $('btnRotateRight'),
    btnDuplicate: $('btnDuplicate'),
    btnReverse: $('btnReverse'),
    btnDelete: $('btnDelete'),
    btnClearAll: $('btnClearAll'),
    // Preview / Sign
    previewModal: $('previewModal'),
    previewTitle: $('previewTitle'),
    previewSubtitle: $('previewSubtitle'),
    previewCanvas: $('previewCanvas'),
    stampLayer: $('stampLayer'),
    signPanel: $('signPanel'),
    sigPad: $('sigPad'),
    btnOpenSignDrawer: $('btnOpenSignDrawer'),
    btnPreviewPrev: $('btnPreviewPrev'),
    btnPreviewNext: $('btnPreviewNext'),
    btnClearSigPad: $('btnClearSigPad'),
    btnPlaceDrawnSig: $('btnPlaceDrawnSig'),
    btnPlaceTextStamp: $('btnPlaceTextStamp'),
    btnClearPageStamps: $('btnClearPageStamps'),
    stampImageInput: $('stampImageInput')
  };

  // --- Toast Helper ---
  let toastTimer = null;
  function showToast(msg, duration = 3000) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    if (duration > 0) {
      toastTimer = setTimeout(() => { el.toast.hidden = true; }, duration);
    }
  }

  // --- Undo / Redo ---
  function clonePages(pages) {
    return pages.map(p => ({
      ...p,
      stamps: p.stamps.map(s => ({ ...s }))
    }));
  }

  function pushHistory() {
    state.history.push(clonePages(state.pages));
    if (state.history.length > 40) state.history.shift();
    state.future = [];
    updateHistoryButtons();
  }

  function undo() {
    if (!state.history.length) return;
    state.future.push(clonePages(state.pages));
    state.pages = state.history.pop();
    state.selected.clear();
    renderAll();
    updateHistoryButtons();
  }

  function redo() {
    if (!state.future.length) return;
    state.history.push(clonePages(state.pages));
    state.pages = state.future.pop();
    state.selected.clear();
    renderAll();
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    el.btnUndo.disabled = state.history.length === 0;
    el.btnRedo.disabled = state.future.length === 0;
  }

  // --- File Ingestion ---
  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    showToast(`Loading ${files.length} file(s)...`, 0);
    pushHistory();
    let addedCount = 0;
    let encryptedCount = 0;

    for (const file of files) {
      try {
        const lower = file.name.toLowerCase();
        if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
          const res = await ingestPdf(file);
          addedCount += res.pages;
          if (res.isEncrypted) encryptedCount++;
        } else if (file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower)) {
          addedCount += await ingestImage(file);
        }
      } catch (err) {
        console.error(err);
        showToast(`Failed to load ${file.name}: ${err.message}`, 4500);
      }
    }

    renderAll();
    if (encryptedCount > 0) {
      showToast(`Added ${addedCount} page(s). Encrypted PDF detected — those pages will export as unlocked high-res renders.`, 5000);
    } else if (addedCount > 0) {
      showToast(`Added ${addedCount} page(s).`);
    }
  }

  // Hardened PDF.js loader: disables eval (mitigates CVE-2024-4367), disables XFA,
  // and handles user-password-protected PDFs interactively.
  async function openPdfJsDocument(bytes, filename) {
    let password = undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const task = pdfjsLib.getDocument({
          data: bytes.slice(),
          password,
          isEvalSupported: false,
          enableXfa: false,
          useSystemFonts: false
        });
        const doc = await task.promise;
        return { doc, usedPassword: Boolean(password) };
      } catch (err) {
        if (err && err.name === 'PasswordException') {
          const promptMsg = attempt === 0
            ? `"${filename}" is password-protected. Enter password to unlock it locally:`
            : `Incorrect password for "${filename}". Try again:`;
          const entered = window.prompt(promptMsg);
          if (entered === null) throw new Error('Password entry cancelled');
          password = entered;
        } else {
          throw err;
        }
      }
    }
    throw new Error('Too many incorrect password attempts');
  }

  async function ingestPdf(file) {
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    const { doc: pdfJsDoc, usedPassword } = await openPdfJsDocument(bytes, file.name);

    // Probe whether pdf-lib can read this PDF unencrypted; if encrypted (owner or user password),
    // flag it so export uses high-DPI PDF.js rasterization instead of silently corrupting streams.
    let isEncrypted = usedPassword;
    if (!isEncrypted) {
      try {
        const probe = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
        if (probe.isEncrypted) isEncrypted = true;
      } catch (e) {
        if (/encrypt/i.test(String(e?.message || e))) {
          isEncrypted = true;
        }
      }
    }

    const sourceId = `src_${sourceCounter++}`;
    const color = SOURCE_COLORS[(sourceCounter - 2) % SOURCE_COLORS.length];

    state.sources.set(sourceId, {
      id: sourceId,
      name: file.name,
      type: 'pdf',
      color,
      bytes,
      pdfJsDoc,
      isEncrypted
    });

    if (state.sources.size === 1) {
      state.metadata.filename = sanitizeFilename(file.name.replace(/\.pdf$/i, '') + '_edited.pdf');
      $('metaFilename').value = state.metadata.filename;
    }

    for (let i = 0; i < pdfJsDoc.numPages; i++) {
      state.pages.push({
        uid: nextUid(),
        sourceId,
        pageIndex: i,
        rotation: 0,
        thumbUrl: null,
        stamps: []
      });
    }
    return { pages: pdfJsDoc.numPages, isEncrypted };
  }

  async function ingestImage(file) {
    const { cleanDataUrl, bytes, mimeType, width, height } = await sanitizeImageFile(file, file.type === 'image/jpeg');
    const sourceId = `src_${sourceCounter++}`;
    const color = SOURCE_COLORS[(sourceCounter - 2) % SOURCE_COLORS.length];

    state.sources.set(sourceId, {
      id: sourceId,
      name: file.name,
      type: 'image',
      color,
      bytes,
      mimeType,
      dataUrl: cleanDataUrl,
      width,
      height
    });

    state.pages.push({
      uid: nextUid(),
      sourceId,
      pageIndex: 0,
      rotation: 0,
      thumbUrl: cleanDataUrl,
      stamps: []
    });
    return 1;
  }

  // Re-encodes any uploaded image through a fresh canvas: strips EXIF/GPS/PNG text chunks
  // and guarantees clean PNG or JPEG output compatible with pdf-lib.
  async function sanitizeImageFile(file, preferJpeg = false) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const img = await loadImage(dataUrl);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);

    const mimeType = preferJpeg ? 'image/jpeg' : 'image/png';
    const cleanDataUrl = canvas.toDataURL(mimeType, 0.92);
    const width = canvas.width;
    const height = canvas.height;
    clearCanvas(canvas);
    return { cleanDataUrl, bytes: dataUrlToUint8Array(cleanDataUrl), mimeType, width, height };
  }

  function addBlankPage() {
    pushHistory();
    let blankId = null;
    for (const [id, src] of state.sources.entries()) {
      if (src.type === 'blank') { blankId = id; break; }
    }
    if (!blankId) {
      blankId = `src_${sourceCounter++}`;
      state.sources.set(blankId, {
        id: blankId,
        name: 'Blank Page (Letter)',
        type: 'blank',
        color: '#94a3b8',
        width: 612,
        height: 792
      });
    }

    const newPage = {
      uid: nextUid(),
      sourceId: blankId,
      pageIndex: 0,
      rotation: 0,
      thumbUrl: createBlankThumb(),
      stamps: []
    };

    if (state.selected.size > 0) {
      let insertAt = state.pages.length;
      state.pages.forEach((p, idx) => {
        if (state.selected.has(p.uid)) insertAt = idx + 1;
      });
      state.pages.splice(insertAt, 0, newPage);
    } else {
      state.pages.push(newPage);
    }

    renderAll();
    showToast('Inserted blank page.');
  }

  function createBlankThumb() {
    const c = document.createElement('canvas');
    c.width = 220;
    c.height = 285;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    clearCanvas(c);
    return url;
  }

  // --- Thumbnail Rendering ---
  async function renderThumbnail(pageObj, imgEl) {
    if (pageObj.thumbUrl) {
      imgEl.src = pageObj.thumbUrl;
      return;
    }
    const src = state.sources.get(pageObj.sourceId);
    if (!src || src.type !== 'pdf') return;

    const canvas = document.createElement('canvas');
    try {
      const pdfPage = await src.pdfJsDoc.getPage(pageObj.pageIndex + 1);
      const viewport = pdfPage.getViewport({ scale: 0.45 });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await pdfPage.render({
        canvasContext: canvas.getContext('2d'),
        viewport
      }).promise;
      pageObj.thumbUrl = canvas.toDataURL('image/jpeg', 0.82);
      imgEl.src = pageObj.thumbUrl;
    } catch (e) {
      console.error('Thumb render error:', e);
    } finally {
      clearCanvas(canvas);
    }
  }

  // --- Render Workspace (DOM-safe, no dynamic innerHTML) ---
  function renderAll() {
    const hasPages = state.pages.length > 0;
    el.emptyState.hidden = hasPages;
    el.pageGrid.hidden = !hasPages;
    el.subbar.hidden = !hasPages;
    el.sourcesBar.hidden = !hasPages;

    el.btnExportPdf.disabled = !hasPages;
    el.btnSplit.disabled = !hasPages;
    el.btnExportImages.disabled = !hasPages;
    el.btnWatermark.disabled = !hasPages;
    el.btnMetadata.disabled = !hasPages;
    el.btnAlternateMix.disabled = getActivePdfSources().length < 2;

    el.watermarkDot.hidden = !(state.watermark.enabled || state.pageNumbers.enabled);

    el.pageCountLabel.textContent = `${state.pages.length} page${state.pages.length === 1 ? '' : 's'}`;
    if (state.selected.size > 0) {
      el.selectedCountLabel.hidden = false;
      el.selectedCountLabel.textContent = `${state.selected.size} selected`;
    } else {
      el.selectedCountLabel.hidden = true;
    }

    renderSourcesBar();
    renderGrid();
  }

  function getActivePdfSources() {
    const usedIds = new Set(state.pages.map(p => p.sourceId));
    return Array.from(state.sources.values()).filter(s => usedIds.has(s.id));
  }

  function renderSourcesBar() {
    const active = getActivePdfSources();
    el.sourcesBar.textContent = '';
    active.forEach(src => {
      const count = state.pages.filter(p => p.sourceId === src.id).length;
      const chip = document.createElement('div');
      chip.className = 'source-chip';

      const dot = document.createElement('span');
      dot.className = 'source-dot';
      dot.style.background = src.color;

      const nameSpan = document.createElement('span');
      nameSpan.textContent = src.isEncrypted ? `🔒 ${src.name}` : src.name;
      if (src.isEncrypted) {
        chip.title = 'Encrypted PDF — decrypted locally via PDF.js; exports as unlocked high-res pages';
      }

      const countSpan = document.createElement('span');
      countSpan.className = 'muted';
      countSpan.textContent = `(${count})`;

      chip.append(dot, nameSpan, countSpan);
      el.sourcesBar.appendChild(chip);
    });
  }

  function renderGrid() {
    el.pageGrid.textContent = '';
    state.pages.forEach((pageObj, idx) => {
      const src = state.sources.get(pageObj.sourceId);
      if (!src) return;

      const card = document.createElement('div');
      card.className = 'page-card' + (state.selected.has(pageObj.uid) ? ' selected' : '');
      card.draggable = true;
      card.dataset.idx = idx;

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'thumb-wrap';

      const img = document.createElement('img');
      img.alt = `Page ${idx + 1}`;
      img.style.transform = `rotate(${pageObj.rotation}deg)`;
      thumbWrap.appendChild(img);
      renderThumbnail(pageObj, img);

      if (pageObj.stamps.length > 0) {
        const badge = document.createElement('span');
        badge.className = 'stamp-badge';
        badge.textContent = `${pageObj.stamps.length} stamp${pageObj.stamps.length > 1 ? 's' : ''}`;
        thumbWrap.appendChild(badge);
      }

      // Hover Quick Actions (DOM-built)
      const actions = document.createElement('div');
      actions.className = 'card-hover-actions';
      const miniSpecs = [
        { act: 'preview', title: 'Preview / Sign', label: '🔍', cls: 'card-mini-btn' },
        { act: 'rotate', title: 'Rotate 90°', label: '↻', cls: 'card-mini-btn' },
        { act: 'delete', title: 'Delete', label: '✕', cls: 'card-mini-btn danger' }
      ];
      miniSpecs.forEach(sp => {
        const btn = document.createElement('button');
        btn.className = sp.cls;
        btn.dataset.act = sp.act;
        btn.title = sp.title;
        btn.textContent = sp.label;
        actions.appendChild(btn);
      });

      actions.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'preview') openPreview(idx);
        if (act === 'rotate') {
          pushHistory();
          pageObj.rotation = (pageObj.rotation + 90) % 360;
          renderAll();
        }
        if (act === 'delete') {
          pushHistory();
          state.selected.delete(pageObj.uid);
          state.pages.splice(idx, 1);
          renderAll();
        }
      });
      thumbWrap.appendChild(actions);

      const meta = document.createElement('div');
      meta.className = 'page-meta';

      const pageNum = document.createElement('span');
      pageNum.className = 'page-num';
      pageNum.textContent = `#${idx + 1}`;

      const pageSource = document.createElement('span');
      pageSource.className = 'page-source';
      pageSource.title = `${src.name} · p.${pageObj.pageIndex + 1}`;

      const dot = document.createElement('span');
      dot.className = 'source-dot';
      dot.style.background = src.color;

      pageSource.append(dot, document.createTextNode(src.name));
      meta.append(pageNum, pageSource);

      // Touch/mobile action bar (reorder left/right, preview, rotate, delete)
      const touchBar = document.createElement('div');
      touchBar.className = 'card-touch-bar';
      const touchSpecs = [
        { act: 'left', label: '←', title: 'Move earlier', disabled: idx === 0 },
        { act: 'right', label: '→', title: 'Move later', disabled: idx === state.pages.length - 1 },
        { act: 'preview', label: '🔍', title: 'Preview / Sign' },
        { act: 'rotate', label: '↻', title: 'Rotate 90°' },
        { act: 'delete', label: '✕', title: 'Delete', cls: 'danger' }
      ];
      touchSpecs.forEach(sp => {
        const btn = document.createElement('button');
        btn.className = 'card-touch-btn' + (sp.cls ? ` ${sp.cls}` : '');
        btn.dataset.act = sp.act;
        btn.title = sp.title;
        btn.textContent = sp.label;
        if (sp.disabled) btn.disabled = true;
        touchBar.appendChild(btn);
      });
      touchBar.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn || btn.disabled) return;
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'left' && idx > 0) {
          pushHistory();
          [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
          renderAll();
        } else if (act === 'right' && idx < state.pages.length - 1) {
          pushHistory();
          [state.pages[idx], state.pages[idx + 1]] = [state.pages[idx + 1], state.pages[idx]];
          renderAll();
        } else if (act === 'preview') {
          openPreview(idx);
        } else if (act === 'rotate') {
          pushHistory();
          pageObj.rotation = (pageObj.rotation + 90) % 360;
          renderAll();
        } else if (act === 'delete') {
          pushHistory();
          state.selected.delete(pageObj.uid);
          state.pages.splice(idx, 1);
          renderAll();
        }
      });

      card.append(thumbWrap, meta, touchBar);

      // Selection Click
      card.addEventListener('click', (e) => {
        if (e.shiftKey && state.lastSelectedIdx !== null) {
          const [a, b] = [Math.min(state.lastSelectedIdx, idx), Math.max(state.lastSelectedIdx, idx)];
          for (let i = a; i <= b; i++) state.selected.add(state.pages[i].uid);
        } else if (e.ctrlKey || e.metaKey) {
          if (state.selected.has(pageObj.uid)) state.selected.delete(pageObj.uid);
          else state.selected.add(pageObj.uid);
        } else {
          if (state.selected.size === 1 && state.selected.has(pageObj.uid)) {
            state.selected.clear();
          } else {
            state.selected.clear();
            state.selected.add(pageObj.uid);
          }
        }
        state.lastSelectedIdx = idx;
        renderAll();
      });

      card.addEventListener('dblclick', () => openPreview(idx));

      // Drag-and-drop reorder
      card.addEventListener('dragstart', (e) => {
        state.dragSrcIdx = idx;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        document.querySelectorAll('.page-card.drag-over').forEach(c => c.classList.remove('drag-over'));
        state.dragSrcIdx = null;
      });
      card.addEventListener('dragover', (e) => {
        if (state.dragSrcIdx === null) return;
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', (e) => {
        if (state.dragSrcIdx === null) return;
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('drag-over');
        const fromIdx = state.dragSrcIdx;
        const toIdx = idx;
        if (fromIdx === toIdx) return;

        pushHistory();
        const draggedPage = state.pages[fromIdx];
        if (state.selected.has(draggedPage.uid) && state.selected.size > 1) {
          const moving = state.pages.filter(p => state.selected.has(p.uid));
          const targetUid = state.pages[toIdx].uid;
          const remaining = state.pages.filter(p => !state.selected.has(p.uid));
          let insertIdx = remaining.findIndex(p => p.uid === targetUid);
          if (insertIdx === -1) insertIdx = remaining.length;
          else if (fromIdx < toIdx) insertIdx += 1;
          remaining.splice(insertIdx, 0, ...moving);
          state.pages = remaining;
        } else {
          const [moved] = state.pages.splice(fromIdx, 1);
          state.pages.splice(toIdx, 0, moved);
        }
        renderAll();
      });

      el.pageGrid.appendChild(card);
    });
  }

  // --- Selection & Batch Page Actions ---
  function getTargetPages() {
    if (state.selected.size > 0) {
      return state.pages.filter(p => state.selected.has(p.uid));
    }
    return state.pages;
  }

  el.btnSelectAll.onclick = () => { state.pages.forEach(p => state.selected.add(p.uid)); renderAll(); };
  el.btnSelectNone.onclick = () => { state.selected.clear(); renderAll(); };
  el.btnSelectOdd.onclick = () => {
    state.selected.clear();
    state.pages.forEach((p, i) => { if (i % 2 === 0) state.selected.add(p.uid); });
    renderAll();
  };
  el.btnSelectEven.onclick = () => {
    state.selected.clear();
    state.pages.forEach((p, i) => { if (i % 2 === 1) state.selected.add(p.uid); });
    renderAll();
  };
  el.btnSelectInvert.onclick = () => {
    state.pages.forEach(p => {
      if (state.selected.has(p.uid)) state.selected.delete(p.uid);
      else state.selected.add(p.uid);
    });
    renderAll();
  };

  el.btnRotateLeft.onclick = () => {
    pushHistory();
    getTargetPages().forEach(p => { p.rotation = (p.rotation + 270) % 360; });
    renderAll();
  };
  el.btnRotateRight.onclick = () => {
    pushHistory();
    getTargetPages().forEach(p => { p.rotation = (p.rotation + 90) % 360; });
    renderAll();
  };
  el.btnDuplicate.onclick = () => {
    const targets = getTargetPages();
    if (!targets.length) return;
    pushHistory();
    const targetSet = new Set(targets.map(t => t.uid));
    const next = [];
    state.pages.forEach(p => {
      next.push(p);
      if (targetSet.has(p.uid)) {
        next.push({ ...p, uid: nextUid(), stamps: p.stamps.map(s => ({ ...s })) });
      }
    });
    state.pages = next;
    renderAll();
    showToast(`Duplicated ${targets.length} page(s).`);
  };
  el.btnReverse.onclick = () => {
    pushHistory();
    if (state.selected.size > 1) {
      const indices = [];
      state.pages.forEach((p, i) => { if (state.selected.has(p.uid)) indices.push(i); });
      const subset = indices.map(i => state.pages[i]).reverse();
      indices.forEach((pos, k) => { state.pages[pos] = subset[k]; });
    } else {
      state.pages.reverse();
    }
    renderAll();
    showToast('Reversed page order.');
  };
  el.btnDelete.onclick = () => {
    if (!state.selected.size) { showToast('Select pages to delete first.'); return; }
    pushHistory();
    const count = state.selected.size;
    state.pages = state.pages.filter(p => !state.selected.has(p.uid));
    state.selected.clear();
    renderAll();
    showToast(`Deleted ${count} page(s).`);
  };

  // Properly destroys PDF.js workers/buffers and clears history so Undo cannot crash
  el.btnClearAll.onclick = () => {
    if (!confirm('Clear all loaded files and pages from memory?')) return;
    for (const src of state.sources.values()) {
      try { src.pdfJsDoc?.destroy(); } catch {}
    }
    state.pages = [];
    state.selected.clear();
    state.sources.clear();
    state.history = [];
    state.future = [];
    state.lastSelectedIdx = null;
    updateHistoryButtons();
    renderAll();
    showToast('Workspace and document memory cleared.');
  };

  el.zoomSlider.oninput = (e) => {
    document.documentElement.style.setProperty('--thumb-size', `${e.target.value}px`);
  };

  // --- Preview & Interactive Stamp / Signature ---
  async function openPreview(idx) {
    state.previewIdx = idx;
    el.previewModal.hidden = false;
    await renderPreviewPage();
  }

  async function renderPreviewPage() {
    const idx = state.previewIdx;
    if (idx === null || !state.pages[idx]) return;
    const pageObj = state.pages[idx];
    const src = state.sources.get(pageObj.sourceId);

    el.previewTitle.textContent = `Page ${idx + 1} of ${state.pages.length}`;
    el.previewSubtitle.textContent = `${src.name} (orig p.${pageObj.pageIndex + 1})`;
    el.btnPreviewPrev.disabled = idx === 0;
    el.btnPreviewNext.disabled = idx === state.pages.length - 1;

    await renderPageToCanvas(pageObj, el.previewCanvas, 1.5);
    renderStampsOverlay();
  }

  // Unified page-to-canvas renderer (handles PDF, image, blank, and rotation consistently)
  async function renderPageToCanvas(pageObj, canvas, scale = 1.5) {
    const src = state.sources.get(pageObj.sourceId);
    const ctx = canvas.getContext('2d');

    if (src.type === 'pdf') {
      const pdfPage = await src.pdfJsDoc.getPage(pageObj.pageIndex + 1);
      const viewport = pdfPage.getViewport({
        scale,
        rotation: (pdfPage.rotate + pageObj.rotation) % 360
      });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    } else if (src.type === 'image') {
      const img = await loadImage(src.dataUrl);
      const rot = pageObj.rotation;
      const swap = rot === 90 || rot === 270;
      const w = Math.round(img.naturalWidth * Math.min(1, (900 * (scale / 1.5)) / Math.max(img.naturalWidth, img.naturalHeight)));
      const h = Math.round(img.naturalHeight * Math.min(1, (900 * (scale / 1.5)) / Math.max(img.naturalWidth, img.naturalHeight)));
      canvas.width = swap ? h : w;
      canvas.height = swap ? w : h;
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();
    } else {
      const swap = pageObj.rotation === 90 || pageObj.rotation === 270;
      canvas.width = Math.round((swap ? src.height : src.width) * (scale / 1.5));
      canvas.height = Math.round((swap ? src.width : src.height) * (scale / 1.5));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  function renderStampsOverlay() {
    el.stampLayer.textContent = '';
    const pageObj = state.pages[state.previewIdx];
    if (!pageObj) return;

    pageObj.stamps.forEach((st, sIdx) => {
      const box = document.createElement('div');
      box.className = 'placed-stamp';
      box.style.left = `${st.xPct * 100}%`;
      box.style.top = `${st.yPct * 100}%`;
      box.style.width = `${st.wPct * 100}%`;
      box.style.height = `${st.hPct * 100}%`;

      if (st.type === 'image') {
        const img = document.createElement('img');
        img.src = st.dataUrl;
        box.appendChild(img);
      } else {
        const span = document.createElement('span');
        span.textContent = st.text;
        span.style.color = st.color;
        span.style.fontWeight = '700';
        span.style.fontSize = `${Math.max(12, st.fontSize * 1.3)}px`;
        span.style.whiteSpace = 'nowrap';
        box.appendChild(span);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'stamp-del';
      delBtn.textContent = '✕';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        pageObj.stamps.splice(sIdx, 1);
        renderStampsOverlay();
        renderGrid();
      };
      box.appendChild(delBtn);

      const resizer = document.createElement('div');
      resizer.className = 'stamp-resize';
      box.appendChild(resizer);

      // Drag to move (Pointer Events: works with mouse, touch, and stylus)
      box.addEventListener('pointerdown', (e) => {
        if (e.target === resizer || e.target === delBtn) return;
        e.preventDefault();
        box.setPointerCapture?.(e.pointerId);
        const rect = el.stampLayer.getBoundingClientRect();
        const startX = e.clientX, startY = e.clientY;
        const origX = st.xPct, origY = st.yPct;

        const onMove = (ev) => {
          st.xPct = clamp(origX + (ev.clientX - startX) / rect.width, 0, 1 - st.wPct);
          st.yPct = clamp(origY + (ev.clientY - startY) / rect.height, 0, 1 - st.hPct);
          box.style.left = `${st.xPct * 100}%`;
          box.style.top = `${st.yPct * 100}%`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      // Drag corner to resize (Pointer Events)
      resizer.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        resizer.setPointerCapture?.(e.pointerId);
        const rect = el.stampLayer.getBoundingClientRect();
        const startX = e.clientX, startY = e.clientY;
        const origW = st.wPct, origH = st.hPct;

        const onMove = (ev) => {
          st.wPct = clamp(origW + (ev.clientX - startX) / rect.width, 0.05, 1 - st.xPct);
          st.hPct = clamp(origH + (ev.clientY - startY) / rect.height, 0.03, 1 - st.yPct);
          box.style.width = `${st.wPct * 100}%`;
          box.style.height = `${st.hPct * 100}%`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      el.stampLayer.appendChild(box);
    });
  }

  el.btnPreviewPrev.onclick = () => { if (state.previewIdx > 0) { state.previewIdx--; renderPreviewPage(); } };
  el.btnPreviewNext.onclick = () => { if (state.previewIdx < state.pages.length - 1) { state.previewIdx++; renderPreviewPage(); } };
  el.btnOpenSignDrawer.onclick = () => { el.signPanel.hidden = !el.signPanel.hidden; };

  // Signature Pad Drawing (Pointer Events: mouse, touch, and stylus)
  let sigDrawing = false;
  let sigColor = '#111827';
  const sigCtx = el.sigPad.getContext('2d');
  sigCtx.lineWidth = 2.6;
  sigCtx.lineCap = 'round';
  sigCtx.lineJoin = 'round';

  function getSigPos(e) {
    const r = el.sigPad.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (el.sigPad.width / r.width),
      y: (e.clientY - r.top) * (el.sigPad.height / r.height)
    };
  }
  el.sigPad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.sigPad.setPointerCapture?.(e.pointerId);
    sigDrawing = true;
    const p = getSigPos(e);
    sigCtx.strokeStyle = sigColor;
    sigCtx.beginPath();
    sigCtx.moveTo(p.x, p.y);
  });
  el.sigPad.addEventListener('pointermove', (e) => {
    if (!sigDrawing) return;
    e.preventDefault();
    const p = getSigPos(e);
    sigCtx.lineTo(p.x, p.y);
    sigCtx.stroke();
  });
  const stopSig = () => { sigDrawing = false; };
  el.sigPad.addEventListener('pointerup', stopSig);
  el.sigPad.addEventListener('pointercancel', stopSig);

  document.querySelectorAll('.color-dot').forEach(dot => {
    dot.onclick = () => {
      document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
      dot.classList.add('active');
      sigColor = dot.dataset.sigColor;
    };
  });
  el.btnClearSigPad.onclick = () => sigCtx.clearRect(0, 0, el.sigPad.width, el.sigPad.height);

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.signTab;
      $('signTabDraw').hidden = tab !== 'draw';
      $('signTabText').hidden = tab !== 'text';
      $('signTabImage').hidden = tab !== 'image';
    };
  });

  el.btnPlaceDrawnSig.onclick = () => {
    const dataUrl = el.sigPad.toDataURL('image/png');
    addStampToCurrentPage({ type: 'image', dataUrl, xPct: 0.35, yPct: 0.72, wPct: 0.3, hPct: 0.1 });
  };

  el.btnPlaceTextStamp.onclick = () => {
    const text = $('textStampInput').value.trim();
    if (!text) return showToast('Enter stamp text first.');
    addStampToCurrentPage({
      type: 'text',
      text,
      color: $('textStampColor').value,
      fontSize: Number($('textStampSize').value) || 18,
      xPct: 0.3,
      yPct: 0.5,
      wPct: 0.35,
      hPct: 0.06
    });
  };

  // Re-encodes uploaded stamp images via <canvas> to strip EXIF/GPS and validate format
  el.stampImageInput.onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const { cleanDataUrl } = await sanitizeImageFile(f, false);
      addStampToCurrentPage({ type: 'image', dataUrl: cleanDataUrl, xPct: 0.35, yPct: 0.7, wPct: 0.28, hPct: 0.12 });
    } catch (err) {
      showToast(`Unsupported stamp image: ${err.message}`, 3500);
    } finally {
      e.target.value = '';
    }
  };

  function addStampToCurrentPage(stamp) {
    const pageObj = state.pages[state.previewIdx];
    if (!pageObj) return;
    pageObj.stamps.push(stamp);
    renderStampsOverlay();
    renderGrid();
  }

  el.btnClearPageStamps.onclick = () => {
    const pageObj = state.pages[state.previewIdx];
    if (!pageObj) return;
    pageObj.stamps = [];
    renderStampsOverlay();
    renderGrid();
  };

  // --- Coordinate Mapping for Rotated Pages ---
  // Maps a visual rectangle (vx, vy from top-left of displayed page, vw, vh) into
  // PDF MediaBox coordinates (bottom-left origin) and rotation angle.
  function visualRectToPdf(vx, vy, vw, vh, mediaW, mediaH, rotDeg) {
    const r = ((rotDeg % 360) + 360) % 360;
    if (r === 90) {
      return { x: vy + vh, y: vx, width: vw, height: vh, rotate: 90 };
    }
    if (r === 180) {
      return { x: mediaW - vx, y: vy + vh, width: vw, height: vh, rotate: 180 };
    }
    if (r === 270) {
      return { x: mediaW - vy - vh, y: mediaH - vx, width: vw, height: vh, rotate: 270 };
    }
    return { x: vx, y: mediaH - vy - vh, width: vw, height: vh, rotate: 0 };
  }

  function isWinAnsiSafe(str) {
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 0x20 || code > 0xFF) return false;
    }
    return true;
  }

  // Renders Unicode text to a transparent PNG so non-Latin scripts/emoji never crash pdf-lib
  function renderTextToPngBytes(text, fontSizePt, colorHex, bold = true) {
    const scale = 3;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const fontStr = `${bold ? '700 ' : ''}${fontSizePt * scale}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.font = fontStr;
    const metrics = ctx.measureText(text);
    const w = Math.ceil(metrics.width) + 16;
    const h = Math.ceil(fontSizePt * scale * 1.35);
    canvas.width = Math.max(1, w);
    canvas.height = Math.max(1, h);
    ctx.font = fontStr;
    ctx.fillStyle = colorHex;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 8, h / 2);
    const bytes = dataUrlToUint8Array(canvas.toDataURL('image/png'));
    const outW = w / scale;
    const outH = h / scale;
    clearCanvas(canvas);
    return { bytes, width: outW, height: outH };
  }

  // --- Core PDF Builder (pdf-lib + hardened metadata stripping & encrypted fallback) ---
  async function buildPdfBytes(pageList) {
    const { PDFDocument, PDFName, rgb, degrees, StandardFonts } = PDFLib;
    const strip = state.metadata.strip;
    const outDoc = await PDFDocument.create({ updateMetadata: !strip });
    const font = await outDoc.embedFont(StandardFonts.Helvetica);
    const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);

    const loadedSrcDocs = new Map();
    const total = pageList.length;

    for (let i = 0; i < total; i++) {
      const p = pageList[i];
      const src = state.sources.get(p.sourceId);
      let outPage;

      if (src.type === 'pdf' && !src.isEncrypted) {
        if (!loadedSrcDocs.has(src.id)) {
          loadedSrcDocs.set(src.id, await PDFDocument.load(src.bytes, { updateMetadata: false }));
        }
        const srcDoc = loadedSrcDocs.get(src.id);
        const [copied] = await outDoc.copyPages(srcDoc, [p.pageIndex]);
        outPage = outDoc.addPage(copied);

        if (strip) {
          outPage.node.delete(PDFName.of('Metadata'));
          outPage.node.delete(PDFName.of('PieceInfo'));
        }
        if (state.metadata.stripAnnots) {
          outPage.node.delete(PDFName.of('Annots'));
        }

        if (p.rotation) {
          const cur = outPage.getRotation().angle;
          outPage.setRotation(degrees((cur + p.rotation) % 360));
        }
      } else if (src.type === 'pdf' && src.isEncrypted) {
        // Safely rasterize decrypted PDF.js page at ~180 DPI so encrypted PDFs export cleanly & unlocked
        const pdfPage = await src.pdfJsDoc.getPage(p.pageIndex + 1);
        const baseVp = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + p.rotation) % 360 });
        const renderVp = pdfPage.getViewport({ scale: 2.5, rotation: (pdfPage.rotate + p.rotation) % 360 });
        const c = document.createElement('canvas');
        c.width = renderVp.width;
        c.height = renderVp.height;
        await pdfPage.render({ canvasContext: c.getContext('2d'), viewport: renderVp }).promise;
        const jpgBytes = dataUrlToUint8Array(c.toDataURL('image/jpeg', 0.92));
        clearCanvas(c);

        const embedded = await outDoc.embedJpg(jpgBytes);
        outPage = outDoc.addPage([baseVp.width, baseVp.height]);
        outPage.drawImage(embedded, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
      } else if (src.type === 'image') {
        const embedded = src.mimeType === 'image/jpeg'
          ? await outDoc.embedJpg(src.bytes)
          : await outDoc.embedPng(src.bytes);
        const maxSide = 792;
        const scale = Math.min(1, maxSide / Math.max(embedded.width, embedded.height));
        const w = embedded.width * scale;
        const h = embedded.height * scale;
        outPage = outDoc.addPage([w, h]);
        outPage.drawImage(embedded, { x: 0, y: 0, width: w, height: h });
        if (p.rotation) outPage.setRotation(degrees(p.rotation));
      } else {
        outPage = outDoc.addPage([src.width, src.height]);
        if (p.rotation) outPage.setRotation(degrees(p.rotation));
      }

      const { width: mediaW, height: mediaH } = outPage.getSize();
      const pageRot = ((outPage.getRotation().angle % 360) + 360) % 360;
      const visW = (pageRot === 90 || pageRot === 270) ? mediaH : mediaW;
      const visH = (pageRot === 90 || pageRot === 270) ? mediaW : mediaH;

      // Apply placed stamps/signatures (mapped accurately for rotated pages)
      for (const st of p.stamps) {
        const vx = st.xPct * visW;
        const vy = st.yPct * visH;
        const vw = st.wPct * visW;
        const vh = st.hPct * visH;
        const mapped = visualRectToPdf(vx, vy, vw, vh, mediaW, mediaH, pageRot);

        if (st.type === 'image') {
          const bytes = dataUrlToUint8Array(st.dataUrl);
          const emb = st.dataUrl.startsWith('data:image/jpeg')
            ? await outDoc.embedJpg(bytes)
            : await outDoc.embedPng(bytes);
          outPage.drawImage(emb, {
            x: mapped.x,
            y: mapped.y,
            width: mapped.width,
            height: mapped.height,
            rotate: degrees(mapped.rotate)
          });
        } else if (st.type === 'text') {
          if (isWinAnsiSafe(st.text)) {
            const c = hexToRgb01(st.color);
            outPage.drawText(st.text, {
              x: mapped.x,
              y: mapped.y + (pageRot === 0 ? vh * 0.25 : 0),
              size: st.fontSize || 18,
              font: boldFont,
              color: rgb(c.r, c.g, c.b),
              rotate: degrees(mapped.rotate)
            });
          } else {
            const png = renderTextToPngBytes(st.text, st.fontSize || 18, st.color, true);
            const emb = await outDoc.embedPng(png.bytes);
            outPage.drawImage(emb, {
              x: mapped.x,
              y: mapped.y,
              width: Math.min(vw, png.width),
              height: Math.min(vh, png.height),
              rotate: degrees(mapped.rotate)
            });
          }
        }
      }

      // Apply Watermark
      if (state.watermark.enabled && state.watermark.text.trim()) {
        const wm = state.watermark;
        const totalRot = (wm.rotation + pageRot) % 360;
        if (isWinAnsiSafe(wm.text)) {
          const c = hexToRgb01(wm.color);
          const textWidth = boldFont.widthOfTextAtSize(wm.text, wm.size);
          const rad = (totalRot * Math.PI) / 180;
          outPage.drawText(wm.text, {
            x: (mediaW - textWidth * Math.cos(rad)) / 2,
            y: (mediaH - textWidth * Math.sin(rad)) / 2,
            size: wm.size,
            font: boldFont,
            color: rgb(c.r, c.g, c.b),
            opacity: wm.opacity,
            rotate: degrees(totalRot)
          });
        } else {
          const png = renderTextToPngBytes(wm.text, wm.size, wm.color, true);
          const emb = await outDoc.embedPng(png.bytes);
          outPage.drawImage(emb, {
            x: (mediaW - png.width) / 2,
            y: (mediaH - png.height) / 2,
            width: png.width,
            height: png.height,
            opacity: wm.opacity,
            rotate: degrees(totalRot)
          });
        }
      }

      // Apply Page Numbers (in visual orientation)
      if (state.pageNumbers.enabled) {
        const pn = state.pageNumbers;
        const label = pn.format
          .replace('{n}', String(pn.start + i))
          .replace('{total}', String(pn.start + total - 1));
        const margin = 24;
        const tw = isWinAnsiSafe(label) ? font.widthOfTextAtSize(label, pn.size) : label.length * pn.size * 0.6;
        let vx = (visW - tw) / 2;
        let vy = visH - margin - pn.size;
        if (pn.position === 'bottom-right') vx = visW - tw - margin;
        if (pn.position === 'bottom-left') vx = margin;
        if (pn.position === 'top-right') { vx = visW - tw - margin; vy = margin; }
        if (pn.position === 'top-center') { vy = margin; }

        const mapped = visualRectToPdf(vx, vy, tw, pn.size, mediaW, mediaH, pageRot);
        if (isWinAnsiSafe(label)) {
          outPage.drawText(label, {
            x: mapped.x,
            y: mapped.y,
            size: pn.size,
            font,
            color: rgb(0.2, 0.2, 0.2),
            rotate: degrees(mapped.rotate)
          });
        } else {
          const png = renderTextToPngBytes(label, pn.size, '#333333', false);
          const emb = await outDoc.embedPng(png.bytes);
          outPage.drawImage(emb, {
            x: mapped.x,
            y: mapped.y,
            width: png.width,
            height: png.height,
            rotate: degrees(mapped.rotate)
          });
        }
      }
    }

    // Apply or truly strip document-level metadata
    if (strip) {
      outDoc.catalog.delete(PDFName.of('Metadata'));
      delete outDoc.context.trailerInfo.Info;
    } else {
      if (state.metadata.title) outDoc.setTitle(state.metadata.title);
      if (state.metadata.author) outDoc.setAuthor(state.metadata.author);
      if (state.metadata.subject) outDoc.setSubject(state.metadata.subject);
      outDoc.setCreator('PDF Studio (Local)');
      outDoc.setProducer('PDF Studio');
    }

    return await outDoc.save();
  }

  // --- Export Merged PDF ---
  el.btnExportPdf.onclick = async () => {
    try {
      showToast('Building PDF...', 0);
      const bytes = await buildPdfBytes(state.pages);
      const name = ensurePdfExt(sanitizeFilename(state.metadata.filename || 'merged.pdf'));
      downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
      showToast(`Exported ${name} (${formatBytes(bytes.length)})`);
    } catch (err) {
      console.error(err);
      showToast(`Export failed: ${err.message}`, 4000);
    }
  };

  // --- Split Modal ---
  el.btnSplit.onclick = () => { $('splitModal').hidden = false; };
  $('btnRunSplit').onclick = async () => {
    const mode = document.querySelector('input[name="splitMode"]:checked').value;
    const baseName = sanitizeFilename((state.metadata.filename || 'document').replace(/\.pdf$/i, '')) || 'document';

    try {
      if (mode === 'selected') {
        const subset = state.pages.filter(p => state.selected.has(p.uid));
        if (!subset.length) return showToast('No pages selected.');
        showToast('Extracting selected pages...', 0);
        const bytes = await buildPdfBytes(subset);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${baseName}_selected.pdf`);
        $('splitModal').hidden = true;
        showToast(`Extracted ${subset.length} page(s).`);
        return;
      }

      let chunks = [];
      if (mode === 'every') {
        const n = Math.max(1, parseInt($('splitEveryN').value, 10) || 1);
        for (let i = 0; i < state.pages.length; i += n) {
          chunks.push({ label: `pages_${i + 1}-${Math.min(i + n, state.pages.length)}`, pages: state.pages.slice(i, i + n) });
        }
      } else if (mode === 'ranges') {
        const raw = $('splitRanges').value.trim();
        if (!raw) return showToast('Enter page ranges like 1-3, 4-end');
        const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
        for (const part of parts) {
          const m = part.match(/^(\d+)(?:\s*-\s*(\d+|end))?$/i);
          if (!m) return showToast(`Invalid range: "${part}"`);
          const start = Math.max(1, parseInt(m[1], 10));
          const end = m[2] ? (m[2].toLowerCase() === 'end' ? state.pages.length : Math.min(state.pages.length, parseInt(m[2], 10))) : start;
          if (start > end || start > state.pages.length) return showToast(`Out-of-bounds range: "${part}"`);
          chunks.push({ label: `pages_${start}-${end}`, pages: state.pages.slice(start - 1, end) });
        }
      }

      showToast(`Splitting into ${chunks.length} PDF(s)...`, 0);
      if (chunks.length === 1) {
        const bytes = await buildPdfBytes(chunks[0].pages);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${baseName}_${chunks[0].label}.pdf`);
      } else {
        const zip = new JSZip();
        for (let i = 0; i < chunks.length; i++) {
          const bytes = await buildPdfBytes(chunks[i].pages);
          zip.file(`${String(i + 1).padStart(2, '0')}_${baseName}_${chunks[i].label}.pdf`, bytes);
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(zipBlob, `${baseName}_split.zip`);
      }
      $('splitModal').hidden = true;
      showToast(`Split complete (${chunks.length} file${chunks.length > 1 ? 's' : ''}).`);
    } catch (err) {
      console.error(err);
      showToast(`Split error: ${err.message}`, 4000);
    }
  };

  // --- Export Pages to Images (streams directly into JSZip, respects rotation) ---
  el.btnExportImages.onclick = () => { $('imagesModal').hidden = false; };
  $('btnRunExportImages').onclick = async () => {
    const scope = $('imgScope').value;
    const fmt = $('imgFormat').value;
    const scale = parseFloat($('imgScale').value) || 2;
    const targets = scope === 'selected' ? state.pages.filter(p => state.selected.has(p.uid)) : state.pages;
    if (!targets.length) return showToast('No pages to export.');

    showToast(`Rendering ${targets.length} page(s)...`, 0);
    const mime = fmt === 'jpeg' ? 'image/jpeg' : 'image/png';
    const ext = fmt === 'jpeg' ? 'jpg' : 'png';

    try {
      const zip = targets.length > 1 ? new JSZip() : null;
      let singleBlob = null;
      const canvas = document.createElement('canvas');

      for (let i = 0; i < targets.length; i++) {
        await renderPageToCanvas(targets[i], canvas, scale);
        const blob = await new Promise(res => canvas.toBlob(res, mime, 0.92));
        clearCanvas(canvas);
        const name = `page_${String(i + 1).padStart(3, '0')}.${ext}`;
        if (zip) zip.file(name, blob);
        else singleBlob = { name, blob };
      }

      if (zip) {
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(zipBlob, `pdf_pages_${ext}.zip`);
      } else if (singleBlob) {
        downloadBlob(singleBlob.blob, singleBlob.name);
      }

      $('imagesModal').hidden = true;
      showToast(`Exported ${targets.length} ${ext.toUpperCase()} image(s).`);
    } catch (err) {
      console.error(err);
      showToast(`Image export failed: ${err.message}`, 4000);
    }
  };

  // --- Watermark & Page Numbers Modal ---
  el.btnWatermark.onclick = () => {
    $('wmEnabled').checked = state.watermark.enabled;
    $('wmText').value = state.watermark.text;
    $('wmSize').value = state.watermark.size;
    $('wmOpacity').value = state.watermark.opacity;
    $('wmRotation').value = state.watermark.rotation;
    $('wmColor').value = state.watermark.color;
    $('pnEnabled').checked = state.pageNumbers.enabled;
    $('pnFormat').value = state.pageNumbers.format;
    $('pnPosition').value = state.pageNumbers.position;
    $('pnStart').value = state.pageNumbers.start;
    $('pnSize').value = state.pageNumbers.size;
    $('watermarkModal').hidden = false;
  };
  $('btnSaveWatermark').onclick = () => {
    state.watermark = {
      enabled: $('wmEnabled').checked,
      text: $('wmText').value,
      size: Number($('wmSize').value) || 54,
      opacity: clamp(Number($('wmOpacity').value) || 0.22, 0.05, 1),
      rotation: Number($('wmRotation').value) || 0,
      color: $('wmColor').value
    };
    state.pageNumbers = {
      enabled: $('pnEnabled').checked,
      format: $('pnFormat').value,
      position: $('pnPosition').value,
      start: Number($('pnStart').value) || 1,
      size: Number($('pnSize').value) || 11
    };
    $('watermarkModal').hidden = true;
    renderAll();
    showToast('Watermark / page numbering settings saved for export.');
  };

  // --- Alternate Mix Modal ---
  el.btnAlternateMix.onclick = () => {
    const active = getActivePdfSources();
    const selA = $('mixFileA');
    const selB = $('mixFileB');
    selA.textContent = '';
    selB.textContent = '';
    active.forEach((src, i) => {
      selA.add(new Option(src.name, src.id, i === 0, i === 0));
      selB.add(new Option(src.name, src.id, i === 1, i === 1));
    });
    $('mixModal').hidden = false;
  };
  $('btnRunMix').onclick = () => {
    const idA = $('mixFileA').value;
    const idB = $('mixFileB').value;
    if (idA === idB) return showToast('Pick two different files to interleave.');
    const revB = $('mixReverseB').checked;

    pushHistory();
    const pagesA = state.pages.filter(p => p.sourceId === idA);
    let pagesB = state.pages.filter(p => p.sourceId === idB);
    const others = state.pages.filter(p => p.sourceId !== idA && p.sourceId !== idB);
    if (revB) pagesB = pagesB.reverse();

    const mixed = [];
    const maxLen = Math.max(pagesA.length, pagesB.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < pagesA.length) mixed.push(pagesA[i]);
      if (i < pagesB.length) mixed.push(pagesB[i]);
    }
    state.pages = [...mixed, ...others];
    $('mixModal').hidden = true;
    renderAll();
    showToast('Interleaved pages.');
  };

  // --- Metadata Modal ---
  el.btnMetadata.onclick = () => {
    $('metaFilename').value = state.metadata.filename;
    $('metaTitle').value = state.metadata.title;
    $('metaAuthor').value = state.metadata.author;
    $('metaSubject').value = state.metadata.subject;
    $('metaStripMode').checked = state.metadata.strip;
    $('metaStripAnnots').checked = state.metadata.stripAnnots;
    $('metadataModal').hidden = false;
  };
  ['metaFilename', 'metaTitle', 'metaAuthor', 'metaSubject'].forEach(id => {
    $(id).oninput = () => {
      state.metadata.filename = $('metaFilename').value;
      state.metadata.title = $('metaTitle').value;
      state.metadata.author = $('metaAuthor').value;
      state.metadata.subject = $('metaSubject').value;
      if (state.metadata.title || state.metadata.author || state.metadata.subject) {
        state.metadata.strip = false;
        $('metaStripMode').checked = false;
      }
    };
  });
  $('metaStripMode').onchange = (e) => { state.metadata.strip = e.target.checked; };
  $('metaStripAnnots').onchange = (e) => { state.metadata.stripAnnots = e.target.checked; };
  $('btnStripMetadata').onclick = () => {
    state.metadata.title = '';
    state.metadata.author = '';
    state.metadata.subject = '';
    state.metadata.strip = true;
    state.metadata.stripAnnots = true;
    $('metaTitle').value = '';
    $('metaAuthor').value = '';
    $('metaSubject').value = '';
    $('metaStripMode').checked = true;
    $('metaStripAnnots').checked = true;
    showToast('Full privacy strip enabled — Producer, timestamps, XMP & annotations will be removed on export.');
  };

  // --- Modal Closing ---
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.onclick = () => { $(btn.dataset.closeModal).hidden = true; };
  });
  document.querySelectorAll('.modal-backdrop').forEach(bg => {
    bg.addEventListener('click', (e) => { if (e.target === bg) bg.hidden = true; });
  });

  // --- Global Drag & Drop for Adding Files ---
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (state.dragSrcIdx !== null) return;
    if (e.dataTransfer?.types?.includes('Files')) {
      dragDepth++;
      el.dragOverlay.hidden = false;
    }
  });
  window.addEventListener('dragleave', () => {
    if (state.dragSrcIdx !== null) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dragOverlay.hidden = true;
  });
  window.addEventListener('dragover', (e) => {
    if (state.dragSrcIdx !== null) return;
    e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    if (state.dragSrcIdx !== null) return;
    e.preventDefault();
    dragDepth = 0;
    el.dragOverlay.hidden = true;
    if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
  });

  // Mobile Tools dropdown menu
  const btnToolsMenu = $('btnToolsMenu');
  const toolsMenu = $('toolsMenu');
  if (btnToolsMenu && toolsMenu) {
    const closeToolsMenu = () => {
      toolsMenu.classList.remove('open');
      btnToolsMenu.setAttribute('aria-expanded', 'false');
    };
    btnToolsMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = toolsMenu.classList.toggle('open');
      btnToolsMenu.setAttribute('aria-expanded', String(isOpen));
    });
    toolsMenu.addEventListener('click', (e) => {
      if (e.target.closest('button')) closeToolsMenu();
    });
    document.addEventListener('click', (e) => {
      if (!toolsMenu.contains(e.target) && e.target !== btnToolsMenu) closeToolsMenu();
    });
  }

  // --- Inputs & Shortcuts ---
  el.fileInput.onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };
  el.btnAddBlank.onclick = addBlankPage;
  el.btnEmptyBlank.onclick = addBlankPage;
  el.btnUndo.onclick = undo;
  el.btnRedo.onclick = redo;

  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selected.size > 0 && el.previewModal.hidden) {
        e.preventDefault();
        el.btnDelete.click();
      }
    } else if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop').forEach(m => { m.hidden = true; });
    }
  });

  // --- Utilities ---
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function clearCanvas(c) { c.width = 0; c.height = 0; }
  function sanitizeFilename(name) {
    return String(name || 'document')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\.{2,}/g, '.')
      .trim() || 'document';
  }
  function ensurePdfExt(name) { return /\.pdf$/i.test(name) ? name : `${name}.pdf`; }
  function formatBytes(b) {
    if (b < 1024) return `${b} B`;
    if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1048576).toFixed(2)} MB`;
  }
  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = src;
    });
  }
  function dataUrlToUint8Array(dataUrl) {
    const base64 = dataUrl.split(',')[1];
    const bin = atob(base64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function hexToRgb01(hex) {
    const h = hex.replace('#', '');
    return {
      r: parseInt(h.slice(0, 2), 16) / 255,
      g: parseInt(h.slice(2, 4), 16) / 255,
      b: parseInt(h.slice(4, 6), 16) / 255
    };
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
})();
