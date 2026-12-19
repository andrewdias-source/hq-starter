// Formats and Looks: the swipe file's two layers above single posts. A format is a repeatable idea ("What people get
// wrong about [topic]"), and the Formats tab shows which ones are rising; a look is a visual style with a template.
// Both are defined in the HQ folder (swipe/formats.json, swipe/looks.json; both ship empty); this file tags the
// swipe-file posts with formats, works out which formats are rising, and joins in our own cards (meta.format,
// meta.look) and, when that screen is on, the style picks.
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './env.js';
import { HOUSE, feature } from './config.js';
import { listItems, getItem, createItem, updateItem, log } from './db.js';
import { open, SLIM, slim, SORTS, fileGroups, fileKey, inList, wonderTest, SWIPE_DB } from './swipe.js';
import { listStylePicks } from './stylepicks.js';

const picksOf = (slug) => { if (!feature('stylePicks')) return []; try { return listStylePicks(slug) || []; } catch { return []; } };

const FORMATS_FILE = path.join(REPO, 'swipe', 'formats.json');
const LOOKS_FILE = path.join(REPO, 'swipe', 'looks.json');
const RECENT_DAYS = 60;

const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const readJson = (f, key) => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8'))[key]; return Array.isArray(v) ? v : []; } catch { return []; } };
export const loadFormats = () => readJson(FORMATS_FILE, 'formats').map((f) => {
  let re = null;
  try { re = f.match ? new RegExp(f.match, 'im') : null; } catch { re = null; }
  return { ...f, re, codes: new Set(f.codes || []), not: new Set(f.not || []) };
});
export const loadLooks = () => readJson(LOOKS_FILE, 'looks');

const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r1 = (x) => (x == null ? null : x >= 10 ? Math.round(x) : Math.round(x * 10) / 10);
const kindOf = (f = '') => (f.startsWith('carousel') ? 'carousel' : f === 'reel' ? 'reel' : 'image');
// The text a format is matched against: the caption's first 400 characters and the hook.
const textOf = (r) => `${String(r.caption || '').slice(0, 400)}\n${r.hook || ''}`;

// Every post in a file, tagged. Cached until swipe.db or formats.json changes.
const cache = new Map();
function tagged(f) {
  const file = fileKey(f);
  const key = `${file}:${mtime(SWIPE_DB)}:${mtime(FORMATS_FILE)}`;
  if (cache.get(file)?.key === key) return cache.get(file);
  const formats = loadFormats();
  const d = open();
  if (!d) return { key, formats, rows: [], by: new Map() };
  try {
    const groups = fileGroups(d, file);
    // A format's own refs (its `codes`) always show, even from an account that isn't on this file's watchlist.
    const pinned = [...new Set(formats.flatMap((f) => [...f.codes]))];
    const rows = d.prepare(`${SLIM.replace('SELECT p.code', 'SELECT p.caption, a.median_comments AS usual_c, p.code')} WHERE a.grp IN ${inList(groups)}${pinned.length ? ` OR p.code IN (${pinned.map(() => '?').join(',')})` : ''}`).all(...groups, ...pinned);
    const wonder = wonderTest(d, groups);
    const by = new Map(formats.map((f) => [f.id, []]));
    for (const r of rows) {
      r.top = SORTS.top(r);
      r.wonder = wonder(r);
      const t = textOf(r);
      r.formats = formats.filter((f) => !f.not.has(r.code) && (f.codes.has(r.code) || (f.re && f.re.test(t)))).map((f) => f.id);
      for (const id of r.formats) by.get(id).push(r);
    }
    for (const list of by.values()) list.sort((x, y) => y.top - x.top || (y.views || 0) - (x.views || 0));
    const out = { key, formats, rows, by, codes: new Map(rows.map((r) => [r.code, r.formats])) };
    cache.set(file, out);
    return out;
  } finally { d.close(); }
}

// Which formats a post belongs to (for the format chip on swipe-file posters).
export const formatsOfPost = (file, code) => {
  const t = tagged(file);
  return (t.codes?.get(code) || []).map((id) => ({ id, name: t.formats.find((f) => f.id === id)?.name || id }));
};

function statsOf(list) {
  const since = new Date(Date.now() - RECENT_DAYS * 864e5).toISOString().slice(0, 10);
  const recent = list.filter((r) => (r.posted_at || '') >= since);
  const older = list.filter((r) => (r.posted_at || '') < since);
  const mr = median(recent.map((r) => r.top));
  const mo = median(older.map((r) => r.top));
  const trend = recent.length < 3 ? 'quiet' : !older.length ? 'new' : mr >= mo * 1.25 ? 'rising' : mr <= mo * 0.8 ? 'cooling' : 'steady';
  const kinds = {};
  for (const r of list) kinds[kindOf(r.format)] = (kinds[kindOf(r.format)] || 0) + 1;
  return {
    posts: list.length, accounts: new Set(list.map((r) => r.username)).size, kinds,
    median: r1(median(list.map((r) => r.top))), hits: list.filter((r) => r.top >= 5).length, viral: list.filter((r) => r.wonder).length,
    recent: recent.length, recentMedian: r1(mr), olderMedian: r1(mo), trend,
  };
}

const clientName = (slug, clients) => clients.find((c) => c.slug === slug)?.name || slug;
const thumbOf = (i) => {
  const t = (i?.meta?.coverSource && i?.meta?.cover) || i?.media?.[0]?.thumb || i?.meta?.cover || null;
  return !t ? null : t.startsWith('http') || t.startsWith('/') ? t : `/thumbs/${t}`;
};
const cardOf = (i, clients) => i && ({
  id: i.id, title: i.title, client: i.client, clientName: clientName(i.client, clients), kind: i.kind, stage: i.stage,
  scheduled_at: i.scheduled_at, permalink: i.permalink || i.meta?.posts?.instagram || null, thumb: thumbOf(i),
});
const ours = (key, id, clients) => listItems().filter((i) => i.meta?.[key] === id).map((i) => cardOf(i, clients))
  .sort((a, b) => String(b.scheduled_at || '').localeCompare(String(a.scheduled_at || '')));

const post = (r) => ({ ...slim(r), wonder: !!r.wonder, top: r1(r.top), formats: r.formats });

export function formatsBoard({ file = 'clients', clients = [] } = {}) {
  const t = tagged(file);
  const mine = listItems().filter((i) => i.meta?.format);
  const order = { rising: 0, new: 1, steady: 2, cooling: 3, quiet: 4 };
  const list = t.formats.map((f) => {
    const posts = t.by.get(f.id) || [];
    return {
      id: f.id, name: f.name, pattern: f.pattern, stats: statsOf(posts), examples: posts.slice(0, 4).map(post),
      ours: mine.filter((i) => i.meta.format === f.id).length,
    };
  }).filter((f) => f.stats.posts > 0 || f.ours > 0);
  list.sort((a, b) => order[a.stats.trend] - order[b.stats.trend] || (b.stats.median || 0) - (a.stats.median || 0));
  const untagged = t.rows.filter((r) => !r.formats.length).length;
  return { formats: list, posts: t.rows.length, untagged, recentDays: RECENT_DAYS, clients: clients.length };
}

export function formatDetail(id, { file = 'clients', clients = [], kind = '' } = {}) {
  const t = tagged(file);
  const f = t.formats.find((x) => x.id === id);
  if (!f) return { error: 'No such format' };
  const all = t.by.get(id) || [];
  const posts = kind ? all.filter((r) => kindOf(r.format) === kind) : all;
  return {
    id: f.id, name: f.name, pattern: f.pattern, how: f.how, why: f.why || '', stats: statsOf(all),
    posts: posts.slice(0, 60).map(post), total: posts.length, ours: ours('format', id, clients),
  };
}

export function looksBoard({ clients = [], client = '' } = {}) {
  const looks = loadLooks();
  const d = open();
  const refs = new Map();
  if (d) {
    try {
      const codes = [...new Set(looks.flatMap((l) => l.refs || []))];
      if (codes.length) for (const r of d.prepare(`${SLIM} WHERE p.code IN (${codes.map(() => '?').join(',')})`).all(...codes)) refs.set(r.code, slim(r));
    } finally { d.close(); }
  }
  const list = looks
    // A look a client has moved on from carries "until" (swipe/looks.json): it no longer shows as theirs.
    .filter((l) => !client || (l.clients || []).some((c) => c.slug === client && !c.until))
    .map((l) => ({
      ...l,
      refs: (l.refs || []).map((c) => refs.get(c) || { code: c, url: `https://www.instagram.com/p/${c}/`, missing: true }),
      examples: (l.examples || []).map((id) => cardOf(getItem(id), clients)).filter(Boolean),
      clients: (l.clients || []).map((c) => ({ ...c, name: clientName(c.slug, clients) })),
      ours: ours('look', l.id, clients),
    }));
  const picks = clients.flatMap((c) => picksOf(c.slug).map((p) => ({ ...p, slug: c.slug, clientName: c.name })))
    .filter((p) => !client || p.slug === client)
    .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
  return { looks: list, picks };
}

// "Make it": one idea card per client, tied to the format, with the format's steps and its three best examples as refs.
export function makeFromFormat(id, { clients: slugs = [], kind = '', all = [] } = {}) {
  const t = tagged(slugs.length && slugs.every((s) => s === HOUSE) ? 'house' : 'clients');
  const f = t.formats.find((x) => x.id === id);
  if (!f) return { error: 'No such format' };
  const best = (t.by.get(id) || []).filter((r) => !kind || kindOf(r.format) === kind).slice(0, 3);
  const k = ['reel', 'carousel'].includes(kind) ? kind : best[0] ? (kindOf(best[0].format) === 'reel' ? 'reel' : 'carousel') : 'carousel';
  const made = slugs.filter((s) => all.some((c) => c.slug === s)).map((slug) => {
    const notes = [
      `Format: ${f.name}`, f.pattern, '', `How: ${f.how}`, '',
      'Order: facts with sources first, then pick a look in Swipe file → Looks, then build from its template.', '',
      'Best examples in the swipe file:', ...best.map((r) => `- @${r.username} ${r.url} (${r1(r.top)}× their usual)`),
    ].join('\n');
    const item = createItem({ title: `${f.name} · ${clientName(slug, all).split(' ')[0]}`, kind: k, stage: 'idea', client: slug, notes, created_by: 'owner',
      meta: { format: id, ref: best[0] ? { code: best[0].code, url: best[0].url, username: best[0].username, thumb: slim(best[0]).thumb } : undefined } });
    log('owner', 'created', `New idea from the format “${f.name}”`, item.id);
    return { id: item.id, client: slug, title: item.title };
  });
  return { made };
}

// Tie a card to a format or a look ({format} / {look}; null clears it).
export function tagCard(itemId, body) {
  const i = getItem(itemId);
  if (!i) return { error: 'No such card' };
  const meta = { ...i.meta };
  for (const k of ['format', 'look']) if (k in body) { if (body[k]) meta[k] = String(body[k]); else delete meta[k]; }
  return updateItem(itemId, { meta });
}
