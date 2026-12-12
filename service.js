/**
 * Wardrobe data service: one JSON inventory plus a photo directory.
 *
 * The store is deliberately simple — a single `wardrobe.json` written
 * atomically through a serialized queue, and `photos/<itemId>.<ext>` files
 * copied in from their source. Photo sources are either a DSH attachment id
 * (`sha256:<hex>`, as seen in WeChat image messages) or any absolute path,
 * so the agent can ingest straight from a message attachment.
 */

import { mkdir, readFile, writeFile, rename, unlink, open, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';

export const DEFAULT_MEMBERS = ['爸爸', '妈妈', '孩子'];
export const SEASONS = ['春', '夏', '秋', '冬', '四季'];

/** Default store location, kept separate from other plugins' data. */
export function resolveDataDir(input) {
  const raw = typeof input === 'string' && input.trim() ? input.trim() : '';
  if (raw) return path.isAbsolute(raw) ? raw : path.join(process.cwd(), raw);
  return path.join(os.homedir(), '.dsh', 'wardrobe');
}

/** DSH attachment object store: content-addressed under `attachments/v1/objects/<2>/<hex>`. */
function attachmentObjectPath(attachmentId) {
  const match = /^sha256:([0-9a-f]{64})$/i.exec(attachmentId.trim());
  if (!match) return null;
  const hex = match[1].toLowerCase();
  return path.join(os.homedir(), '.dsh', 'attachments', 'v1', 'objects', hex.slice(0, 2), hex);
}

/** Sniff the image extension from magic bytes; null when it is not a known image. */
async function imageExtension(file) {
  const handle = await open(file, 'r');
  try {
    const { buffer } = await handle.read(Buffer.alloc(12), 0, 12);
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return '.jpg';
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
    if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
    if (buffer.length >= 6 && (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a')) return '.gif';
    return null;
  } finally {
    await handle.close();
  }
}

export class WardrobeService {
  /**
   * @param {{ dataDir?: string, members?: string[] }} [options]
   * `members` is the family roster used by the tools' hints and the panel's
   * filter chips; it is a hint only — items accept any member value.
   */
  constructor(options = {}) {
    this.dataDir = resolveDataDir(options.dataDir);
    this.members = Array.isArray(options.members) && options.members.length > 0
      ? options.members
      : [...DEFAULT_MEMBERS];
    this.photosDir = path.join(this.dataDir, 'photos');
    this.file = path.join(this.dataDir, 'wardrobe.json');
    /** @type {{ version: number, items: Array<object> }} */
    this.state = { version: 1, items: [] };
    this.writeQueue = Promise.resolve();
    this.closed = false;
  }

  /** Create directories and load the existing inventory. */
  async open() {
    await mkdir(this.photosDir, { recursive: true });
    if (existsSync(this.file)) {
      try {
        const parsed = JSON.parse(await readFile(this.file, 'utf8'));
        if (parsed && Array.isArray(parsed.items)) this.state = { version: 1, items: parsed.items };
      } catch {
        // A corrupt file keeps the empty default rather than crashing the plugin.
      }
    }
    return this.stats();
  }

  close() {
    this.closed = true;
  }

  /** Serialized atomic save; every mutation funnels through here. */
  #save() {
    this.writeQueue = this.writeQueue.then(async () => {
      if (this.closed) return;
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      await rename(tmp, this.file);
    });
    return this.writeQueue;
  }

  /**
   * Copy one photo source into the store under `<itemId>.<ext>`.
   * Writes through a temp file + rename (immune to a read-only previous file)
   * and forces mode 644 — attachment stores are content-addressed with 400
   * files, and copying their mode here once blocked every later photo update
   * with EACCES.
   * @param {string} source - `sha256:<hex>` attachment id or an absolute path.
   * @param {string} itemId - the owning item's id.
   * @returns {{ name: string, sha256: string }} stored file name and content hash.
   */
  async #ingestPhoto(source, itemId) {
    let origin = null;
    if (source.startsWith('sha256:')) {
      origin = attachmentObjectPath(source);
    } else if (path.isAbsolute(source)) {
      origin = path.resolve(source);
    }
    if (!origin || !existsSync(origin)) {
      throw new Error(`照片源不存在：${source}（应为图片附件 sha256:… 或图片文件的绝对路径）`);
    }
    const ext = (await imageExtension(origin)) ?? path.extname(origin).toLowerCase();
    if (!['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
      throw new Error(`不是可识别的图片文件：${origin}`);
    }
    const bytes = await readFile(origin);
    const name = `${itemId}${ext === '.jpeg' ? '.jpg' : ext}`;
    const tmp = path.join(this.photosDir, `${name}.${randomBytes(4).toString('hex')}.tmp`);
    await writeFile(tmp, bytes, { mode: 0o644 });
    await rename(tmp, path.join(this.photosDir, name));
    await chmod(path.join(this.photosDir, name), 0o644);
    return { name, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  /**
   * Add one clothing item.
   * @param {object} fields - member, type, plus optional color, season, name, note, photo.
   */
  async add(fields) {
    const member = String(fields.member ?? '').trim();
    const type = String(fields.type ?? '').trim();
    if (!member) throw new Error(`member 必填（${this.members.join(' / ')}）`);
    if (!type) throw new Error('type 必填（如 上衣 / 裤 / 裙 / 外套 / 鞋 / 配饰）');
    const id = `i_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
    let photo = null;
    let photoSha256 = null;
    if (typeof fields.photo === 'string' && fields.photo.trim()) {
      const ingested = await this.#ingestPhoto(fields.photo.trim(), id);
      photo = ingested.name;
      photoSha256 = ingested.sha256;
    }
    const item = {
      id,
      member,
      type,
      color: String(fields.color ?? '').trim(),
      season: String(fields.season ?? '').trim(),
      name: String(fields.name ?? '').trim(),
      note: String(fields.note ?? '').trim(),
      photo,
      photoSha256,
      createdAt: new Date().toISOString(),
    };
    this.state.items.push(item);
    await this.#save();
    return item;
  }

  /** Update the editable fields of one item; returns the item or null. */
  async update(id, patch) {
    const item = this.state.items.find((entry) => entry.id === id);
    if (!item) return null;
    for (const key of ['member', 'type', 'color', 'season', 'name', 'note']) {
      if (typeof patch?.[key] === 'string') item[key] = patch[key].trim();
    }
    if (typeof patch?.photo === 'string' && patch.photo.trim()) {
      const old = item.photo;
      const ingested = await this.#ingestPhoto(patch.photo.trim(), item.id);
      item.photo = ingested.name;
      item.photoSha256 = ingested.sha256;
      if (old && old !== item.photo) await this.#removePhotoFile(old);
    }
    await this.#save();
    return item;
  }

  /** Remove one item and its photo file; returns true when it existed. */
  async remove(id) {
    const index = this.state.items.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    const [item] = this.state.items.splice(index, 1);
    if (item.photo) await this.#removePhotoFile(item.photo);
    await this.#save();
    return true;
  }

  async #removePhotoFile(name) {
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.includes('..')) return;
    try {
      await unlink(path.join(this.photosDir, name));
    } catch {
      // The inventory row is the truth; a missing photo file is not fatal.
    }
  }

  /**
   * List items newest first. `season` also matches items marked 四季.
   * @param {{ member?: string, type?: string, season?: string, query?: string }} [filter]
   */
  list(filter = {}) {
    const query = (filter.query ?? '').trim().toLowerCase();
    const hits = this.state.items.filter((item) => {
      if (filter.member && item.member !== filter.member) return false;
      if (filter.type && item.type !== filter.type) return false;
      if (filter.season && item.season !== filter.season && item.season !== '四季') return false;
      if (query) {
        const hay = [item.name, item.color, item.type, item.note, item.member].join(' ').toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    return hits.reverse();
  }

  /**
   * Find another item whose photo has the same content hash — a deterministic
   * guard against the wrong-attachment mix-up (two items sharing one photo).
   * @param {string} sha256 - content hash of the photo just ingested.
   * @param {string} excludeId - the item being written.
   * @returns {object|null} the other item holding the same photo.
   */
  findDuplicatePhoto(sha256, excludeId) {
    if (!sha256) return null;
    return this.state.items.find((entry) => entry.id !== excludeId && entry.photoSha256 === sha256) ?? null;
  }

  /** Counts used by the panel header and the tools' summaries. */
  stats() {
    const byMember = {};
    const byType = {};
    for (const item of this.state.items) {
      byMember[item.member] = (byMember[item.member] ?? 0) + 1;
      byType[item.type] = (byType[item.type] ?? 0) + 1;
    }
    return { total: this.state.items.length, byMember, byType };
  }

  /** Resolve a stored photo file name to an absolute path, or null. */
  photoPath(name) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9._-]+$/.test(name) || name.includes('..')) return null;
    const file = path.join(this.photosDir, name);
    return existsSync(file) ? file : null;
  }
}
