/**
 * OffDraft Main UI Controller
 *
 * Manages the dual-pane editor, localStorage draft persistence, sentence
 * splitting/reassembly, bounded word-level diff rendering, worker messaging,
 * ModelRegistry UI modal, and offline PWA Service Worker registration.
 */

const STORAGE_KEYS = Object.freeze({
  draft: 'offdraft:draft:v1',
  theme: 'offdraft:theme',
  mode: 'offdraft:mode',
  variation: 'offdraft:variation',
  diff: 'offdraft:diff',
  selectedModel: 'offdraft:selectedModel'
});

const VARIATION_LABELS = Object.freeze({
  1: '1 · Exact',
  2: '2 · Light',
  3: '3 · Balanced',
  4: '4 · Creative',
  5: '5 · Bold'
});

const SAMPLE_TEXTS = Object.freeze({
  grammar:
    "Me and my team was working very hard on the science project yesterday, but the results doesn't look completely right. We has tried several different methods, however none of them gave us an accurate answer yet.",
  essay:
    "Many students struggle with academic writing because they try to sound overly complicated instead of focusing on clear arguments. When you write shorter and more direct sentences, your reader can follow your evidence much easier. Good editing don't happen on the first draft, so reviewing every paragraph carefully is essential."
});

const ABBREVIATIONS = new Set([
  'mr.',
  'mrs.',
  'ms.',
  'dr.',
  'prof.',
  'sr.',
  'jr.',
  'st.',
  'vs.',
  'etc.',
  'e.g.',
  'i.e.',
  'fig.',
  'no.',
  'u.s.',
  'u.k.',
  'inc.',
  'ltd.'
]);

const elements = {
  statusBadge: document.getElementById('status-badge'),
  statusText: document.getElementById('status-text'),
  backendBadge: document.getElementById('backend-badge'),
  networkBadge: document.getElementById('network-badge'),
  openModelsBtn: document.getElementById('open-models-btn'),
  modelsCountPill: document.getElementById('models-count-pill'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  wipeDataBtn: document.getElementById('wipe-data-btn'),
  modePills: Array.from(document.querySelectorAll('.mode-pill')),
  modeModelHint: document.getElementById('mode-model-hint'),
  variationSlider: document.getElementById('variation-slider'),
  variationLabel: document.getElementById('variation-label'),
  rewriteBtn: document.getElementById('rewrite-btn'),
  rewriteBtnLabel: document.getElementById('rewrite-btn-label'),
  cancelBtn: document.getElementById('cancel-btn'),
  inputText: document.getElementById('input-text'),
  autosaveIndicator: document.getElementById('autosave-indicator'),
  clearInputBtn: document.getElementById('clear-input-btn'),
  sampleBtns: Array.from(document.querySelectorAll('.sample-btn')),
  inputStats: document.getElementById('input-stats'),
  activeModelChip: document.getElementById('active-model-chip'),
  diffToggleBtn: document.getElementById('diff-toggle-btn'),
  copyOutputBtn: document.getElementById('copy-output-btn'),
  acceptOutputBtn: document.getElementById('accept-output-btn'),
  exportTxtBtn: document.getElementById('export-txt-btn'),
  exportMdBtn: document.getElementById('export-md-btn'),
  inferenceProgress: document.getElementById('inference-progress'),
  inferenceProgressLabel: document.getElementById('inference-progress-label'),
  inferenceProgressPct: document.getElementById('inference-progress-pct'),
  inferenceProgressFill: document.getElementById('inference-progress-fill'),
  outputSurface: document.getElementById('output-surface'),
  outputStats: document.getElementById('output-stats'),
  diffLegend: document.getElementById('diff-legend'),
  diffSummary: document.getElementById('diff-summary'),
  modelsModal: document.getElementById('models-modal'),
  closeModelsBtn: document.getElementById('close-models-btn'),
  refreshModelsBtn: document.getElementById('refresh-models-btn'),
  modalWipeBtn: document.getElementById('modal-wipe-btn'),
  modelsList: document.getElementById('models-list'),
  modelsErrorBanner: document.getElementById('models-error-banner'),
  storageEstimateText: document.getElementById('storage-estimate-text'),
  storagePersistBadge: document.getElementById('storage-persist-badge'),
  storageMeterFill: document.getElementById('storage-meter-fill'),
  wipeModal: document.getElementById('wipe-modal'),
  closeWipeBtn: document.getElementById('close-wipe-btn'),
  cancelWipeBtn: document.getElementById('cancel-wipe-btn'),
  confirmWipeBtn: document.getElementById('confirm-wipe-btn'),
  toastRegion: document.getElementById('toast-region')
};

const state = {
  worker: null,
  workerReady: false,
  catalog: [],
  activeModelId: null,
  activeDevice: null,
  backendLabel: null,
  busyModelId: null,
  downloadProgress: {},
  selectedMode: readStorage(STORAGE_KEYS.mode, 'grammar'),
  variation: Number(readStorage(STORAGE_KEYS.variation, '2')) || 2,
  diffView: readStorage(STORAGE_KEYS.diff, 'true') !== 'false',
  preferredModelId: readStorage(STORAGE_KEYS.selectedModel, 'TeXlyre/grammar-t5-small-onnx'),
  isInferring: false,
  activeRunId: null,
  runSegments: [],
  runOutputSentences: [],
  runSourceText: '',
  outputText: '',
  pendingAutoRunAfterLoad: false
};

let draftSaveTimer = null;
let runCounter = 0;

function readStorage(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore private mode / quota storage errors cleanly.
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function showToast(message, tone = 'neutral') {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.dataset.tone = tone;
  toast.textContent = message;
  elements.toastRegion.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3400);
}

function updateNetworkStatus() {
  const online = navigator.onLine;
  elements.networkBadge.dataset.online = String(online);
  elements.networkBadge.textContent = online ? 'Online' : 'Offline Mode';
  if (state.activeModelId && !state.isInferring && !state.busyModelId) {
    updateTopStatus('ready', 'Running locally offline');
  }
}

function updateTopStatus(badgeState, text) {
  elements.statusBadge.dataset.state = badgeState;
  elements.statusText.textContent = text;
}

function updateBackendDisplay() {
  if (state.backendLabel && state.activeModelId) {
    elements.backendBadge.hidden = false;
    elements.backendBadge.textContent = state.backendLabel;
  } else {
    elements.backendBadge.hidden = true;
  }

  const activeModel = state.catalog.find((m) => m.id === state.activeModelId);
  if (activeModel) {
    elements.activeModelChip.hidden = false;
    elements.activeModelChip.textContent = activeModel.name;
  } else {
    elements.activeModelChip.hidden = true;
  }
}

function updateModeHint() {
  const targetId = state.activeModelId || state.preferredModelId;
  const spec = state.catalog.find((m) => m.id === targetId);
  if (
    spec &&
    Array.isArray(spec.supportsModes) &&
    !spec.supportsModes.includes(state.selectedMode)
  ) {
    elements.modeModelHint.hidden = false;
    elements.modeModelHint.textContent = `${spec.name} is specialized for Grammar & Fluency. For Paraphrase, Formal, or Simplify, switch to a CoEdIT model in Models.`;
  } else {
    elements.modeModelHint.hidden = true;
  }
}

// ============================================================================
// Sentence Splitting & Reassembly
// ============================================================================

function splitOverlongClause(sentence, maxChars = 360) {
  if (sentence.length <= maxChars) return [sentence];
  const parts = [];
  let remaining = sentence;
  while (remaining.length > maxChars) {
    let splitAt = -1;
    const windowStr = remaining.slice(0, maxChars);
    for (const sep of ['; ', ', ', ' ']) {
      const idx = windowStr.lastIndexOf(sep);
      if (idx > Math.floor(maxChars * 0.45)) {
        splitAt = idx + sep.length;
        break;
      }
    }
    if (splitAt === -1) splitAt = maxChars;
    parts.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

function segmentParagraphSentences(paragraph) {
  let rawSegments;
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    rawSegments = Array.from(segmenter.segment(paragraph), (s) => s.segment);
  } else {
    rawSegments = paragraph.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [paragraph];
  }

  // Merge false splits after abbreviations or numbered list markers.
  const merged = [];
  for (const seg of rawSegments) {
    if (merged.length > 0) {
      const prevTrimmed = merged[merged.length - 1].trimEnd();
      const lastWordMatch = prevTrimmed.match(/(\S+)$/);
      const lastWord = lastWordMatch ? lastWordMatch[1].toLowerCase() : '';
      const isInitial = /^[A-Z]\.$/.test(lastWordMatch ? lastWordMatch[1] : '');
      const isListNum = /^\d+\.$/.test(prevTrimmed);
      if (ABBREVIATIONS.has(lastWord) || isInitial || isListNum) {
        merged[merged.length - 1] += seg;
        continue;
      }
    }
    merged.push(seg);
  }

  const out = [];
  for (const item of merged) {
    const leadingMatch = item.match(/^(\s*)/);
    const trailingMatch = item.match(/(\s*)$/);
    const leading = leadingMatch ? leadingMatch[1] : '';
    const trailing = trailingMatch ? trailingMatch[1] : '';
    const core = item.slice(leading.length, item.length - trailing.length);
    if (!core) {
      if (item) out.push({ type: 'sep', value: item });
      continue;
    }
    if (leading) out.push({ type: 'sep', value: leading });
    const subChunks = splitOverlongClause(core);
    subChunks.forEach((chunk, idx) => {
      out.push({ type: 'sentence', value: chunk });
      if (idx < subChunks.length - 1) {
        out.push({ type: 'sep', value: ' ' });
      }
    });
    if (trailing) out.push({ type: 'sep', value: trailing });
  }
  return out;
}

function splitTextIntoSegments(text) {
  if (!text || !text.trim()) return [];
  const blocks = text.split(/(\n+)/);
  const segments = [];
  for (const block of blocks) {
    if (!block) continue;
    if (/^\n+$/.test(block)) {
      segments.push({ type: 'sep', value: block });
    } else {
      segments.push(...segmentParagraphSentences(block));
    }
  }
  return segments;
}

function countSentences(text) {
  if (!text.trim()) return 0;
  return splitTextIntoSegments(text).filter((s) => s.type === 'sentence').length;
}

function updateInputStats() {
  const text = elements.inputText.value;
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = text.length;
  const sentences = trimmed ? countSentences(text) : 0;
  elements.inputStats.textContent = `${words} word${words === 1 ? '' : 's'} • ${chars} char${chars === 1 ? '' : 's'} • ${sentences} sentence${sentences === 1 ? '' : 's'}`;
}

function updateOutputStats(text, diffCounts = null) {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = text.length;
  elements.outputStats.textContent = `${words} word${words === 1 ? '' : 's'} • ${chars} char${chars === 1 ? '' : 's'}`;

  if (diffCounts && state.diffView && trimmed) {
    elements.diffLegend.hidden = false;
    elements.diffSummary.textContent = `+${diffCounts.added} added · -${diffCounts.removed} removed`;
  } else {
    elements.diffLegend.hidden = true;
  }
}

// ============================================================================
// Bounded Word-Level Diff Engine (Zero-Dependency, XSS-Safe DOM Output)
// ============================================================================

function tokenizeForDiff(text) {
  return text.match(/(\s+|[^\s\w']+|[\w']+)/g) || [];
}

function computeTokenDiff(oldTokens, newTokens) {
  // Trim identical prefix/suffix tokens in O(n) first.
  let start = 0;
  while (
    start < oldTokens.length &&
    start < newTokens.length &&
    oldTokens[start] === newTokens[start]
  ) {
    start++;
  }

  let oldEnd = oldTokens.length - 1;
  let newEnd = newTokens.length - 1;
  while (oldEnd >= start && newEnd >= start && oldTokens[oldEnd] === newTokens[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const ops = [];
  for (let i = 0; i < start; i++) {
    ops.push({ type: 'eq', value: oldTokens[i] });
  }

  const a = oldTokens.slice(start, oldEnd + 1);
  const b = newTokens.slice(start, newEnd + 1);
  const m = a.length;
  const n = b.length;

  if (m === 0 && n > 0) {
    for (const tok of b) ops.push({ type: 'ins', value: tok });
  } else if (n === 0 && m > 0) {
    for (const tok of a) ops.push({ type: 'del', value: tok });
  } else if (m * n <= 220000) {
    // Standard LCS DP using compact typed array for minimal GC pressure.
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        ops.push({ type: 'eq', value: a[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        ops.push({ type: 'del', value: a[i] });
        i++;
      } else {
        ops.push({ type: 'ins', value: b[j] });
        j++;
      }
    }
    while (i < m) ops.push({ type: 'del', value: a[i++] });
    while (j < n) ops.push({ type: 'ins', value: b[j++] });
  } else {
    // Fallback for huge multi-thousand-word single-block edits so UI never freezes.
    for (const tok of a) ops.push({ type: 'del', value: tok });
    for (const tok of b) ops.push({ type: 'ins', value: tok });
  }

  for (let i = oldEnd + 1; i < oldTokens.length; i++) {
    ops.push({ type: 'eq', value: oldTokens[i] });
  }

  // Coalesce adjacent operations of the same type for clean rendering.
  const merged = [];
  for (const op of ops) {
    if (merged.length > 0 && merged[merged.length - 1].type === op.type) {
      merged[merged.length - 1].value += op.value;
    } else {
      merged.push({ ...op });
    }
  }
  return merged;
}

function renderOutputSurface() {
  const output = state.outputText;
  const hasOutput = Boolean(output.trim());

  elements.copyOutputBtn.disabled = !hasOutput;
  elements.acceptOutputBtn.disabled = !hasOutput;
  elements.exportTxtBtn.disabled = !hasOutput;
  elements.exportMdBtn.disabled = !hasOutput;

  if (!hasOutput) {
    elements.outputSurface.innerHTML = `
      <div class="empty-state">
        <p class="empty-title">Local AI output appears here</p>
        <ol class="empty-steps">
          <li>Click <strong>Models</strong> above and choose a local model to download once.</li>
          <li>Type or paste your essay on the left (auto-saved only on this device).</li>
          <li>Pick a mode and click <strong>Check &amp; Rewrite</strong> &mdash; even with Wi-Fi off.</li>
        </ol>
      </div>`;
    updateOutputStats('');
    return;
  }

  if (!state.diffView) {
    elements.outputSurface.textContent = output;
    updateOutputStats(output);
    return;
  }

  const source = state.runSourceText || elements.inputText.value;
  const ops = computeTokenDiff(tokenizeForDiff(source), tokenizeForDiff(output));
  const fragment = document.createDocumentFragment();
  let added = 0;
  let removed = 0;

  for (const op of ops) {
    if (op.type === 'eq') {
      fragment.appendChild(document.createTextNode(op.value));
    } else if (op.type === 'del') {
      const del = document.createElement('del');
      del.className = 'diff-del';
      del.textContent = op.value;
      fragment.appendChild(del);
      removed += op.value.trim() ? op.value.trim().split(/\s+/).length : 0;
    } else if (op.type === 'ins') {
      const ins = document.createElement('ins');
      ins.className = 'diff-ins';
      ins.textContent = op.value;
      fragment.appendChild(ins);
      added += op.value.trim() ? op.value.trim().split(/\s+/).length : 0;
    }
  }

  elements.outputSurface.replaceChildren(fragment);
  updateOutputStats(output, { added, removed });
}

function rebuildStreamingOutput() {
  let sentenceIdx = 0;
  let combined = '';
  for (const seg of state.runSegments) {
    if (seg.type === 'sep') {
      combined += seg.value;
    } else {
      const rewritten = state.runOutputSentences[sentenceIdx];
      combined += rewritten !== undefined ? rewritten : seg.value;
      sentenceIdx++;
    }
  }
  state.outputText = combined;
  renderOutputSurface();
}

// ============================================================================
// Storage Quota & Persistence Info
// ============================================================================

async function refreshStorageEstimate() {
  if (navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const pct = quota > 0 ? Math.min(100, (usage / quota) * 100) : 0;
      elements.storageEstimateText.textContent = `Browser storage used: ${formatBytes(usage)} of ${formatBytes(quota)} (${pct.toFixed(2)}%)`;
      elements.storageMeterFill.style.width = `${Math.max(pct, usage > 0 ? 1.5 : 0)}%`;
    } catch {
      elements.storageEstimateText.textContent = 'Storage quota unavailable in this context.';
    }
  } else {
    elements.storageEstimateText.textContent = 'Storage estimate API not supported in this browser.';
  }

  if (navigator.storage && typeof navigator.storage.persisted === 'function') {
    try {
      const isPersisted = await navigator.storage.persisted();
      elements.storagePersistBadge.textContent = isPersisted
        ? 'Persistent Storage: Granted'
        : 'Persistent Storage: Standard';
    } catch {
      elements.storagePersistBadge.textContent = 'Persistent Storage: Standard';
    }
  }
}

async function requestPersistentStorageOnFirstDownload() {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      await navigator.storage.persist();
      await refreshStorageEstimate();
    } catch {
      // Ignore storage persistence denial cleanly.
    }
  }
}

// ============================================================================
// Model Manager Modal Rendering
// ============================================================================

function renderModelsCatalog() {
  const cachedCount = state.catalog.filter((m) => m.cached).length;
  if (cachedCount > 0) {
    elements.modelsCountPill.hidden = false;
    elements.modelsCountPill.textContent = String(cachedCount);
  } else {
    elements.modelsCountPill.hidden = true;
  }

  if (state.catalog.length === 0) {
    elements.modelsList.innerHTML = '<p class="modal-subtitle">Initializing model catalog...</p>';
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const model of state.catalog) {
    const card = document.createElement('article');
    card.className = `model-card${model.active ? ' is-active' : ''}`;
    card.dataset.modelId = model.id;

    const top = document.createElement('div');
    top.className = 'model-card-top';

    const titleWrap = document.createElement('div');
    const titleRow = document.createElement('div');
    titleRow.className = 'model-card-title-row';

    const nameEl = document.createElement('h3');
    nameEl.className = 'model-card-name';
    nameEl.textContent = model.name;
    titleRow.appendChild(nameEl);

    const tierBadge = document.createElement('span');
    tierBadge.className = 'badge badge-muted';
    tierBadge.textContent = model.tier;
    titleRow.appendChild(tierBadge);

    const licenseBadge = document.createElement('span');
    licenseBadge.className = 'badge badge-muted';
    licenseBadge.textContent = model.license;
    titleRow.appendChild(licenseBadge);

    const idEl = document.createElement('div');
    idEl.className = 'model-card-id';
    idEl.textContent = `${model.id} • ${model.task} (${model.dtype})`;

    titleWrap.append(titleRow, idEl);
    top.appendChild(titleWrap);

    const statusPill = document.createElement('span');
    statusPill.className = 'badge';
    if (model.active) {
      statusPill.classList.add('badge-privacy');
      statusPill.textContent = `Loaded · ${state.backendLabel || 'Local'}`;
    } else if (model.cached) {
      statusPill.classList.add('badge-status');
      statusPill.dataset.state = 'cached';
      statusPill.textContent = 'Cached Offline';
    } else {
      statusPill.classList.add('badge-muted');
      statusPill.textContent = 'Not Downloaded';
    }
    top.appendChild(statusPill);

    const desc = document.createElement('p');
    desc.className = 'model-card-desc';
    desc.textContent = model.description;

    const metaRow = document.createElement('div');
    metaRow.className = 'model-card-meta';

    const badges = document.createElement('div');
    badges.className = 'model-badges';

    const sizeBadge = document.createElement('span');
    sizeBadge.className = 'badge badge-muted';
    const approxPrefix = model.sizeExact ? '' : '~';
    const fileLabel = model.fileCount ? ` · ${model.fileCount} files` : '';
    sizeBadge.textContent = `Size: ${approxPrefix}${formatBytes(model.totalBytes)}${fileLabel}`;
    badges.appendChild(sizeBadge);

    const modesBadge = document.createElement('span');
    modesBadge.className = 'badge badge-muted';
    modesBadge.textContent =
      model.supportsModes.length >= 5
        ? 'All 5 modes'
        : 'Grammar & Fluency';
    badges.appendChild(modesBadge);

    const actions = document.createElement('div');
    actions.className = 'model-actions';

    const isAnyBusy = Boolean(state.busyModelId) || state.isInferring;
    const isThisDownloading = state.busyModelId === model.id;

    if (!model.cached) {
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-primary btn-sm';
      dlBtn.textContent = isThisDownloading ? 'Downloading...' : 'Download';
      dlBtn.disabled = isAnyBusy || !navigator.onLine;
      if (!navigator.onLine) {
        dlBtn.title = 'Connect online once to download model weights.';
      }
      dlBtn.addEventListener('click', () => startModelPrepare(model.id, 'download'));
      actions.appendChild(dlBtn);
    } else {
      if (!model.active) {
        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 'btn btn-primary btn-sm';
        loadBtn.textContent = isThisDownloading ? 'Loading...' : 'Load';
        loadBtn.disabled = isAnyBusy;
        loadBtn.addEventListener('click', () => startModelPrepare(model.id, 'load'));
        actions.appendChild(loadBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger-ghost btn-sm';
      delBtn.textContent = 'Delete Cache';
      delBtn.disabled = isAnyBusy;
      delBtn.addEventListener('click', () => deleteModelCache(model.id));
      actions.appendChild(delBtn);
    }

    metaRow.append(badges, actions);
    card.append(top, desc, metaRow);

    const prog = state.downloadProgress[model.id];
    if (isThisDownloading && prog) {
      const progBox = document.createElement('div');
      progBox.className = 'model-progress-box';

      const progText = document.createElement('div');
      progText.className = 'model-progress-text';
      const leftSpan = document.createElement('span');
      leftSpan.textContent = prog.stage === 'loading'
        ? 'Initializing ONNX runtime from local cache...'
        : `Downloading (${formatBytes(prog.loaded)} / ${formatBytes(prog.total)})`;
      const rightSpan = document.createElement('span');
      rightSpan.textContent = `${prog.progress.toFixed(1)}%`;
      progText.append(leftSpan, rightSpan);

      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${Math.max(2, Math.min(100, prog.progress))}%`;
      track.appendChild(fill);

      progBox.append(progText, track);
      card.appendChild(progBox);
    }

    fragment.appendChild(card);
  }

  elements.modelsList.replaceChildren(fragment);
}

// ============================================================================
// Worker Orchestration
// ============================================================================

function initWorker() {
  if (state.worker) {
    state.worker.terminate();
  }

  const worker = new Worker('./worker.js', { type: 'module' });
  state.worker = worker;

  const initTimer = setTimeout(() => {
    if (!state.workerReady) {
      updateTopStatus(
        'error',
        navigator.onLine
          ? 'Still loading AI runtime...'
          : 'Offline before first setup — connect once to initialize'
      );
    }
  }, 12000);

  worker.onerror = (event) => {
    clearTimeout(initTimer);
    state.busyModelId = null;
    state.isInferring = false;
    updateTopStatus('error', 'AI worker failed to load');
    showToast(
      event?.message || 'Failed to load AI worker. Check network if visiting for the first time.',
      'error'
    );
    updateRunControls();
  };

  worker.onmessage = async (event) => {
    const msg = event.data || {};
    switch (msg.type) {
      case 'INIT_READY': {
        clearTimeout(initTimer);
        state.workerReady = true;
        applyCatalogUpdate(msg.catalog);
        const anyCached = state.catalog.some((m) => m.cached);
        updateTopStatus(
          anyCached ? 'cached' : 'idle',
          anyCached ? 'Model cached — open Models to Load' : 'Ready to download model'
        );
        updateModeHint();
        await refreshStorageEstimate();
        break;
      }

      case 'MODELS_INSPECTED': {
        applyCatalogUpdate(msg.catalog);
        await refreshStorageEstimate();
        break;
      }

      case 'MODEL_STAGE': {
        state.busyModelId = msg.modelId;
        state.downloadProgress[msg.modelId] = {
          stage: msg.stage,
          progress: msg.stage === 'loading' ? 100 : 0,
          loaded: 0,
          total: 0
        };
        updateTopStatus(
          'downloading',
          msg.stage === 'loading' ? 'Loading into memory...' : 'Downloading model...'
        );
        renderModelsCatalog();
        updateRunControls();
        break;
      }

      case 'MODEL_PROGRESS': {
        state.downloadProgress[msg.modelId] = {
          stage: 'downloading',
          progress: msg.progress || 0,
          loaded: msg.loaded || 0,
          total: msg.total || 0
        };
        updateTopStatus('downloading', `Downloading model (${(msg.progress || 0).toFixed(0)}%)`);
        renderModelsCatalog();
        break;
      }

      case 'MODEL_READY': {
        state.busyModelId = null;
        delete state.downloadProgress[msg.modelId];
        elements.modelsErrorBanner.hidden = true;
        applyCatalogUpdate(msg.catalog);
        writeStorage(STORAGE_KEYS.selectedModel, msg.modelId);
        state.preferredModelId = msg.modelId;
        updateTopStatus('ready', 'Running locally offline');
        updateBackendDisplay();
        updateModeHint();
        updateRunControls();
        await refreshStorageEstimate();
        showToast('Model ready locally.', 'success');

        if (state.pendingAutoRunAfterLoad) {
          state.pendingAutoRunAfterLoad = false;
          triggerRewrite();
        }
        break;
      }

      case 'BACKEND_SWITCHED': {
        state.activeDevice = msg.device;
        state.backendLabel = msg.backendLabel;
        updateBackendDisplay();
        renderModelsCatalog();
        showToast(`Switched execution backend to ${msg.backendLabel}.`);
        break;
      }

      case 'STATUS_NOTE': {
        showToast(msg.message);
        break;
      }

      case 'CACHE_DELETED': {
        state.busyModelId = null;
        delete state.downloadProgress[msg.modelId];
        applyCatalogUpdate(msg.catalog);
        const anyCached = state.catalog.some((m) => m.cached);
        if (!state.activeModelId) {
          updateTopStatus(
            anyCached ? 'cached' : 'idle',
            anyCached ? 'Model cached — open Models to Load' : 'Ready to download model'
          );
        }
        updateBackendDisplay();
        updateRunControls();
        await refreshStorageEstimate();
        showToast('Model cache deleted.');
        break;
      }

      case 'ALL_MODELS_WIPED': {
        state.busyModelId = null;
        state.downloadProgress = {};
        applyCatalogUpdate(msg.catalog);
        updateTopStatus('idle', 'Ready to download model');
        updateBackendDisplay();
        updateRunControls();
        await refreshStorageEstimate();
        showToast('All local drafts and cached models wiped.', 'success');
        break;
      }

      case 'SENTENCE_RESULT': {
        if (msg.runId !== state.activeRunId) return;
        state.runOutputSentences[msg.index] = msg.output;
        const doneCount = msg.index + 1;
        const pct = Math.round((doneCount / msg.total) * 100);
        elements.inferenceProgressLabel.textContent = `Processing sentence ${doneCount} of ${msg.total}...`;
        elements.inferenceProgressPct.textContent = `${pct}%`;
        elements.inferenceProgressFill.style.width = `${pct}%`;
        rebuildStreamingOutput();
        break;
      }

      case 'REWRITE_COMPLETE': {
        if (msg.runId !== state.activeRunId) return;
        finishRewriteState();
        updateTopStatus('ready', 'Running locally offline');
        break;
      }

      case 'REWRITE_CANCELLED': {
        if (msg.runId !== state.activeRunId) return;
        finishRewriteState();
        updateTopStatus('ready', 'Running locally offline');
        showToast('Rewrite cancelled.');
        break;
      }

      case 'WORKER_ERROR': {
        if (msg.action === 'RUN_REWRITE' && msg.runId !== state.activeRunId) return;
        state.busyModelId = null;
        state.pendingAutoRunAfterLoad = false;
        if (msg.modelId) delete state.downloadProgress[msg.modelId];
        finishRewriteState();

        const errText = msg.error || 'Operation failed.';
        if (msg.action === 'PREPARE_MODEL' || msg.action === 'DELETE_MODEL_CACHE') {
          elements.modelsErrorBanner.hidden = false;
          elements.modelsErrorBanner.textContent = errText;
          renderModelsCatalog();
        }
        updateTopStatus(
          state.activeModelId ? 'ready' : 'error',
          state.activeModelId ? 'Running locally offline' : 'Action failed — check Models'
        );
        showToast(errText, 'error');
        break;
      }

      default:
        break;
    }
  };

  worker.postMessage({ type: 'INIT', fetchRemoteSizes: false });
}

function applyCatalogUpdate(catalogData) {
  if (!catalogData) return;
  state.catalog = catalogData.models || [];
  state.activeModelId = catalogData.activeModelId || null;
  state.activeDevice = catalogData.activeDevice || null;
  state.backendLabel = catalogData.backendLabel || null;
  renderModelsCatalog();
  updateBackendDisplay();
}

async function startModelPrepare(modelId, mode) {
  if (!state.workerReady) {
    showToast('AI worker is still starting up...', 'error');
    return;
  }
  elements.modelsErrorBanner.hidden = true;
  if (mode === 'download') {
    await requestPersistentStorageOnFirstDownload();
  }
  state.worker.postMessage({ type: 'PREPARE_MODEL', modelId, mode });
}

function deleteModelCache(modelId) {
  if (!state.workerReady) return;
  elements.modelsErrorBanner.hidden = true;
  state.worker.postMessage({ type: 'DELETE_MODEL_CACHE', modelId });
}

function updateRunControls() {
  const running = state.isInferring;
  const modelBusy = Boolean(state.busyModelId);
  elements.rewriteBtn.disabled = running || modelBusy;
  elements.cancelBtn.hidden = !running;
  elements.cancelBtn.disabled = !running;

  if (running) {
    elements.rewriteBtnLabel.textContent = 'Rewriting...';
  } else if (state.activeModelId) {
    elements.rewriteBtnLabel.textContent = 'Check & Rewrite';
  } else {
    const cachedModel = state.catalog.find((m) => m.cached);
    elements.rewriteBtnLabel.textContent = cachedModel
      ? 'Load & Rewrite'
      : 'Check & Rewrite';
  }
}

function finishRewriteState() {
  state.isInferring = false;
  state.activeRunId = null;
  elements.inferenceProgress.hidden = true;
  updateRunControls();
}

function triggerRewrite() {
  if (state.isInferring || state.busyModelId) return;

  const text = elements.inputText.value;
  if (!text.trim()) {
    showToast('Enter some text on the left first.');
    elements.inputText.focus();
    return;
  }

  if (!state.activeModelId) {
    const cachedPreferred =
      state.catalog.find((m) => m.id === state.preferredModelId && m.cached) ||
      state.catalog.find((m) => m.cached);

    if (cachedPreferred) {
      state.pendingAutoRunAfterLoad = true;
      startModelPrepare(cachedPreferred.id, 'load');
      return;
    }

    openModelsModal();
    showToast('Download a local model first (one-time setup).');
    return;
  }

  const segments = splitTextIntoSegments(text);
  const sentences = segments.filter((s) => s.type === 'sentence').map((s) => s.value);

  if (sentences.length === 0) {
    showToast('No editable sentences found.');
    return;
  }

  const runId = ++runCounter;
  state.isInferring = true;
  state.activeRunId = runId;
  state.runSegments = segments;
  state.runSourceText = text;
  state.runOutputSentences = new Array(sentences.length);

  updateRunControls();
  updateTopStatus('working', 'Running locally offline...');
  elements.inferenceProgress.hidden = false;
  elements.inferenceProgressLabel.textContent = `Processing sentence 0 of ${sentences.length}...`;
  elements.inferenceProgressPct.textContent = '0%';
  elements.inferenceProgressFill.style.width = '4%';

  state.worker.postMessage({
    type: 'RUN_REWRITE',
    runId,
    modelId: state.activeModelId,
    mode: state.selectedMode,
    variation: state.variation,
    sentences
  });
}

function cancelRewrite() {
  if (!state.isInferring || !state.activeRunId) return;
  state.worker.postMessage({ type: 'CANCEL_REWRITE', runId: state.activeRunId });
}

// ============================================================================
// UI Event Wiring
// ============================================================================

function openModelsModal() {
  elements.modelsErrorBanner.hidden = true;
  renderModelsCatalog();
  if (!elements.modelsModal.open) {
    elements.modelsModal.showModal();
  }
  refreshStorageEstimate();
  if (state.workerReady) {
    state.worker.postMessage({
      type: 'INSPECT_MODELS',
      fetchRemoteSizes: navigator.onLine
    });
  }
}

function closeModelsModal() {
  if (elements.modelsModal.open) {
    elements.modelsModal.close();
  }
}

function openWipeModal() {
  if (!elements.wipeModal.open) {
    elements.wipeModal.showModal();
  }
}

function closeWipeModal() {
  if (elements.wipeModal.open) {
    elements.wipeModal.close();
  }
}

function performWipeAllLocalData() {
  closeWipeModal();
  closeModelsModal();

  if (state.isInferring && state.activeRunId) {
    cancelRewrite();
  }

  try {
    Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
  } catch {
    // Ignore storage access errors cleanly.
  }

  elements.inputText.value = '';
  state.outputText = '';
  state.runSourceText = '';
  state.runSegments = [];
  state.runOutputSentences = [];
  updateInputStats();
  renderOutputSurface();
  elements.autosaveIndicator.textContent = 'Local data cleared';

  if (state.workerReady) {
    state.worker.postMessage({ type: 'WIPE_ALL_MODELS' });
  }
}

function exportOutput(ext) {
  const text = state.outputText.trim();
  if (!text) return;

  const content =
    ext === 'md'
      ? `# OffDraft Output\n\n${text}\n`
      : `${text}\n`;

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `offdraft-output.${ext}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported offdraft-output.${ext}`, 'success');
}

function bindEvents() {
  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);

  elements.themeToggleBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    writeStorage(STORAGE_KEYS.theme, next);
  });

  elements.modePills.forEach((btn) => {
    const active = btn.dataset.mode === state.selectedMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));

    btn.addEventListener('click', () => {
      state.selectedMode = btn.dataset.mode;
      writeStorage(STORAGE_KEYS.mode, state.selectedMode);
      elements.modePills.forEach((p) => {
        const isSelected = p === btn;
        p.classList.toggle('is-active', isSelected);
        p.setAttribute('aria-checked', String(isSelected));
      });
      updateModeHint();
    });
  });

  elements.variationSlider.value = String(state.variation);
  elements.variationLabel.textContent = VARIATION_LABELS[state.variation] || '2 · Light';
  elements.variationSlider.addEventListener('input', () => {
    state.variation = Number(elements.variationSlider.value) || 2;
    elements.variationLabel.textContent = VARIATION_LABELS[state.variation] || `${state.variation}`;
    writeStorage(STORAGE_KEYS.variation, state.variation);
  });

  // Restore saved local draft
  const savedDraft = readStorage(STORAGE_KEYS.draft, '');
  if (savedDraft) {
    elements.inputText.value = savedDraft;
  }
  updateInputStats();

  elements.inputText.addEventListener('input', () => {
    updateInputStats();
    elements.autosaveIndicator.textContent = 'Saving...';
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(() => {
      writeStorage(STORAGE_KEYS.draft, elements.inputText.value);
      elements.autosaveIndicator.textContent = 'Saved locally';
    }, 200);
  });

  elements.inputText.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      triggerRewrite();
    }
  });

  elements.sampleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const sample = SAMPLE_TEXTS[btn.dataset.sample];
      if (!sample) return;
      elements.inputText.value = sample;
      writeStorage(STORAGE_KEYS.draft, sample);
      updateInputStats();
      elements.autosaveIndicator.textContent = 'Saved locally';
    });
  });

  elements.clearInputBtn.addEventListener('click', () => {
    elements.inputText.value = '';
    writeStorage(STORAGE_KEYS.draft, '');
    updateInputStats();
    elements.autosaveIndicator.textContent = 'Saved locally';
    elements.inputText.focus();
  });

  elements.diffToggleBtn.classList.toggle('is-active', state.diffView);
  elements.diffToggleBtn.setAttribute('aria-pressed', String(state.diffView));
  elements.diffToggleBtn.addEventListener('click', () => {
    state.diffView = !state.diffView;
    writeStorage(STORAGE_KEYS.diff, state.diffView);
    elements.diffToggleBtn.classList.toggle('is-active', state.diffView);
    elements.diffToggleBtn.setAttribute('aria-pressed', String(state.diffView));
    renderOutputSurface();
  });

  elements.copyOutputBtn.addEventListener('click', async () => {
    if (!state.outputText.trim()) return;
    try {
      await navigator.clipboard.writeText(state.outputText);
      showToast('Copied output to clipboard.', 'success');
    } catch {
      showToast('Clipboard permission blocked.', 'error');
    }
  });

  elements.acceptOutputBtn.addEventListener('click', () => {
    if (!state.outputText.trim()) return;
    elements.inputText.value = state.outputText;
    writeStorage(STORAGE_KEYS.draft, state.outputText);
    state.runSourceText = state.outputText;
    updateInputStats();
    renderOutputSurface();
    showToast('Accepted rewrite into your draft.', 'success');
  });

  elements.exportTxtBtn.addEventListener('click', () => exportOutput('txt'));
  elements.exportMdBtn.addEventListener('click', () => exportOutput('md'));

  elements.rewriteBtn.addEventListener('click', triggerRewrite);
  elements.cancelBtn.addEventListener('click', cancelRewrite);

  elements.openModelsBtn.addEventListener('click', openModelsModal);
  elements.closeModelsBtn.addEventListener('click', closeModelsModal);
  elements.refreshModelsBtn.addEventListener('click', () => {
    if (state.workerReady) {
      state.worker.postMessage({
        type: 'INSPECT_MODELS',
        fetchRemoteSizes: navigator.onLine
      });
    }
  });
  elements.modelsModal.addEventListener('click', (event) => {
    if (event.target === elements.modelsModal) closeModelsModal();
  });

  elements.wipeDataBtn.addEventListener('click', openWipeModal);
  elements.modalWipeBtn.addEventListener('click', openWipeModal);
  elements.closeWipeBtn.addEventListener('click', closeWipeModal);
  elements.cancelWipeBtn.addEventListener('click', closeWipeModal);
  elements.confirmWipeBtn.addEventListener('click', performWipeAllLocalData);
  elements.wipeModal.addEventListener('click', (event) => {
    if (event.target === elements.wipeModal) closeWipeModal();
  });
}

// ============================================================================
// Unified PWA + COI Service Worker Registration
// ============================================================================

async function registerAppServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

  const coepCredentialless = !(window.chrome || window.netscape);
  const sendCoepPref = () => {
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'coepCredentialless',
        value: coepCredentialless
      });
    }
  };

  navigator.serviceWorker.addEventListener('controllerchange', sendCoepPref);

  const doRegister = async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      const target = reg.active || navigator.serviceWorker.controller;
      if (target) {
        target.postMessage({ type: 'coepCredentialless', value: coepCredentialless });
      }
    } catch {
      // Non-fatal in private browsing or restricted embeds.
    }
  };

  if (window.crossOriginIsolated) {
    await doRegister();
  } else {
    // Allow coi-serviceworker.js in <head> to finish initial reload before upgrading to sw.js.
    setTimeout(doRegister, 1800);
  }
}

// Bootstrap
bindEvents();
updateNetworkStatus();
updateRunControls();
renderOutputSurface();
initWorker();
registerAppServiceWorker();
