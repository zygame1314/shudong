import * as authMod from './functions/api/auth.js';
import * as batchDownloadMod from './functions/api/batch-download.js';
import * as downloadMod from './functions/api/download/[[path]].js';
import * as filesMod from './functions/api/files.js';
import * as previewMod from './functions/api/preview.js';
import * as uploadMod from './functions/api/upload.js';

const EXACT_ROUTES = {
  '/api/auth': authMod,
  '/api/batch-download': batchDownloadMod,
  '/api/files': filesMod,
  '/api/preview': previewMod,
  '/api/upload': uploadMod,
};

async function invokePagesModule(mod, context) {
  const method = context.request.method.toUpperCase();
  const methodMap = {
    GET: mod.onRequestGet,
    POST: mod.onRequestPost,
    PUT: mod.onRequestPut,
    DELETE: mod.onRequestDelete,
    PATCH: mod.onRequestPatch,
    HEAD: mod.onRequestHead || mod.onRequestGet,
    OPTIONS: mod.onRequestOptions,
  };
  const handler = methodMap[method] || mod.onRequest;
  if (typeof handler === 'function') {
    return handler(context);
  }
  return context.env.ASSETS.fetch(context.request);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    const context = {
      request,
      env,
      params: {},
      data: {},
      waitUntil: (promise) => ctx.waitUntil(promise),
      passThroughOnException: () => ctx.passThroughOnException(),
      next: () => env.ASSETS.fetch(request),
    };

    const exactMod = EXACT_ROUTES[pathname];
    if (exactMod) {
      return invokePagesModule(exactMod, context);
    }

    if (pathname === '/api/download' || pathname.startsWith('/api/download/')) {
      const rest = url.pathname.slice('/api/download'.length);
      context.params = {
        path: rest.split('/').filter(Boolean),
      };
      return invokePagesModule(downloadMod, context);
    }

    return env.ASSETS.fetch(request);
  },
};
