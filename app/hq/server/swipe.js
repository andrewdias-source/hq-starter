// The swipe file inside the HQ: read-only view of data/swipe.db + "Make it like this".
// The library is filled by scripts/swipe/swipe.py (outside the HQ). This file never writes to it.
// Two files: "For my clients" (key 'clients') and "For me" (key 'house', your own business, CONFIG.house). Which
// accounts feed which file comes from the headings in swipe/watchlist.md: every account's group id is
// "<file>:<group>" (swipe.py watchlist writes them, with their labels, into the watch_groups table).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './env.js';
import { CONFIG, HOUSE, REPO_ROOT } from './config.js';
import { coverUrl } from './swipeposter.js';

export const SWIPE_DB = path.join(DATA_DIR, 'swipe.db');
export const SWIPE_THUMBS = path.join(DATA_DIR, 'swipe', 'thumbs');
const OUTLIER_X = 5; // same rule as scripts/swipe/swipe.py (swipe/README.md)
const MIN_COMMENTS = 25;

export const FILE_KEYS = ['clients', 'house'];
export const fileKey = (f) => (f === 'house' ? 'house' : 'clients');
export const fileLabel = (f) => (fileKey(f) === 'house' ? `For ${CONFIG.house?.name || 'me'}` : 'For my clients');
const hasTable = (d, t) => !!d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
const titleOf = (id) => { const s = String(id).split(':').slice(1).join(':').replace(/-/g, ' '); return s ? s[0].toUpperCase() + s.slice(1) : id; };
// Every watchlist group in watchlist order: [{ id, file, label }]. 'own' (your own accounts) is not in a file.
export function groupsOf(d) {
  const out = hasTable(d, 'watch_groups') ? d.prepare('SELECT id, file, label FROM watch_groups ORDER BY sort').all() : [];
  const seen = new Set(out.map((g) => g.id));
  for (const { grp } of d.prepare("SELECT DISTINCT grp FROM accounts WHERE grp IS NOT NULL AND grp != 'own'").all()) {
    if (!seen.has(grp) && grp.includes(':')) out.push({ id: grp, file: grp.split(':')[0], label: titleOf(grp) });
  }
  return out.map((g) => ({ id: g.id, file: g.file, label: g.label || titleOf(g.id) }));
}
// The group ids that feed one file.
export const fileGroups = (d, file) => groupsOf(d).filter((g) => g.file === fileKey(file)).map((g) => g.id);
// "a.grp IN (…)" that stays valid SQL when a file has no groups yet.
export const inList = (xs) => (xs.length ? `(${xs.map(() => '?').join(',')})` : '(NULL)');

export function open() {
  if (!fs.existsSync(SWIPE_DB)) return null;
  return new DatabaseSync(SWIPE_DB, { readOnly: true });
}
function withDb(fn, empty) {
  const d = open();
  if (!d) return empty;
  try { return fn(d); } finally { d.close(); }
}

const round = (x) => (x >= 10 ? Math.round(x) : Math.round(x * 10) / 10);
export function scoreText(p) {
  const out = [];
  if (p.score >= OUTLIER_X) out.push(`${round(p.score)}× ${p.metric}`);
  if (p.comment_score >= OUTLIER_X && (p.comments || 0) >= MIN_COMMENTS) out.push(`${round(p.comment_score)}× comments`);
  return out.join(', ');
}
const firstSentence = (t, n = 140) => {
  const parts = String(t || '').trim().split(/(?<=[.!?])\s/).filter(Boolean);
  while (parts.length > 1 && /^[\d$]/.test(parts[0]) && parts[0].replace(/[\d,.$K×x%:; ]|likes|comments|views|shares|on|a|and|usual|account|her|his|their/g, '').length < 25) parts.shift();
  const s = parts[0] || '';
  return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s;
};
const thumbUrl = (f) => (f ? `/swipe-thumbs/${encodeURIComponent(f)}` : null);
// A post's picture: its cover, streamed from Instagram through HQ, never saved (swipeposter.js).
const picture = (r) => coverUrl(r.code);

export const SLIM = `SELECT p.code, p.url, p.username, p.format, p.posted_at, p.views, p.likes, p.comments, p.shares, p.reach, p.saves,
  p.keyword_people, p.likes_hidden, p.slides, p.duration, p.score, p.comment_score, p.metric, p.is_outlier, p.thumb, p.saved,
  p.saved_by, p.saved_seen, p.saved_rank, a.grp, a.followers, b.hook, b.why, b.level
  FROM posts p LEFT JOIN accounts a ON a.username = p.username LEFT JOIN breakdowns b ON b.code = p.code`;
// Hidden like counts are stored as Instagram's placeholder 3: shown as hidden, never as 3.
export const slim = (r) => ({
  code: r.code, url: r.url, username: r.username, format: r.format, posted: r.posted_at, group: r.grp,
  views: r.views, likes: r.likes_hidden ? null : r.likes, likesHidden: !!r.likes_hidden, comments: r.comments,
  shares: r.shares, reach: r.reach, saves: r.saves, keyword: r.keyword_people, slides: r.slides, duration: r.duration,
  outlier: !!r.is_outlier, x: scoreText(r), score: r.score, cscore: r.comment_score, metric: r.metric, thumb: picture(r),
  saved: !!r.saved, savedBy: r.saved_by ? r.saved_by.split(',') : [], savedSeen: r.saved_seen,
  why: firstSentence(r.why || r.hook, 120), hook: firstSentence(r.hook, 90), looked: r.level === 'full', followers: r.followers,
});
const strength = (r) => Math.max(r.score || 0, r.comment_score || 0);

// Three things to try: written by the daily run into data/swipe/try-<date>.md
function tryList() {
  const dir = path.join(DATA_DIR, 'swipe');
  if (!fs.existsSync(dir)) return { date: null, items: [] };
  const f = fs.readdirSync(dir).filter((x) => /^try-\d{4}-\d{2}-\d{2}\.md$/.test(x)).sort().pop();
  if (!f) return { date: null, items: [] };
  const items = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => /^\d+\.\s/.test(l)).map((l) => {
    const text = l.replace(/^\d+\.\s*/, '');
    const link = text.match(/\[open\]\((https?:[^)]+)\)/)?.[1] || null;
    const head = text.match(/\*\*(.+?)\*\*/)?.[1] || '';
    const body = text.replace(/\*\*(.+?)\*\*/, '').replace(/\s*\[open\]\([^)]+\)/, '').trim();
    const code = link?.match(/\/(?:p|reel)\/([^/]+)/)?.[1] || null;
    return { head, body, link, code };
  });
  return { date: f.slice(4, 14), items };
}

export function swipeHome() {
  return withDb((d) => {
    const c = (q, ...a) => d.prepare(q).get(...a)?.n ?? 0;
    const lastSeen = d.prepare('SELECT MAX(saved_seen) AS m FROM posts WHERE saved = 1').get()?.m;
    const since = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    const rows = d.prepare(`${SLIM} WHERE p.is_outlier = 1 AND a.grp = ? AND p.posted_at >= ?`);
    const groups = [...groupsOf(d).map((g) => [g.id, `${fileLabel(g.file)} · ${g.label}`]), ['own', 'Our accounts']].map(([id, label]) => ({
      id, label, posts: rows.all(id, since).sort((x, y) => strength(y) - strength(x)).slice(0, 18).map(slim),
    })).filter((g) => g.posts.length);
    const fresh = lastSeen ? d.prepare(`${SLIM} WHERE p.saved = 1 AND p.saved_seen = ?`).all(lastSeen) : [];
    const lastRun = d.prepare("SELECT at FROM runs ORDER BY rowid DESC LIMIT 1").get()?.at || null;
    return {
      ready: true,
      stats: {
        posts: c('SELECT COUNT(*) AS n FROM posts'), accounts: c('SELECT COUNT(*) AS n FROM accounts'),
        saves: c('SELECT COUNT(*) AS n FROM posts WHERE saved = 1'), outliers: c('SELECT COUNT(*) AS n FROM posts WHERE is_outlier = 1'),
      },
      lastRun, lastSeen,
      fresh: fresh.sort((x, y) => strength(y) - strength(x) || (y.comments || 0) - (x.comments || 0)).slice(0, 24).map(slim),
      freshCount: fresh.length,
      groups,
      try: tryList(),
    };
  }, { ready: false });
}

export function swipePosts({ view = 'saves', q = '', group = '', by = '' } = {}) {
  return withDb((d) => {
    let rows;
    if (view === 'outliers') rows = d.prepare(`${SLIM} WHERE p.is_outlier = 1`).all().sort((x, y) => strength(y) - strength(x));
    else if (view === 'all') rows = d.prepare(`${SLIM} ORDER BY p.posted_at DESC`).all();
    else rows = d.prepare(`${SLIM} WHERE p.saved = 1 ORDER BY p.saved_rank, p.posted_at DESC`).all();
    if (group) rows = rows.filter((r) => r.grp === group);
    if (by) rows = rows.filter((r) => (r.saved_by || '').split(',').includes(by));
    const s = q.trim().toLowerCase();
    if (s) {
      const tags = new Map(d.prepare('SELECT code, tags FROM breakdowns').all().map((t) => [t.code, t.tags || '']));
      rows = rows.filter((r) => [r.username, r.hook, r.why, tags.get(r.code)].join(' ').toLowerCase().includes(s));
    }
    return rows.slice(0, 400).map(slim);
  }, []);
}

const jlist = (s) => { if (!s) return []; try { const v = JSON.parse(s); return Array.isArray(v) ? v.filter(Boolean) : v ? [String(v)] : []; } catch { return [s]; } };

export function swipePost(code) {
  return withDb((d) => {
    const r = d.prepare(`${SLIM} WHERE p.code = ?`).get(code);
    if (!r) return null;
    const p = d.prepare('SELECT caption, music, location, coauthors, sheet, sources FROM posts WHERE code = ?').get(code);
    const b = d.prepare('SELECT * FROM breakdowns WHERE code = ?').get(code) || {};
    const a = d.prepare('SELECT * FROM accounts WHERE username = ?').get(r.username) || {};
    const fromAccount = d.prepare(`${SLIM} WHERE p.username = ? AND p.code != ? AND p.is_outlier = 1`).all(r.username, code)
      .sort((x, y) => strength(y) - strength(x)).slice(0, 8).map(slim);
    return {
      ...slim(r),
      why: b.why || null,
      caption: p.caption, music: p.music, location: p.location, sheet: thumbUrl(p.sheet), sources: p.sources,
      breakdown: {
        level: b.level || null, by: b.analysed_by || null,
        hook: b.hook, structure: jlist(b.structure), text: b.text_pattern, layout: b.layout, fonts: b.fonts, pacing: b.pacing,
        song: b.song || p.music, ask: b.cta, why: b.why, style: b.style, tags: (b.tags || '').split(',').filter(Boolean),
      },
      account: {
        username: r.username, name: a.full_name, group: a.grp, lane: a.lane, niche: a.niche, followers: a.followers,
        perWeek: a.posts_per_week, usualViews: a.median_views, usualLikes: a.median_likes, usualComments: a.median_comments,
        baseline: a.baseline_n, share: a.outliers_share || a.outliers_share_auto, why: a.why_watch, read: a.profile_read_at,
      },
      more: fromAccount,
    };
  }, null);
}

export function swipeAccounts() {
  return withDb((d) => d.prepare(`SELECT a.*, (SELECT COUNT(*) FROM posts p WHERE p.username = a.username AND p.is_outlier = 1) AS outliers,
      (SELECT COUNT(*) FROM posts p WHERE p.username = a.username AND p.saved = 1) AS saves,
      (SELECT code FROM posts p WHERE p.username = a.username ORDER BY MAX(COALESCE(p.score,0), COALESCE(p.comment_score,0)) DESC LIMIT 1) AS thumb
      FROM accounts a WHERE a.grp IS NOT NULL ORDER BY a.followers IS NULL, a.followers DESC`).all().map((a) => ({
    username: a.username, name: a.full_name, group: a.grp, lane: a.lane, niche: a.niche, followers: a.followers, perWeek: a.posts_per_week,
    usualViews: a.median_views, usualLikes: a.median_likes, usualComments: a.median_comments, share: a.outliers_share || a.outliers_share_auto,
    why: a.why_watch, read: a.profile_read_at, outliers: a.outliers, saves: a.saves, thumb: coverUrl(a.thumb), watched: !!a.on_watchlist,
  })), []);
}

// Files in the HQ folder worth reading before writing, only the ones that exist in this HQ.
const exists = (rel) => fs.existsSync(path.join(REPO_ROOT, rel));
export const readFirst = (slug) => {
  const own = slug === HOUSE;
  const list = own
    ? ['CLAUDE.md', 'memory.md', 'docs/instagram-playbook.md', `clients/${slug}/profile.md`, `clients/${slug}/examples.md`]
    : ['CLAUDE.md', `clients/${slug}/profile.md`, `clients/${slug}/examples.md`, `clients/${slug}/design.md`, 'docs/instagram-playbook.md'];
  return list.filter(exists);
};

// "Make it like this": the brief that goes into a new Idea in the pipeline.
export function briefFor(code, clientName, clientSlug) {
  const p = swipePost(code);
  if (!p) return null;
  const b = p.breakdown;
  const when = p.posted ? new Date(p.posted.replace(' ', 'T')).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const L = [
    `Reference: ${p.url}`,
    `@${p.username} · ${p.format}${when ? ` · ${when}` : ''}${p.x ? ` · ${p.x} (vs the account's usual)` : ''}`,
    '',
    `Make it like this for ${clientName}, in their own voice. Learn the structure; never copy the words.`,
    '',
  ];
  const add = (k, v) => v && L.push(`${k}: ${v}`);
  add('Hook', b.hook);
  if (b.structure.length) { L.push('Structure:'); b.structure.forEach((s, i) => L.push(`  ${i + 1}. ${s}`)); }
  add('Text on screen', b.text); add('Layout', b.layout); add('Fonts (closest)', b.fonts); add('Pacing', b.pacing);
  add('Song on the reference', b.song); add('Ask', b.ask); add('Why it works', b.why);
  const docs = readFirst(clientSlug);
  const own = clientSlug === HOUSE;
  L.push('', `${docs.length ? `Before writing: read ${docs.join(', ')}${own ? '' : ' (the client\'s profile wins)'}. ` : ''}${own
    ? `This is for ${CONFIG.house?.name || 'our own business'}${CONFIG.niche ? ` (we work with ${CONFIG.niche})` : ''}: win more clients like them.`
    : `Follow the client's own rules${CONFIG.niche ? ` and what's normal for ${CONFIG.niche}` : ''}.`} No claims we can't back up.`);
  return { post: p, text: L.join('\n') };
}

// ---------- The two swipe files, best at the top ----------
// For my clients = accounts like your clients, posting for your clients' audience.
// For me = what to post on your own account to win more clients.
// A comment ratio only counts when the account usually gets 5+ comments (1 usual comment made a giveaway look 1,000× better).
export const cOk = (r) => (r.comments || 0) >= 25 && (r.usual_c || 0) >= 5;
const likesOf = (r) => (r.likes_hidden ? 0 : r.likes || 0);
export const SORTS = {
  top: (r) => Math.max(r.score || 0, cOk(r) ? r.comment_score || 0 : 0),
  views: (r) => r.views || 0, likes: (r) => likesOf(r), comments: (r) => r.comments || 0, shares: (r) => r.shares || 0,
  engagement: (r) => (r.views >= 1000 ? (likesOf(r) + (r.comments || 0) * 3 + (r.shares || 0) * 5) / r.views : 0),
};
// Viral hits: a post 400× or 4,000× its account's usual is luck as much as craft, so those get a tab of their own instead
// of crowding the top of Posts. A post is a viral hit when it is 20× or more its account's usual AND at least 3× that
// account's 5th-best post: far above anything the account does again and again. An account's spikes are judged together
// (351×, 249× and 86× with a 5th best of 7× are all viral hits). Accounts that hit 40–55× again and again stay in Posts.
export const WONDER_X = 20;
export function wonderTest(d, groups) {
  const by = new Map();
  for (const r of d.prepare(`SELECT p.username, p.score, p.comment_score, p.comments, a.median_comments AS usual_c FROM posts p
      JOIN accounts a ON a.username = p.username WHERE a.grp IN ${inList(groups)}`).all(...groups)) {
    by.set(r.username, [...(by.get(r.username) || []), SORTS.top(r)]);
  }
  const bar = new Map([...by].map(([u, xs]) => { const s = xs.sort((x, y) => y - x); return [u, s[Math.min(4, s.length - 1)] * 3]; }));
  return (r) => {
    const x = SORTS.top(r);
    return x >= WONDER_X && x >= (bar.get(r.username) || 0);
  };
}
const hasFit = (d) => !!d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='client_fit'").get();
const fitsOf = (d) => {
  const m = new Map();
  if (hasFit(d)) for (const f of d.prepare('SELECT username, client, why FROM client_fit').all()) m.set(f.username, [...(m.get(f.username) || []), f.client]);
  return m;
};
const firstLine = (t, n = 150) => {
  const s = String(t || '').split('\n').map((x) => x.trim()).find((x) => x.length > 2) || '';
  return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s;
};

export function swipeBoard({ file = 'clients', sort = 'top', format = '', days = 365, fit = '', group = '', saved = false, q = '', hits = '', offset = 0, limit = 60 } = {}) {
  return withDb((d) => {
    const all = fileGroups(d, file);
    const groups = group && all.includes(group) ? [group] : all;
    const since = days > 0 ? new Date(Date.now() - days * 864e5).toISOString().slice(0, 10) : '0000';
    let rows = d.prepare(`${SLIM.replace('SELECT p.code', 'SELECT p.caption, p.pinned, a.median_comments AS usual_c, p.code')} WHERE a.grp IN ${inList(groups)} AND COALESCE(p.posted_at, '9999') >= ?`).all(...groups, since);
    const fits = fitsOf(d);
    if (format) rows = rows.filter((r) => (format === 'image' ? ['image', 'post'].includes(r.format) : (r.format || '').startsWith(format)));
    if (fit) rows = rows.filter((r) => (fits.get(r.username) || []).includes(fit));
    if (saved) rows = rows.filter((r) => r.saved);
    const s = q.trim().toLowerCase();
    if (s) rows = rows.filter((r) => [r.username, r.caption, r.hook].join(' ').toLowerCase().includes(s));
    // Posts = what accounts do again and again; Viral hits = the spikes. A search or My saves shows both.
    const wonder = wonderTest(d, groups);
    for (const r of rows) r.wonder = wonder(r);
    if (hits === 'wonders') rows = rows.filter((r) => r.wonder);
    else if (!s && !saved) rows = rows.filter((r) => !r.wonder);
    const key = SORTS[sort] || SORTS.top;
    rows.sort((x, y) => key(y) - key(x) || (y.views || 0) - (x.views || 0) || (y.likes || 0) - (x.likes || 0));
    const accounts = new Set(rows.map((r) => r.username)).size;
    const lastRun = d.prepare('SELECT at FROM runs ORDER BY rowid DESC LIMIT 1').get()?.at || null;
    const pull = d.prepare("SELECT at, note FROM runs WHERE command = 'treg_pull' ORDER BY rowid DESC LIMIT 1").get();
    const pullStop = pull?.note?.startsWith('STOP: ') ? { at: pull.at, note: pull.note.slice(6) } : null;
    const page = rows.slice(offset, offset + limit).map((r, i) => ({
      ...slim(r), rank: offset + i + 1, line: firstLine(r.caption) || r.hook || '', pinned: !!r.pinned,
      cOk: cOk(r), wonder: !!r.wonder, fits: fits.get(r.username) || [], eng: r.views >= 1000 ? Math.round(SORTS.engagement(r) * 1000) / 10 : null,
    }));
    return { total: rows.length, accounts, lastRun, pullStop, posts: page };
  }, { total: 0, accounts: 0, posts: [] });
}

// The numbers at the top of the swipe file: everything in this file, all time (posts, accounts, reels, carousels,
// photos). Carousels = several pictures or videos you swipe through; photos = a single picture; viral = the posts in the
// Viral hits tab. Also this file's groups (for the group filter) and how many accounts the watchlist has.
export function swipeStats(file = 'clients') {
  return withDb((d) => {
    const groups = fileGroups(d, file);
    const rows = d.prepare(`SELECT p.username, p.format, p.score, p.comment_score, p.comments, a.median_comments AS usual_c FROM posts p
      JOIN accounts a ON a.username = p.username WHERE a.grp IN ${inList(groups)}`).all(...groups);
    const wonder = wonderTest(d, groups);
    const f = (r) => r.format || '';
    const lastRun = d.prepare('SELECT at FROM runs ORDER BY rowid DESC LIMIT 1').get()?.at || null;
    const pull = d.prepare("SELECT at, note FROM runs WHERE command = 'treg_pull' ORDER BY rowid DESC LIMIT 1").get();
    return {
      posts: rows.length, accounts: new Set(rows.map((r) => r.username)).size,
      reels: rows.filter((r) => f(r) === 'reel').length, carousels: rows.filter((r) => f(r).startsWith('carousel')).length,
      photos: rows.filter((r) => ['image', 'post'].includes(f(r))).length, viral: rows.filter(wonder).length,
      library: d.prepare('SELECT COUNT(*) AS n FROM posts').get().n, lastRun,
      file: fileKey(file), label: fileLabel(file), groups: groupsOf(d).filter((g) => g.file === fileKey(file)).map(({ id, label }) => ({ id, label })),
      watched: d.prepare("SELECT COUNT(*) AS n FROM accounts WHERE on_watchlist = 1 AND grp IN " + inList(groups)).get(...groups).n,
      watchedAll: d.prepare('SELECT COUNT(*) AS n FROM accounts WHERE on_watchlist = 1').get().n,
      pullStop: pull?.note?.startsWith('STOP: ') ? { at: pull.at, note: pull.note.slice(6).replace(/\. Got .*/, '.'), treg: /treg balance/i.test(pull.note) } : null,
    };
  }, { posts: 0, accounts: 0, reels: 0, carousels: 0, photos: 0, viral: 0, library: 0, lastRun: null, pullStop: null, empty: true,
    file: fileKey(file), label: fileLabel(file), groups: [], watched: 0, watchedAll: 0 });
}

export function swipeBoardAccounts({ file = 'clients', fit = '' } = {}) {
  return withDb((d) => {
    const groups = fileGroups(d, file);
    const fits = fitsOf(d);
    const why = new Map(hasFit(d) ? d.prepare('SELECT username, client, why FROM client_fit').all().map((f) => [`${f.username}|${f.client}`, f.why]) : []);
    const best = d.prepare(`${SLIM} WHERE p.username = ? ORDER BY MAX(COALESCE(p.score,0), CASE WHEN a.median_comments >= 5 AND p.comments >= 25 THEN COALESCE(p.comment_score,0) ELSE 0 END) DESC, p.views DESC LIMIT 4`);
    const rows = d.prepare(`SELECT a.*, (SELECT COUNT(*) FROM posts p WHERE p.username = a.username) AS n,
        (SELECT COUNT(*) FROM posts p WHERE p.username = a.username AND p.is_outlier = 1) AS outliers,
        (SELECT MAX(views) FROM posts p WHERE p.username = a.username) AS best_views
        FROM accounts a WHERE a.grp IN ${inList(groups)}`).all(...groups)
      .filter((a) => a.n > 0 && (!fit || (fits.get(a.username) || []).includes(fit)));
    return rows.map((a) => ({
      username: a.username, name: a.full_name, group: a.grp, lane: a.lane, niche: a.niche, followers: a.followers,
      posts: a.n, outliers: a.outliers, bestViews: a.best_views, usualViews: a.median_views, usualLikes: a.median_likes, usualComments: a.median_comments,
      perWeek: a.posts_per_week, fits: fits.get(a.username) || [], why: (fit && why.get(`${a.username}|${fit}`)) || a.why_watch || a.niche || '',
      top: best.all(a.username).map(slim),
    })).sort((x, y) => (y.outliers || 0) - (x.outliers || 0) || (y.bestViews || 0) - (x.bestViews || 0));
  }, []);
}
