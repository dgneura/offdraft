/**
 * OffDraft Inference & Model Management Web Worker
 *
 * Keeps all Transformers.js v4 model downloads, ONNX Runtime WebGPU/WASM
 * initialization, ModelRegistry cache inspection, and sentence inference
 * off the main UI thread so the editor stays fluid and responsive.
 */

import {
  pipeline,
  env,
  ModelRegistry
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/+esm';

// Force remote Hub + local CacheStorage (no relative `/models/` probing).
env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = true;

const USER_AGENT = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
const IS_MOBILE_DEVICE =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(USER_AGENT) ||
  (typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 1 &&
    /Macintosh/i.test(USER_AGENT));
const LOW_DEVICE_MEMORY =
  typeof navigator !== 'undefined' &&
  typeof navigator.deviceMemory === 'number' &&
  navigator.deviceMemory <= 4;
const USE_LOW_MEM_MODE = IS_MOBILE_DEVICE || LOW_DEVICE_MEMORY;

if (env.backends?.onnx?.wasm) {
  const hwThreads =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.numThreads =
    !IS_MOBILE_DEVICE && self.crossOriginIsolated
      ? Math.min(4, Math.max(1, hwThreads))
      : 1;

  // On mobile devices, prefer the lighter non-asyncify WASM runtime to save RAM.
  if (IS_MOBILE_DEVICE) {
    const ortVersion = env.backends.onnx.versions?.web || '1.31.1';
    const base = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/`;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: `${base}ort-wasm-simd-threaded.mjs`,
      wasm: `${base}ort-wasm-simd-threaded.wasm`
    };
  }
}

const DEFAULT_TASK = 'text2text-generation';

const MODEL_CATALOG = [
  {
    id: 'TeXlyre/grammar-t5-small-onnx',
    name: 'Grammar T5-Small (CoEdIT)',
    tier: 'Fast / Default',
    task: DEFAULT_TASK,
    dtype: 'q8',
    license: 'MIT',
    mobileSafe: true,
    approxSizeBytes: 95 * 1024 * 1024,
    supportsModes: ['grammar', 'paraphrase', 'formal', 'simplify', 'fluency'],
    description:
      'Fast CoEdIT-trained T5-Small (~93 MB quantized ONNX). Handles grammar checking, paraphrasing, tone shifts, and simplification.',
    prompts: {
      grammar: 'Fix grammatical errors in this sentence:',
      paraphrase: 'Paraphrase to make it coherent:',
      formal: 'Make this more formal:',
      simplify: 'Simplify this sentence:',
      fluency: 'Make this sentence fluent:'
    }
  },
  {
    id: 'vikasghodke/quietchip-grammar-coedit-small-onnx',
    name: 'QuietChip CoEdIT-Small',
    tier: 'Compact CoEdIT',
    task: DEFAULT_TASK,
    dtype: 'q8',
    license: 'Apache-2.0',
    mobileSafe: true,
    approxSizeBytes: 93 * 1024 * 1024,
    supportsModes: ['grammar', 'paraphrase', 'formal', 'simplify', 'fluency'],
    description:
      'Merged-decoder INT8 CoEdIT-Small (~93 MB). Optimized for fast multi-mode browser rewriting.',
    prompts: {
      grammar: 'Fix grammatical errors in this sentence:',
      paraphrase: 'Paraphrase this:',
      formal: 'Write this more formally:',
      simplify: 'Make this easier to understand:',
      fluency: 'Make this sentence more fluent:'
    }
  },
  {
    id: 'Xenova/t5-base-grammar-correction',
    name: 'T5-Base Grammar Correction',
    tier: 'Better Quality',
    task: DEFAULT_TASK,
    dtype: 'q8',
    license: 'CC-BY-NC-SA-4.0',
    mobileSafe: false,
    approxSizeBytes: 242 * 1024 * 1024,
    supportsModes: ['grammar', 'fluency'],
    description:
      'Larger T5-Base model (~242 MB, Non-Commercial license, desktop recommended). Stronger grammar and fluency accuracy on complex academic sentences.',
    prompts: {
      grammar: 'grammar:',
      paraphrase: 'grammar:',
      formal: 'grammar:',
      simplify: 'grammar:',
      fluency: 'grammar:'
    }
  }
];

let activePipeline = null;
let activeModelId = null;
let activeDevice = null;
let isBusy = false;
let currentRunId = null;
const cancelledRuns = new Set();

function getModelSpec(modelId) {
  return MODEL_CATALOG.find((m) => m.id === modelId) || null;
}

function getRuntimeCapabilities() {
  const hasWebGPU = !IS_MOBILE_DEVICE && typeof navigator !== 'undefined' && 'gpu' in navigator;
  const isolated = Boolean(self.crossOriginIsolated);
  return {
    hasWebGPU,
    isMobile: IS_MOBILE_DEVICE,
    lowMemMode: USE_LOW_MEM_MODE,
    crossOriginIsolated: isolated,
    wasmThreads: env.backends?.onnx?.wasm?.numThreads || 1
  };
}

async function detectPreferredDevice() {
  // On mobile phones, skip speculative WebGPU for quantized T5 to avoid GPU/CPU OOM crashes.
  if (IS_MOBILE_DEVICE) return 'wasm';
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    } catch {
      // WebGPU adapter creation failed; fall through to WASM.
    }
  }
  return 'wasm';
}

function formatBackendLabel(device) {
  if (device === 'webgpu') return 'WebGPU';
  if (IS_MOBILE_DEVICE) return 'WASM (Mobile Safe)';
  return self.crossOriginIsolated && (env.backends?.onnx?.wasm?.numThreads || 1) > 1
    ? 'WASM (Multi-Thread)'
    : 'WASM (Single-Thread)';
}

function getSessionOptions() {
  if (!USE_LOW_MEM_MODE) return {};
  return {
    enableCpuMemArena: false,
    enableMemPattern: false,
    executionMode: 'sequential'
  };
}

async function checkModelCached(spec) {
  try {
    return await ModelRegistry.is_pipeline_cached(spec.task, spec.id, {
      dtype: spec.dtype
    });
  } catch {
    return false;
  }
}

async function inspectModelMetadata(spec, fetchRemoteSizes) {
  const cached = await checkModelCached(spec);
  let totalBytes = spec.approxSizeBytes;
  let sizeExact = false;
  let fileCount = null;

  if (fetchRemoteSizes || cached) {
    const opts = { dtype: spec.dtype };
    try {
      const files = await ModelRegistry.get_pipeline_files(spec.task, spec.id, opts);
      fileCount = files.length;
      const metaList = await Promise.all(
        files.map((file) =>
          ModelRegistry.get_file_metadata(spec.id, file, opts).catch(() => ({
            exists: false,
            size: 0
          }))
        )
      );
      const summed = metaList.reduce((acc, m) => acc + (m?.exists && m?.size ? m.size : 0), 0);
      if (summed > 0) {
        totalBytes = summed;
        sizeExact = true;
      }
    } catch {
      // Keep approximate size when offline and metadata is unavailable.
    }
  }

  return {
    ...spec,
    cached,
    active: activeModelId === spec.id && activePipeline !== null,
    activeDevice: activeModelId === spec.id ? activeDevice : null,
    totalBytes,
    sizeExact,
    fileCount
  };
}

async function inspectCatalog(fetchRemoteSizes = false) {
  const models = await Promise.all(
    MODEL_CATALOG.map((spec) => inspectModelMetadata(spec, fetchRemoteSizes))
  );
  return {
    models,
    activeModelId,
    activeDevice,
    backendLabel: activeDevice ? formatBackendLabel(activeDevice) : null,
    capabilities: getRuntimeCapabilities()
  };
}

async function disposeActivePipeline() {
  if (activePipeline) {
    try {
      if (typeof activePipeline.dispose === 'function') {
        await activePipeline.dispose();
      }
    } catch {
      // Ignore disposal errors when switching/unloading.
    }
    activePipeline = null;
    activeModelId = null;
    activeDevice = null;
  }
}

async function loadPipelineWithFallback(spec, { onProgress }) {
  const preferredDevice = await detectPreferredDevice();
  const attempts = preferredDevice === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];
  let lastError = null;

  for (const device of attempts) {
    try {
      const pipe = await pipeline(spec.task, spec.id, {
        dtype: spec.dtype,
        device,
        session_options: getSessionOptions(),
        progress_callback: onProgress
      });
      return { pipe, device };
    } catch (error) {
      lastError = error;
      // If WebGPU fails with quantized ops or adapter loss, fall back cleanly to WASM.
      if (device === 'webgpu') {
        self.postMessage({
          type: 'STATUS_NOTE',
          message: 'WebGPU session unsupported for this quantized graph; falling back to WASM.'
        });
      }
    }
  }

  throw lastError || new Error(`Failed to initialize ${spec.id}`);
}

async function handlePrepareModel({ modelId, mode }) {
  if (isBusy) {
    throw new Error('Another model operation or rewrite is currently in progress.');
  }

  const spec = getModelSpec(modelId);
  if (!spec) {
    throw new Error(`Unknown model: ${modelId}`);
  }

  isBusy = true;
  try {
    const cached = await checkModelCached(spec);
    if (mode === 'load' && !cached) {
      throw new Error('Model is not cached yet. Click Download first.');
    }

    if (activeModelId === spec.id && activePipeline) {
      const catalog = await inspectCatalog(false);
      self.postMessage({ type: 'MODEL_READY', modelId: spec.id, device: activeDevice, catalog });
      return;
    }

    await disposeActivePipeline();

    self.postMessage({
      type: 'MODEL_STAGE',
      modelId: spec.id,
      stage: cached ? 'loading' : 'downloading',
      cached
    });

    const perFileBytes = Object.create(null);
    let lastPostedPct = -1;

    const onProgress = (info) => {
      if (!info) return;

      if (info.status === 'progress_total') {
        const pct = Math.max(0, Math.min(100, Number(info.progress) || 0));
        if (pct - lastPostedPct >= 0.4 || pct >= 100) {
          lastPostedPct = pct;
          self.postMessage({
            type: 'MODEL_PROGRESS',
            modelId: spec.id,
            status: 'progress_total',
            progress: pct,
            loaded: info.loaded || 0,
            total: info.total || spec.approxSizeBytes,
            file: info.name || ''
          });
        }
        return;
      }

      if (info.status === 'progress' && info.file) {
        perFileBytes[info.file] = {
          loaded: info.loaded || 0,
          total: info.total || 0
        };
        const loaded = Object.values(perFileBytes).reduce((s, f) => s + f.loaded, 0);
        const total = Object.values(perFileBytes).reduce((s, f) => s + f.total, 0);
        if (total > 0 && lastPostedPct < 0) {
          self.postMessage({
            type: 'MODEL_PROGRESS',
            modelId: spec.id,
            status: 'progress',
            progress: (loaded / total) * 100,
            loaded,
            total,
            file: info.file
          });
        }
      } else if (info.status === 'initiate' || info.status === 'done') {
        self.postMessage({
          type: 'MODEL_FILE_EVENT',
          modelId: spec.id,
          status: info.status,
          file: info.file || ''
        });
      }
    };

    const { pipe, device } = await loadPipelineWithFallback(spec, {
      onProgress
    });

    activePipeline = pipe;
    activeModelId = spec.id;
    activeDevice = device;

    const catalog = await inspectCatalog(false);
    self.postMessage({
      type: 'MODEL_READY',
      modelId: spec.id,
      device,
      backendLabel: formatBackendLabel(device),
      catalog
    });
  } finally {
    isBusy = false;
  }
}

async function clearStrayCacheEntries(modelId) {
  if (typeof caches === 'undefined') return;
  try {
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      if (!name.includes('transformers')) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      await Promise.all(
        keys
          .filter((req) => req.url.includes(modelId))
          .map((req) => cache.delete(req))
      );
    }
  } catch {
    // Ignore cache sweep failures on restricted contexts.
  }
}

async function handleDeleteModelCache({ modelId }) {
  if (isBusy) {
    throw new Error('Cannot delete cache while a task is running.');
  }
  const spec = getModelSpec(modelId);
  if (!spec) throw new Error(`Unknown model: ${modelId}`);

  isBusy = true;
  try {
    if (activeModelId === spec.id) {
      await disposeActivePipeline();
    }

    try {
      await ModelRegistry.clear_pipeline_cache(spec.task, spec.id, {
        dtype: spec.dtype
      });
    } catch {
      // Fallback sweep below handles remaining entries when offline.
    }

    await clearStrayCacheEntries(spec.id);
    const catalog = await inspectCatalog(false);
    self.postMessage({ type: 'CACHE_DELETED', modelId: spec.id, catalog });
  } finally {
    isBusy = false;
  }
}

async function handleWipeAllModels() {
  if (currentRunId !== null) {
    cancelledRuns.add(currentRunId);
  }
  if (isBusy) {
    const deadline = Date.now() + 800;
    while (isBusy && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  await disposeActivePipeline();

  for (const spec of MODEL_CATALOG) {
    try {
      await ModelRegistry.clear_pipeline_cache(spec.task, spec.id, {
        dtype: spec.dtype
      });
    } catch {
      // Continue sweeping remaining models.
    }
    await clearStrayCacheEntries(spec.id);
  }

  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.includes('transformers'))
          .map((name) => caches.delete(name))
      );
    } catch {
      // Ignore restricted CacheStorage errors.
    }
  }

  const catalog = await inspectCatalog(false);
  self.postMessage({ type: 'ALL_MODELS_WIPED', catalog });
}

function buildGenerationParams(variation, sentenceText) {
  const level = Math.max(1, Math.min(5, Number(variation) || 1));
  const wordCount = sentenceText.trim().split(/\s+/).filter(Boolean).length;
  const capTokens = USE_LOW_MEM_MODE ? 128 : 256;
  const maxNewTokens = Math.min(capTokens, Math.max(40, Math.ceil(wordCount * 2.2) + 20));

  const presets = {
    1: {
      do_sample: false,
      num_beams: USE_LOW_MEM_MODE ? 1 : 2,
      repetition_penalty: 1.05
    },
    2: { do_sample: true, temperature: 0.45, top_k: 25, repetition_penalty: 1.08 },
    3: { do_sample: true, temperature: 0.65, top_k: 35, repetition_penalty: 1.12 },
    4: { do_sample: true, temperature: 0.85, top_k: 45, repetition_penalty: 1.18 },
    5: { do_sample: true, temperature: 1.05, top_k: 60, repetition_penalty: 1.25 }
  };

  return {
    max_new_tokens: maxNewTokens,
    early_stopping: true,
    ...presets[level]
  };
}

function formatPrompt(spec, mode, sentence) {
  const prefix = spec.prompts[mode] || spec.prompts.grammar;
  return `${prefix} ${sentence}`;
}

function cleanGeneratedOutput(rawOutput, originalSentence) {
  let out = String(rawOutput || '').trim();
  if (!out) return originalSentence;

  // Strip accidental single/double outer quote wrappers added by seq2seq models
  // when the original input sentence was not wrapped in quotes.
  const origHadSingle = originalSentence.startsWith("'") && originalSentence.endsWith("'");
  const origHadDouble = originalSentence.startsWith('"') && originalSentence.endsWith('"');
  if (!origHadSingle && out.length >= 2 && out.startsWith("'") && out.endsWith("'")) {
    out = out.slice(1, -1).trim();
  } else if (!origHadDouble && out.length >= 2 && out.startsWith('"') && out.endsWith('"')) {
    out = out.slice(1, -1).trim();
  }

  return out || originalSentence;
}

async function runWithWebGpuSafeFallback(spec, prompt, genOptions) {
  try {
    return await activePipeline(prompt, genOptions);
  } catch (err) {
    if (activeDevice === 'webgpu') {
      await disposeActivePipeline();
      activePipeline = await pipeline(spec.task, spec.id, {
        dtype: spec.dtype,
        device: 'wasm',
        session_options: getSessionOptions()
      });
      activeModelId = spec.id;
      activeDevice = 'wasm';
      self.postMessage({
        type: 'BACKEND_SWITCHED',
        modelId: spec.id,
        device: 'wasm',
        backendLabel: formatBackendLabel('wasm')
      });
      return await activePipeline(prompt, genOptions);
    }
    throw err;
  }
}

async function handleRunRewrite({ runId, modelId, mode, variation, sentences }) {
  if (isBusy) {
    throw new Error('Model is currently busy. Cancel the active run first.');
  }
  const spec = getModelSpec(modelId || activeModelId);
  if (!spec || !activePipeline || activeModelId !== spec.id) {
    throw new Error('Please download and load a model first from the Models panel.');
  }

  isBusy = true;
  currentRunId = runId;
  try {
    const total = sentences.length;
    for (let i = 0; i < total; i++) {
      // Yield to worker event loop (longer on mobile so GC & UI events breathe).
      await new Promise((resolve) => setTimeout(resolve, USE_LOW_MEM_MODE ? 20 : 0));

      if (cancelledRuns.has(runId)) {
        cancelledRuns.delete(runId);
        self.postMessage({ type: 'REWRITE_CANCELLED', runId });
        return;
      }

      const sentence = sentences[i];
      const prompt = formatPrompt(spec, mode, sentence);
      const genOptions = buildGenerationParams(variation, sentence);

      const result = await runWithWebGpuSafeFallback(spec, prompt, genOptions);
      const generated = Array.isArray(result) ? result[0]?.generated_text : result?.generated_text;
      const cleaned = cleanGeneratedOutput(generated, sentence);

      if (cancelledRuns.has(runId)) {
        cancelledRuns.delete(runId);
        self.postMessage({ type: 'REWRITE_CANCELLED', runId });
        return;
      }

      self.postMessage({
        type: 'SENTENCE_RESULT',
        runId,
        index: i,
        total,
        output: cleaned
      });
    }

    self.postMessage({ type: 'REWRITE_COMPLETE', runId });
  } finally {
    if (currentRunId === runId) {
      currentRunId = null;
    }
    isBusy = false;
  }
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  const { type, requestId } = msg;

  try {
    switch (type) {
      case 'INIT': {
        const catalog = await inspectCatalog(Boolean(msg.fetchRemoteSizes));
        self.postMessage({ type: 'INIT_READY', requestId, catalog });
        break;
      }
      case 'INSPECT_MODELS': {
        const catalog = await inspectCatalog(Boolean(msg.fetchRemoteSizes));
        self.postMessage({ type: 'MODELS_INSPECTED', requestId, catalog });
        break;
      }
      case 'PREPARE_MODEL': {
        await handlePrepareModel(msg);
        break;
      }
      case 'DELETE_MODEL_CACHE': {
        await handleDeleteModelCache(msg);
        break;
      }
      case 'WIPE_ALL_MODELS': {
        await handleWipeAllModels();
        break;
      }
      case 'RUN_REWRITE': {
        await handleRunRewrite(msg);
        break;
      }
      case 'CANCEL_REWRITE': {
        if (msg.runId) {
          cancelledRuns.add(msg.runId);
        }
        break;
      }
      default:
        break;
    }
  } catch (error) {
    self.postMessage({
      type: 'WORKER_ERROR',
      requestId,
      runId: msg.runId || null,
      modelId: msg.modelId || null,
      action: type,
      error: error?.message || String(error)
    });
  }
};
