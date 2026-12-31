/* Bounded image loading for export pages and the extension worker. */
(function () {
  'use strict';

  globalThis.MDPReadImage = async function readImage(url) {
    const limit = 5 * 1024 * 1024;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(8000), credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: url.startsWith('file:') ? 'error' : 'follow',
    });
    if (!response.ok || Number(response.headers.get('content-length')) > limit || !response.body) throw new Error('image size');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw new Error('image size');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
  };
})();
