import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './env.js';
import { CONFIG, HOUSE, ownPostsDir } from './config.js';

fs.mkdirSync(DATA_DIR, { recursive: true });
export const db = new DatabaseSync(path.join(DATA_DIR, 'hq.db'));
export const bus = new EventEmitter(); // 'change' events stream to the UI (SSE)
bus.setMaxListeners(100);

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'reel', stage TEXT NOT NULL DEFAULT 'idea',
  pillar TEXT DEFAULT '', hook TEXT DEFAULT '', caption TEXT DEFAULT '', script TEXT DEFAULT '', notes TEXT DEFAULT '',
  media TEXT DEFAULT '[]', source_dir TEXT, trial INTEGER DEFAULT 0, trial_strategy TEXT DEFAULT 'MANUAL',
  share_to_feed INTEGER DEFAULT 1, scheduled_at TEXT, published_at TEXT, ig_media_id TEXT, permalink TEXT, error TEXT,
  created_by TEXT DEFAULT 'owner', created_at TEXT, updated_at TEXT, sort REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, actor TEXT, verb TEXT, item_id TEXT, text TEXT, meta TEXT
);
CREATE INDEX IF NOT EXISTS activity_ts ON activity(ts);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS ig_media (
  id TEXT PRIMARY KEY, caption TEXT, media_type TEXT, product_type TEXT, media_url TEXT, thumbnail_url TEXT,
  permalink TEXT, timestamp TEXT, like_count INTEGER, comments_count INTEGER, insights TEXT, children TEXT, fetched_at TEXT
);
CREATE TABLE IF NOT EXISTS ig_comments (
  id TEXT PRIMARY KEY, media_id TEXT, parent_id TEXT, username TEXT, from_id TEXT, text TEXT, timestamp TEXT,
  like_count INTEGER, hidden INTEGER DEFAULT 0, mine INTEGER DEFAULT 0, answered INTEGER DEFAULT 0, done INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ig_threads (
  id TEXT PRIMARY KEY, other_id TEXT, other_username TEXT, updated_time TEXT, last_text TEXT,
  last_from_me INTEGER DEFAULT 0, last_inbound TEXT, done INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ig_messages (
  id TEXT PRIMARY KEY, thread_id TEXT, from_id TEXT, from_username TEXT, text TEXT, created_time TEXT, mine INTEGER, attachments TEXT
);
CREATE TABLE IF NOT EXISTS snapshots (
  day TEXT PRIMARY KEY, followers INTEGER, follows INTEGER, media_count INTEGER, reach INTEGER, views INTEGER, interactions INTEGER
);
`);

// v0.2: clients. Every item belongs to a client (your own account is the client CONFIG.house.slug),
// carries one caption per platform, and leads are tracked per client.
const cols = db.prepare("SELECT name FROM pragma_table_info('items')").all().map((c) => c.name);
for (const [c, def] of [['client', `TEXT DEFAULT '${HOUSE.replace(/'/g, '')}'`], ['captions', "TEXT DEFAULT '{}'"], ['meta', "TEXT DEFAULT '{}'"]]) {
  if (!cols.includes(c)) db.exec(`ALTER TABLE items ADD COLUMN ${c} ${def}`);
}
db.exec(`
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY, client TEXT, name TEXT, handle TEXT, source TEXT DEFAULT 'instagram_dm', stage TEXT DEFAULT 'new',
  listing TEXT, note TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS client_stats (client TEXT, day TEXT, followers INTEGER, PRIMARY KEY (client, day));
`);

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomBytes(5).toString('hex');
export const changed = (what) => bus.emit('change', what);

// ---- settings (JSON values) ----
const DEFAULTS = {
  goal_posts_per_week: 7,
  goal_bank_days: 7,
  default_post_time: '10:00',
  library_dir: ownPostsDir(),
  handle: CONFIG.house.handle || '',
  quick_replies: ['Thank you! 🙌', 'Sent you a DM 📩', 'Appreciate you! 🙏', 'Great question, DMing you now'],
};
export function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : DEFAULTS[key];
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}
export function allSettings() {
  const out = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = JSON.parse(r.value);
  return out;
}

// ---- activity ----
export function log(actor, verb, text, itemId = null, meta = null) {
  db.prepare('INSERT INTO activity(ts, actor, verb, item_id, text, meta) VALUES(?, ?, ?, ?, ?, ?)')
    .run(now(), actor, verb, itemId, text, meta ? JSON.stringify(meta) : null);
  changed('activity');
}
export function activity({ limit = 60, itemId } = {}) {
  const rows = itemId
    ? db.prepare('SELECT * FROM activity WHERE item_id = ? ORDER BY id DESC LIMIT ?').all(itemId, limit)
    : db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?').all(limit);
  return rows.map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }));
}

// ---- items ----
const ITEM_FIELDS = ['title', 'kind', 'stage', 'pillar', 'hook', 'caption', 'script', 'notes', 'media', 'source_dir', 'trial',
  'trial_strategy', 'share_to_feed', 'scheduled_at', 'published_at', 'ig_media_id', 'permalink', 'error', 'created_by', 'sort',
  'client', 'captions', 'meta'];

function hydrate(r) {
  if (!r) return null;
  return { ...r, media: JSON.parse(r.media || '[]'), captions: JSON.parse(r.captions || '{}'), meta: JSON.parse(r.meta || '{}'),
    client: r.client || HOUSE, trial: !!r.trial, share_to_feed: !!r.share_to_feed };
}
export const getItem = (id) => hydrate(db.prepare('SELECT * FROM items WHERE id = ?').get(id));
export const listItems = () => db.prepare('SELECT * FROM items ORDER BY sort DESC, updated_at DESC').all().map(hydrate);

export function createItem(data) {
  const id = data.id || newId();
  const row = { title: 'Untitled', kind: 'reel', stage: 'idea', media: [], created_by: 'owner', sort: Date.now(), client: HOUSE, ...data };
  const cols = ['id', 'created_at', 'updated_at', ...ITEM_FIELDS.filter((f) => row[f] !== undefined)];
  const vals = [id, now(), now(), ...ITEM_FIELDS.filter((f) => row[f] !== undefined).map((f) => encode(f, row[f]))];
  db.prepare(`INSERT INTO items(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...vals);
  changed('items');
  return getItem(id);
}
export function updateItem(id, patch) {
  const keys = Object.keys(patch).filter((k) => ITEM_FIELDS.includes(k));
  if (!keys.length) return getItem(id);
  db.prepare(`UPDATE items SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...keys.map((k) => encode(k, patch[k])), now(), id);
  changed('items');
  return getItem(id);
}
export function deleteItem(id) {
  db.prepare('DELETE FROM items WHERE id = ?').run(id);
  changed('items');
}
function encode(field, v) {
  if (field === 'media') return JSON.stringify(v || []);
  if (field === 'captions' || field === 'meta') return JSON.stringify(v || {});
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v ?? null;
}
