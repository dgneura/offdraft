/**
 * OffDraft Unified PWA Service Worker
 *
 * 1. Caches the local app shell (HTML, CSS, JS, icons, manifest, legal docs)
 *    plus the pinned Transformers.js v4 CDN bundle for full offline reloads.
 * 2. Preserves Cross-Origin Isolation (COOP/COEP headers) on both network and
 *    cached responses so multi-threaded WASM stays available offline on GitHub Pages.
 * 3. Leaves Hugging Face model weight fetches untouched so Transformers.js's
 *    ModelRegistry and `transformers-cache` handle large files and progress natively.
 */

const CACHE_VERSION = 'v3';
const APP_CACHE = `offdraft-shell-${CACHE_VERSION}`;
const CDN_CACHE = `offdraft-cdn-${CACHE_VERSION}`;
const TRANSFORMERS_CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/+esm',
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/webgpu/+esm'
];

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './worker.js',
  './coi-serviceworker.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/maskable-icon.svg',
  './PRIVACY.md',
  './NOTICE.md',
  './LICENSE'
];

const IS_MOBILE_SW =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    self.navigator?.userAgent || ''
  );

let coepCredentialless = false;
let isolationEnabled = !IS_MOBILE_SW;

function withIsolationHeaders(response, applyIsolation = isolationEnabled) {
  if (!response || response.status === 0 || !applyIsolation) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set(
    'Cross-Origin-Embedder-Policy',
    coepCredentialless ? 'credentialless' : 'require-corp'
  );
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  const body = [204, 205, 304].includes(response.status) ? null : response.body;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function isPinnedCdnAsset(url) {
  return (
    url.origin === 'https://cdn.jsdelivr.net' &&
    (url.pathname.startsWith('/npm/@huggingface/transformers@') ||
      url.pathname.startsWith('/npm/onnxruntime-web@'))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(APP_CACHE);
      await shellCache.addAll(APP_SHELL_ASSETS);

      try {
        const cdnCache = await caches.open(CDN_CACHE);
        await Promise.allSettled(
          TRANSFORMERS_CDN_ASSETS.map(async (assetUrl) => {
            const existing = await cdnCache.match(assetUrl);
            if (!existing) {
              const resp = await fetch(assetUrl, {
                mode: 'cors',
                credentials: 'omit'
              });
              if (resp.ok) {
                await cdnCache.put(assetUrl, resp);
              }
            }
          })
        );
      } catch {
        // Soft fail during install if network is constrained; runtime cache handles it later.
      }

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const expected = new Set([APP_CACHE, CDN_CACHE]);
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('offdraft-') && !expected.has(name))
          .map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'coepCredentialless') {
    coepCredentialless = Boolean(data.value);
  } else if (data.type === 'setIsolation') {
    isolationEnabled = Boolean(data.value);
  } else if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'CLEAR_SHELL_CACHE') {
    event.waitUntil(
      Promise.all([caches.delete(APP_CACHE), caches.delete(CDN_CACHE)])
    );
  }
});

async function fetchWithTimeout(request, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function handleSameOrigin(request) {
  const cache = await caches.open(APP_CACHE);
  const url = new URL(request.url);

  try {
    const networkResponse = await fetchWithTimeout(request, 2500);
    if (networkResponse && networkResponse.ok) {
      await cache.put(request, networkResponse.clone());
      return withIsolationHeaders(networkResponse);
    }
    if (networkResponse) {
      return withIsolationHeaders(networkResponse);
    }
  } catch {
    // Offline or timed out; serve from app shell cache below.
  }

  let cached = await cache.match(request, { ignoreSearch: true });
  if (!cached && (request.mode === 'navigate' || url.pathname.endsWith('/'))) {
    cached = await cache.match('./index.html');
  }
  if (cached) {
    return withIsolationHeaders(cached);
  }

  return new Response('Offline — OffDraft app shell not yet cached.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

async function handlePinnedCdn(request) {
  const cache = await caches.open(CDN_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return withIsolationHeaders(cached);
  }

  const fetchReq = new Request(request.url, {
    mode: 'cors',
    credentials: 'omit'
  });
  const response = await fetch(fetchReq);
  if (response && response.ok) {
    await cache.put(request, response.clone());
  }
  return withIsolationHeaders(response);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    event.respondWith(handleSameOrigin(request));
    return;
  }

  if (isPinnedCdnAsset(url)) {
    event.respondWith(handlePinnedCdn(request));
  }
});
