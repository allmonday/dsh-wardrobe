/**
 * Wardrobe, Host half.
 *
 * One shared WardrobeService exposed two ways: the model-facing `wardrobe_*`
 * tools (add / list / update / delete / weather) and the Web panel's read-only
 * JSON + photo API under `/api/wardrobe`. The Client half in `client.js`
 * renders the photo-grid panel; every mutation goes through the tools, so the
 * panel and the conversation never disagree about the data.
 */

import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { WardrobeService, DEFAULT_MEMBERS } from './service.js';
import { wardrobeTools } from './tools.js';

/**
 * Row configuration, as a Standard Schema the Host validates at activation.
 * `members` accepts an array (`["爸爸", "妈妈", "孩子"]`) or a delimited string
 * (`爸爸, 妈妈, 孩子`); the default roster is deliberately generic so the
 * published code carries no real names — set your family's own in the row's
 * configuration (Plugin Manager → wardrobe → configure).
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-wardrobe',
    validate(input) {
      const source = input && typeof input === 'object' ? input : {};
      const raw = source.members;
      let members = null;
      if (Array.isArray(raw)) members = raw.map((m) => String(m).trim()).filter(Boolean);
      else if (typeof raw === 'string' && raw.trim()) {
        members = raw.split(/[,，、\s]+/).map((m) => m.trim()).filter(Boolean);
      }
      if (!members || members.length === 0) members = [...DEFAULT_MEMBERS];
      return { value: { members } };
    },
  },
};

/**
 * Resolve `defineTool` the way memory-x-dsh does: prefer the mounted tools
 * service, then the `@deepseek-ai/dsh-tools` package, then installation
 * anchors from `process.argv`.
 * @param ctx - the context whose `tools` service is mounted.
 */
async function loadDefineTool(ctx) {
  if (typeof ctx.tools?.defineTool === 'function') return ctx.tools.defineTool.bind(ctx.tools);
  try {
    const mod = await import('@deepseek-ai/dsh-tools');
    if (typeof mod.defineTool === 'function') return mod.defineTool;
  } catch {
    // Fall through to the installation anchor below.
  }
  const candidates = [process.env.DSH_INSTALL_DIR, ...installDirCandidates()];
  for (const anchor of candidates) {
    if (!anchor) continue;
    try {
      const { createRequire } = await import('node:module');
      const { pathToFileURL } = await import('node:url');
      const require = createRequire(`${anchor}/package.json`);
      const mod = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-tools')).href);
      if (typeof mod.defineTool === 'function') return mod.defineTool;
    } catch {
      // Try the next anchor.
    }
  }
  throw new Error('cannot resolve @deepseek-ai/dsh-tools: no install anchor found');
}

/** Directories that may hold the installation's `node_modules`. */
function installDirCandidates() {
  const out = [];
  for (const arg of process.argv.slice(1)) {
    if (typeof arg !== 'string' || !/^[A-Za-z]:[\\/]|^\//.test(arg)) continue;
    out.push(dirname(arg), arg);
  }
  return out;
}

/** Content types for the photo route. */
const CONTENT_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Activate the wardrobe.
 * @param ctx - the Host context owned by this row.
 */
export function apply(ctx, config) {
  const logger = ctx.logger?.('wardrobe') ?? console;

  const members = Array.isArray(config?.members) && config.members.length > 0
    ? config.members
    : [...DEFAULT_MEMBERS];
  const service = new WardrobeService({ members });
  const ready = service.open().catch((error) => {
    logger.error('cannot open the wardrobe store: %s', error?.message ?? error);
    throw error;
  });
  ctx.effect(() => () => service.close(), 'wardrobe: close the store');

  // ---- the session's latest photos (derived cache, in memory only) ----
  // Reading the attachment id off each incoming image lets the tools ingest
  // "the photo the user just sent" without the model ever hand-copying a
  // 64-hex id — the exact step that mixed up photos in practice.
  const recentImages = new Map();
  ctx.on('agent/inbox/inserted', (payload) => {
    const sessionId = payload?.agent?.sessionId ?? payload?.sessionId ?? null;
    const parts = payload?.message?.content;
    if (!Array.isArray(parts)) return;
    const ids = parts
      .filter((part) => part?.type === 'image' && typeof part?.attachment?.attachmentId === 'string')
      .map((part) => part.attachment.attachmentId);
    if (ids.length === 0) return;
    const key = sessionId ?? 'unknown';
    recentImages.set(key, [...ids, ...(recentImages.get(key) ?? [])].slice(0, 5));
  });
  ctx.effect(() => () => recentImages.clear(), 'wardrobe: clear recent images');

  /**
   * Newest image attachment id seen in this session's inbox.
   * @param {string|null} sessionId - the calling session.
   * @returns {string|null} `sha256:…` attachment id, or null.
   */
  const latestPhoto = (sessionId) => {
    let ids = sessionId != null ? recentImages.get(sessionId) : null;
    if ((!ids || ids.length === 0) && recentImages.size >= 1) {
      // Single-session Hosts (the common desktop case) can fall back to the
      // only tracked session when the payload's session id did not match.
      ids = recentImages.values().next().value;
    }
    return ids && ids.length > 0 ? ids[0] : null;
  };

  // ---- tools ----
  ctx.inject?.(['tools'], (scoped) => {
    scoped.effect(() => {
      /** @type {Array<() => void>} */
      const disposers = [];
      let cancelled = false;
      ready
        .then(() => loadDefineTool(scoped))
        .then((defineTool) => {
          if (cancelled) return;
          for (const tool of wardrobeTools(service, defineTool, latestPhoto)) {
            disposers.push(scoped.tools.register(tool));
          }
        })
        .catch((error) => logger.error('cannot register wardrobe tools: %s', error?.message ?? error));
      return () => {
        cancelled = true;
        for (const dispose of disposers) dispose();
      };
    }, 'wardrobe: tools');
  });

  // ---- the panel's read-only surface: inventory JSON and photo bytes ----
  // One same-origin prefix route, so the panel needs no second port and no
  // CORS. Reads only: mutations go through the tools.
  ctx.inject?.(['webServer'], (scoped) => {
    scoped.effect(
      () =>
        scoped.webServer.register({
          kind: 'prefix',
          path: '/api/wardrobe',
          // Wait for the store to load, so a fast panel request never sees a
          // briefly empty inventory.
          resource: (request) => ready.then(() => wardrobeResource(service, request)),
        }),
      'wardrobe: panel API',
    );
  });
}

/**
 * Answer one panel request.
 * @param service - the shared wardrobe service.
 * @param request - the incoming GET request; its path selects the view.
 */
async function wardrobeResource(service, request) {
  const url = new URL(request.url, 'http://wardrobe.invalid');
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  try {
    switch (url.pathname) {
      case '/api/wardrobe/items': {
        const items = service.list().map((item) => ({
          id: item.id,
          member: item.member,
          type: item.type,
          color: item.color,
          season: item.season,
          name: item.name,
          note: item.note,
          photo: item.photo,
          photoUrl: item.photo ? `/api/wardrobe/photo/${encodeURIComponent(item.photo)}` : null,
          createdAt: item.createdAt,
        }));
        return json({ items: items.reverse(), members: service.members, stats: service.stats() });
      }
      case '/api/wardrobe/ping':
        return json({ ok: true });
      default: {
        const match = /^\/api\/wardrobe\/photo\/([A-Za-z0-9._%-]+)$/.exec(url.pathname);
        if (match) {
          const name = decodeURIComponent(match[1]);
          const file = service.photoPath(name);
          if (!file) return json({ error: 'photo not found' }, 404);
          const type = CONTENT_TYPES[name.slice(name.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream';
          const bytes = await readFile(file);
          return new Response(bytes, {
            status: 200,
            headers: { 'content-type': type, 'cache-control': 'no-cache' },
          });
        }
        return json({ error: 'not found' }, 404);
      }
    }
  } catch (error) {
    return json({ error: error?.message ?? String(error) }, 500);
  }
}
