// @ts-expect-error -- Nitro supplies this build-only virtual module.
import clientAssets from '#versioned-client-assets';
import { definePlugin } from 'nitro';

const versionedPaths = new Set<string>(clientAssets);

export default definePlugin((nitro) => {
  nitro.hooks.hook('response', (response, event) => {
    if (
      (event.req.method === 'GET' || event.req.method === 'HEAD') &&
      (response.status === 200 || response.status === 304) &&
      versionedPaths.has(new URL(event.req.url).pathname) &&
      !response.headers.has('Cache-Control') &&
      !response.headers.has('Set-Cookie')
    ) {
      response.headers.set(
        'Cache-Control',
        'public, max-age=31536000, immutable'
      );
    }
  });
});
