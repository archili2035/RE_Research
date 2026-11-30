import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Connect, Plugin } from 'vite';

const files = new Set([
  '/player/motions.js',
  '/player/masks.js',
  '/player/math.js',
  '/player/model.js',
  '/player/skinning.js',
  '/player/motions-extra.js',
  '/player/wp0100.glb',
]);
const localAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);


// 本地参考资源仅通过回环连接提供，并按固定文件清单匹配。
// Local reference assets are served only over loopback and matched against a fixed file list.
const serveReference: Connect.NextHandleFunction = async (request, response) => {
  const pathname = request.url?.split('?')[0] ?? '';
  const weapon = pathname.endsWith('.glb');
  const optional = weapon || pathname.endsWith('motions-extra.js');
  if (!files.has(pathname) || !localAddresses.has(request.socket.remoteAddress ?? '')) {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const file = new URL(`../docs${pathname}`, import.meta.url);
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
// 可选资源缺失时返回 204，客户端可继续使用已有动画或外观。
// Return 204 for missing optional assets so the client can continue with the available animations or appearance.
    response.writeHead(optional ? 204 : 404).end();
    return;
  }
  const type = weapon ? 'model/gltf-binary' : 'text/javascript; charset=utf-8';
  response.writeHead(200, {
    'Content-Type': type,
    'Content-Length': size,
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'X-RE9-Reference': '1',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  await pipeline(createReadStream(file), response).catch(() => response.destroy());
};

export function localReferenceAssets(): Plugin {
  const install = ({ middlewares }: { middlewares: Connect.Server }) =>
    middlewares.use('/__re9-reference', serveReference);
  return {
    name: 're9-local-reference',
    configureServer(server) { install(server); },
    configurePreviewServer(server) { install(server); },
  };
}