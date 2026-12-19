// Each client's own Instagram numbers on their HQ page, the same view the swipe file gives, so a client whose views or
// engagement are low stands out. Source: the swipe file's nightly treg pull, which reads every
// client account (grp 'own') with the watchlist: views, likes, comments and shares are public; saves are not (they need
// the client's own Instagram insights). Posts are tied to HQ cards by their Instagram link, else by the post day.
// The page tracks views over a 90-day window.
import { open, SORTS } from './swipe.js';
import { listItems } from './db.js';
import { listClients } from './clients.js';
import { loadFormats } from './formats.js';

const GOAL = 1_000_000;
const DAYS = 90;
const codeOf = (u) => (String(u || '').match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || null;
const dayOf = (iso) => (iso ? new Date(iso.replace(' ', 'T')).toLocaleDateString('en-CA') : null);
const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r1 = (x) => (x == null ? null : x >= 10 ? Math.round(x) : Math.round(x * 10) / 10);
const kindOf = (f = '') => (f.startsWith('carousel') ? 'carousel' : f === 'reel' ? 'reel' : 'photo');

export function clientStats(slug) {
  const c = listClients().find((x) => x.slug === slug);
  const handle = c?.instagram?.toLowerCase();
  if (!handle) return { handle: null, posts: [], byItem: {} };
  const d = open();
  if (!d) return { handle, posts: [], byItem: {} };
  let rows;
  let pulled;
  try {
    rows = d.prepare(`SELECT p.code, p.url, p.format, p.posted_at, p.caption, p.views, p.likes, p.likes_hidden, p.comments, p.shares,
      p.saves, p.score, p.comment_score, p.metric, a.median_comments AS usual_c FROM posts p JOIN accounts a ON a.username = p.username
      WHERE p.username = ? ORDER BY p.posted_at DESC`).all(handle);
    pulled = d.prepare("SELECT max(updated_at) AS at FROM posts WHERE username = ?").get(handle)?.at || null;
  } finally { d.close(); }

  const formats = loadFormats();
  const posts = rows.map((r) => ({
    code: r.code, url: r.url, kind: kindOf(r.format), posted: r.posted_at, day: dayOf(r.posted_at),
    views: r.views, likes: r.likes_hidden ? null : r.likes, comments: r.comments, shares: r.shares, saves: r.saves,
    x: r1(SORTS.top(r)), line: String(r.caption || '').split('\n').find((l) => l.trim().length > 2)?.slice(0, 90) || '',
    formats: formats.filter((f) => f.re && f.re.test(`${String(r.caption || '').slice(0, 400)}`)).map((f) => f.id),
  }));

  // Tie posts to cards: the card's Instagram link first, then a published card on the same day.
  const items = listItems().filter((i) => i.client === slug);
  const byCode = new Map(posts.map((p) => [p.code, p]));
  const byItem = {};
  const used = new Set();
  for (const i of items) {
    const code = codeOf(i.permalink) || codeOf(i.meta?.posts?.instagram);
    const p = code && byCode.get(code);
    if (p) { byItem[i.id] = p; used.add(p.code); p.item = i.id; }
  }
  for (const i of items.filter((x) => !byItem[x.id] && ['published', 'scheduled', 'approved', 'review'].includes(x.stage))) {
    const day = dayOf(i.published_at || i.scheduled_at);
    const same = posts.filter((p) => !used.has(p.code) && p.day === day);
    if (same.length === 1 && day <= dayOf(new Date().toISOString())) { byItem[i.id] = same[0]; used.add(same[0].code); same[0].item = i.id; }
  }

  // The 90-day views goal, and how the client's posts are doing by kind and by format.
  const since = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
  const last30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const in90 = posts.filter((p) => (p.posted || '') >= since);
  const views90 = in90.reduce((n, p) => n + (p.views || 0), 0);
  const views30 = posts.filter((p) => (p.posted || '') >= last30).reduce((n, p) => n + (p.views || 0), 0);
  const kinds = {};
  for (const p of in90) (kinds[p.kind] ||= []).push(p);
  const byKind = Object.fromEntries(Object.entries(kinds).map(([k, l]) => [k, {
    posts: l.length, views: r1(median(l.map((p) => p.views))), likes: r1(median(l.map((p) => p.likes))), comments: r1(median(l.map((p) => p.comments))),
  }]));
  const fmts = {};
  for (const p of in90) for (const f of p.formats) (fmts[f] ||= []).push(p);
  const byFormat = Object.entries(fmts).map(([id, l]) => ({
    id, name: formats.find((f) => f.id === id)?.name || id, posts: l.length,
    views: r1(median(l.map((p) => p.views))), x: r1(median(l.map((p) => p.x))),
  })).sort((a, b) => (b.x || 0) - (a.x || 0));
  const best = [...in90].sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 3);

  return {
    handle, pulled, goal: GOAL, days: DAYS,
    views90, views30, pace90: views30 * 3, pct: Math.min(1, views90 / GOAL),
    posts90: in90.length, usualViews: r1(median(posts.slice(0, 30).map((p) => p.views))),
    byKind, byFormat, best, byItem,
    unlinked: posts.filter((p) => !p.item && (p.posted || '') >= since).length,
  };
}
