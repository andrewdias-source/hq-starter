// Pre-flight: the posting rules as checks. Every post gets a list of { id, ok, level, label, group } shown as ticks in
// HQ's post viewer. level 'error' blocks Schedule and Post now; 'warn' is shown but never blocks; 'info' is a note.
// The owner can mark any line "It's fine" (meta.checksOk[id] = true): it then counts as passed for that post.
//
// Captions and calendar checks run instantly. Videos and slides are read from the real files with ffmpeg / Pillow in
// the background, cached by file (path + size + mtime), and the card updates live.
//
// Per-client rules come from clients/<slug>/profile.md ("- **Label:** value" lines), all optional:
//   - **Words to never use:** huge (say spacious), amazing, nestled      → banned words in captions and on-screen text
//   - **Must appear on every post:** Acme Painting Co.                    → each caption names it (" · " or ";" for several)
//   - **ManyChat:** no                                                    → captions need no comment keyword
//   - **Instagram handles:** Jane Doe @janedoe · John Roe: none            → credited names use their @handle
//   - **Sign-off:** …                                                     → never counted as a repeated caption line
// Optional files (a fresh install has none, and every check that reads them quietly does nothing):
//   swipe/looks.json (reel text looks, maxInARow), clients/<slug>/design.md ("**Never use**" colours).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getSetting, setSetting, changed, listItems } from './db.js';
import { isDataless, freeGB, THUMB_DIR } from './media.js';
import { PLATFORM, countFor } from '../src/lib/platforms.js';
import { contentRoot, clientsRoot, internalClientsRoot, internalOf } from './config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '../../..');
const run = (cmd, args, opts = {}) => new Promise((res) => {
  const p = execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 180_000, ...opts }, (err, stdout, stderr) => res({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  if (opts.input != null) { p.stdin.end(opts.input); }
});
const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// The local calendar day of a timestamp (YYYY-MM-DD) and a short label ("Dec 9").
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-CA');
const shortDay = (iso, opts = {}) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...opts }).replace(/\./g, '');
const titleOf = (i) => String(i.title || 'another post').split('·')[0].trim();

// Caption limits (Pinterest pin descriptions take 800).
const LIMIT = { ...Object.fromEntries(Object.entries(PLATFORM).map(([k, v]) => [k, v.limit])), pinterest: 800 };

// ---------- the client's profile ----------
const PLACEHOLDER = /^(|-+|n\/?a|none|unknown|tbd|\(.*\)|yes\s*\/\s*no.*)$/i;
function profileFields(slug) {
  if (!slug) return [];
  let md = '';
  try { md = fs.readFileSync(path.join(REPO, 'clients', slug, 'profile.md'), 'utf8'); } catch { return []; }
  md = md.replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  for (const line of md.split('\n')) {
    const m = line.match(/^\s*[-*]\s+\*\*(.+?)\*\*:?\s*(.*)$/);
    if (m) out.push([m[1].replace(/:\s*$/, '').trim(), m[2].trim()]);
  }
  return out;
}
const fieldOf = (fields, re) => { const f = fields.find(([l]) => re.test(l)); return f && !PLACEHOLDER.test(f[1]) ? f[1] : null; };
// "a, b (say c), d" → items, keeping commas inside parentheses with their item.
function splitList(s) {
  const out = []; let cur = ''; let depth = 0;
  for (const ch of String(s || '')) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (!depth && /[,;·]/.test(ch)) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
// "Jane Doe (studio) @janedoe · John Roe: none" → handles = [[name, @handle]], none = names checked with no account.
function parseHandles(value) {
  const out = { handles: [], none: [] };
  const NAME = "[A-Z][\\w'’.&-]*(?: [A-Z][\\w'’.&-]*)*";
  for (const seg of String(value || '').split(/\s+·\s+|;\s*/)) {
    const h = seg.trim().match(new RegExp(`^(${NAME})(?:\\s*\\([^)]*\\))?:?\\s+(@[\\w.]+)`));
    if (h) { out.handles.push([h[1], h[2].replace(/\.+$/, '')]); continue; }
    const n = seg.trim().match(new RegExp(`^(${NAME})(?:\\s*\\([^)]*\\))?:?\\s+none`, 'i'));
    if (n) out.none.push(n[1]);
  }
  return out;
}
export function profileRules(slug, client) {
  const F = profileFields(slug);
  const words = splitList(fieldOf(F, /words to (never|not|avoid)|never use|banned words/i)).map((w) => {
    const hint = (w.match(/\(([^)]*)\)/) || [])[1] || '';
    const word = w.replace(/\([^)]*\)/g, '').replace(/^["“'‘]+|["”'’]+$/g, '').trim();
    return word && { word, hint };
  }).filter(Boolean);
  const must = fieldOf(F, /must appear/i);
  const mc = fieldOf(F, /^manychat\b|comment keyword/i);
  return {
    words,
    mustAppear: must ? must.split(/\s+·\s+|;\s*/).map((x) => x.replace(/\s*\([^)]*\)/g, '').replace(/^["“]+|["”]+$/g, '').trim()).filter(Boolean) : [],
    manychat: client?.manychat === false || /^(no|none|off)\b/i.test(mc || '') ? false : /^(yes|on)\b/i.test(mc || '') ? true : null,
    handles: parseHandles(fieldOf(F, /\bhandles\b/i)),
    signoff: fieldOf(F, /sign-?off/i) || '',
  };
}

// ---------- optional per-client files ----------
// The client's reel text look: the newest reel look in swipe/looks.json that lists the client (without "until") and
// carries a "check" { colour, textEndMax, onCut }.
function reelLook(slug) {
  const L = readJSON(path.join(REPO, 'swipe/looks.json'))?.looks || [];
  try {
    return L.filter((l) => l.kind === 'reel' && l.check?.colour)
      .map((l) => ({ ...l, mine: (l.clients || []).find((c) => c.slug === slug && !c.until) }))
      .filter((l) => l.mine).sort((a, b) => String(b.mine.since || '').localeCompare(String(a.mine.since || '')))[0] || null;
  } catch { return null; }
}
// Colours a client never uses: the hex codes on the "**Never use**" line of clients/<slug>/design.md.
function bannedColours(slug) {
  try {
    const md = fs.readFileSync(path.join(REPO, 'clients', slug, 'design.md'), 'utf8');
    const line = md.split('\n').find((l) => /\*\*Never use[^*]*\*\*/i.test(l));
    return line ? [...new Set((line.match(/#[0-9A-F]{6}\b/gi) || []).map((h) => h.toUpperCase()))] : [];
  } catch { return []; }
}

// ---------- the client's content folder (config.js) ----------
// <content root>/<Clients>/<Client name>/01 Weekly/…; posts not ready yet sit in the same place under the internal
// (not shared) folder, and ended weeks move to "01 Weekly/Past weeks/" (weekfolders.js).
const WEEKLY = '01 Weekly';
const PAST = 'Past weeks';
function clientFolder(slug, client) {
  if (!slug) return null;
  let dirs = []; try { dirs = fs.readdirSync(clientsRoot()).filter((d) => !d.startsWith('.')); } catch { return null; }
  const name = String(client?.name || '').toLowerCase();
  const s = String(slug).toLowerCase();
  const last = s.split('-').at(-1);
  const hit = (name && dirs.find((d) => d.toLowerCase() === name)) || dirs.find((d) => d.toLowerCase().replace(/\s+/g, '-') === s)
    || dirs.find((d) => last && last.length > 2 && d.toLowerCase().includes(last));
  return hit ? path.join(clientsRoot(), hit) : null;
}
// The shared ↔ internal twin of a path, either way.
function twinOf(abs) {
  const SH = clientsRoot() + path.sep; const INT = internalClientsRoot() + path.sep;
  if (abs.startsWith(INT)) return SH + abs.slice(INT.length);
  return (abs.startsWith(SH) && internalOf(abs)) || abs;
}
// A path as cards store it (absolute, relative to the content root, or "01 Weekly/…" from the client's folder) →
// the file as it is now, wherever HQ moved it (internal ↔ shared, this week ↔ Past weeks).
function contentFind(p, folder) {
  if (typeof p !== 'string' || !p) return null;
  let abs = p;
  if (p.startsWith(`${WEEKLY}/`)) { if (!folder) return null; abs = path.join(folder, p); }
  else if (!p.startsWith('/')) abs = path.join(contentRoot(), p);
  const W = `/${WEEKLY}/`; const P = `/${WEEKLY}/${PAST}/`;
  const cands = [abs, twinOf(abs)].flatMap((a) => [a, a.includes(P) ? a.replace(P, W) : a.replace(W, P)]);
  return cands.find((c) => { try { return fs.existsSync(c); } catch { return false; } }) || null;
}
// A reel's copy in the client's folder when the card has no meta.driveFile: a video in 01 Weekly (Past weeks and the
// internal mirror too) the same size as the card's, else one named for its post day ("Dec2.mp4", "Dec2/…").
function folderVideoFor(item, v, folder) {
  const weekly = path.join(folder, WEEKLY);
  const dirs = [weekly, twinOf(weekly)];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = item.scheduled_at || item.published_at ? dayOf(item.scheduled_at || item.published_at) : null;
  const label = day ? `${MON[+day.slice(5, 7) - 1]}${+day.slice(8)}`.toLowerCase() : null;
  let size = 0; try { size = fs.statSync(v.path).size; } catch {}
  const vids = [];
  const walk = (d, depth, dayDir) => {
    let names = []; try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) {
      const full = path.join(d, n); let st; try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) { if (depth < 3 && !/^_removed$/i.test(n)) walk(full, depth + 1, dayDir || (label && n.toLowerCase().replace(/\s/g, '') === label)); }
      else if (/\.(mp4|mov)$/i.test(n)) vids.push({ full, size: st.size, named: dayDir || (label && n.toLowerCase().replace(/\s/g, '').startsWith(label)) });
    }
  };
  [...new Set(dirs)].forEach((d) => walk(d, 0, false));
  return vids.find((x) => size && x.size === size)?.full || vids.find((x) => x.named)?.full || null;
}

// ---------- slide pages ----------
// Each slide HQ can edit has its page at <slide folder>/_pages/<name>.html (the carousel renderer writes it).
const pageOf = (m) => path.join(path.dirname(m.path), '_pages', `${path.parse(m.name || path.basename(m.path)).name}.html`);
const readPage = (m) => { try { return fs.readFileSync(pageOf(m), 'utf8'); } catch { return null; } };
const pageBody = (html) => html.split('<body>').slice(1).join('<body>') || html;
// The photos a carousel's slide pages draw (src="photos/X.jpg"), by slide. Slide names are "1.png", "1 option B (…).png",
// "00a cover option A (…).png". The end slide (the highest number, with its options) is left out of reuse checks (end: true).
function pagePhotos(item) {
  const imgs = (item.media || []).filter((x) => x.type === 'image' && x.path);
  const numOf = (m) => { const n = path.parse(m.name || path.basename(m.path)).name; return /cover/i.test(n) || /^00/.test(n) ? 1 : parseInt(n, 10) || 0; };
  const last = Math.max(0, ...imgs.map(numOf));
  const out = [];
  for (const m of imgs) {
    const name = path.parse(m.name || path.basename(m.path)).name;
    const dir = path.join(path.dirname(m.path), '_pages');
    const html = readPage(m); if (html == null) continue;
    const num = numOf(m);
    for (const s of html.matchAll(/(?:src=["']|url\(["']?)([^"')]+\.(?:jpe?g|png|webp))/gi)) {
      const p = path.resolve(dir, decodeURIComponent(s[1]));
      // A blurred copy behind a text card is a texture, not the photo.
      const css = s[0].startsWith('url') ? html.slice(html.lastIndexOf('{', s.index), html.indexOf('}', s.index)) : html.slice(html.lastIndexOf('<', s.index), html.indexOf('>', s.index));
      if (fs.existsSync(p)) out.push({ slide: num || name, cover: num === 1, end: last > 1 && num === last, option: /option/i.test(name), name, blur: /blur\(/.test(css), file: p });
    }
  }
  return out;
}

// Already out: published, or still 'scheduled'/'approved' on a day before today (posted by hand without the stage
// moving). Caption style rules skip these, so a post is judged by the rules of its day.
function wentOut(item) {
  if (['published', 'publishing'].includes(item.stage)) return true;
  return ['scheduled', 'approved'].includes(item.stage) && !!item.scheduled_at
    && Date.parse(dayOf(item.scheduled_at)) < Date.parse(dayOf(new Date().toISOString()));
}

// ---------- captions (instant) ----------
// A comment keyword: Comment "WORD" or Comment WORD (capitals).
const KEYWORD = /\b(?:[Cc]omment|COMMENT)\s+(?:["“'‘]([^"”'’\n]{2,30})["”'’]|([A-Z0-9][A-Z0-9-]+)\b)/;
// Credit lines: "Photos by Jane Doe", "Featuring Jane Doe & John Roe – Studio".
const CREDIT = /^(?:credits?:?|featuring|feat\.|ft\.|photos? by|photography by|videos? by|filmed by|shot by|edited by|styled by|music by|in collaboration with|collab with|thanks to|shout ?out to)\s+/i;
const credits = (t) => t.split('\n').filter((l) => CREDIT.test(l.trim()));
function captionChecks(item, client, rules) {
  const out = [];
  const add = (id, ok, level, label) => out.push({ id, ok: !!ok, level, label, group: 'caption' });
  if (item.kind === 'story') return out;
  // A client who reads the caption from a shared Caption doc (meta.captionDoc): the doc must match the card.
  const cd = item.meta?.captionDoc;
  if (cd?.url) add('caption-doc', (cd.caption || '').trim() === (item.caption || '').trim(), 'warn',
    (cd.caption || '').trim() === (item.caption || '').trim() ? 'Caption doc matches' : `Caption changed since the client's Caption doc was made: update ${cd.url}`);
  const hasVideo = (item.media || []).some((m) => m.type === 'video');
  // YouTube takes video only. X takes 4 images: a carousel that needs every slide sets meta.xImages = "none" and skips X.
  const plats = (client?.platforms?.length ? client.platforms : ['instagram']).filter((p) => (p !== 'youtube' || hasVideo) && (p !== 'x' || item.meta?.xImages !== 'none'));
  const cap = (p) => item.captions?.[p] || (p === 'instagram' ? item.caption : '') || '';
  const label = (p) => PLATFORM[p]?.label || p;
  const missing = plats.filter((p) => !cap(p).trim());
  add('cap-missing', !missing.length, 'error', missing.length ? `No caption for ${missing.map(label).join(', ')}` : 'Every platform has a caption');
  const over = plats.filter((p) => cap(p) && LIMIT[p] && countFor(p, cap(p)) > LIMIT[p]);
  add('cap-limit', !over.length, 'error', over.length ? over.map((p) => `${label(p)} caption is ${countFor(p, cap(p))}/${LIMIT[p]}`).join(' · ') : 'Captions fit every limit');

  // The profile's "Must appear on every post" text, in every caption.
  for (const need of rules.mustAppear) {
    const re = new RegExp(esc(need).replace(/\s+/g, '\\s+'), 'i');
    const no = plats.filter((p) => cap(p) && !re.test(cap(p)));
    add(`must-appear:${need.toLowerCase().slice(0, 40)}`, !no.length, 'error', no.length ? `"${need}" isn't on ${no.map(label).join(', ')} (profile: must appear on every post)` : `"${need}" on every caption`);
  }
  // The profile's "Words to never use", in captions and on-screen text.
  if (rules.words.length) {
    const onScreen = JSON.stringify(item.meta?.onScreen || '');
    const bad = [];
    for (const { word, hint } of rules.words) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(word)}(?![\\p{L}\\p{N}])`, 'iu');
      const where = [...plats.filter((p) => re.test(cap(p))).map(label), ...(re.test(onScreen) ? ['on-screen text'] : [])];
      if (where.length) bad.push(`"${word}"${hint ? ` (${hint})` : ''} on ${where.join(', ')}`);
    }
    add('words', !bad.length, 'error', bad.length ? `Word this client never uses: ${bad.join(' · ')}` : 'No banned words');
  }

  // Comment keyword: in the first two blocks of the Instagram caption, where people see it before "more".
  const ig = cap('instagram');
  const blocks = ig.split(/\n\s*\n/);
  const kwAt = blocks.findIndex((b) => KEYWORD.test(b));
  if (rules.manychat === false) {
    if (kwAt >= 0 && !wentOut(item)) add('keyword', false, 'warn', 'The caption asks for a comment keyword, but this client has no comment automation (profile: ManyChat: no)');
  } else {
    if (kwAt >= 0) add('keyword', kwAt <= 1, 'warn', kwAt <= 1 ? 'Keyword near the top' : 'The comment keyword is low in the Instagram caption (put it in line 1 or 2)');
    // A card that names its keyword (meta.keyword) carries it in the Instagram caption.
    const want = String(item.meta?.keyword || '').trim();
    if (want && ig.trim()) {
      const has = new RegExp(`\\bcomment\\s+["“'‘]?${esc(want)}\\b`, 'i').test(ig);
      add('keyword-missing', has, 'error', has ? `Has its comment keyword (${want})` : `No "Comment ${want}" in the Instagram caption (meta.keyword)`);
    }
  }

  // Credits: once Instagram uses @handles, Threads and TikTok do too. Threads uses the same handles as Instagram;
  // TikTok handles can differ, so TikTok passes once any @handle line is in its caption.
  const tagged = (p, t) => p === 'tiktok' ? t.split('\n').some((l) => /(^|\s)@[\w.]+/.test(l) && !/^#/.test(l.trim())) : credits(t).some((l) => l.includes('@'));
  if (credits(ig).some((l) => l.includes('@'))) {
    const names = ['threads', 'tiktok'].filter((p) => plats.includes(p) && credits(cap(p)).length && !tagged(p, cap(p)));
    add('handles', !names.length, 'warn', names.length ? `Credits use names, not @handles, on ${names.map(label).join(', ')}` : 'Credits use @handles');
  }
  // Every person credited on Instagram and Threads is tagged by @handle when the profile's "Instagram handles" line has
  // one. A name the line marks "none" was checked and has no account. Text after " – " or " | " names a company.
  const known = rules.handles;
  const swap = []; const lookup = new Set();
  for (const p of ['instagram', 'threads'].filter((x) => plats.includes(x))) {
    for (const l of credits(cap(p))) {
      const who = l.trim().replace(CREDIT, '').split(/\s+[–|-]\s+/)[0];
      for (const n of who.split(/\s*(?:&|,|\band\b)\s*/).map((x) => x.trim()).filter(Boolean)) {
        if (n.startsWith('@') || !/^[A-Z]/.test(n)) continue;
        const h = known.handles.find(([k]) => k === n);
        if (h) swap.push(`${n} → ${h[1]} on ${label(p)}`);
        else if (!known.none.includes(n)) lookup.add(n);
      }
    }
  }
  if (swap.length || lookup.size || known.handles.length) {
    const credOk = !swap.length && !lookup.size;
    add('handles-known', credOk, swap.length ? 'error' : 'warn', credOk ? 'Every credited person is tagged (or checked: no Instagram)'
      : [swap.length && `Use the handle: ${swap.join(' · ')}`, lookup.size && `Look up on Instagram, then add to the profile's "Instagram handles" line: ${[...lookup].join(', ')}`].filter(Boolean).join(' · '));
  }
  return out;
}

// ---------- repeats across the client's recent posts (instant) ----------
// Caption lines repeated from the client's posts of the last 14 days. Credit, keyword, contact, sign-off and required
// lines are meant to repeat; the hook and the body are not.
function captionRepeatCheck(item, client, rules) {
  if (client?.house) return [];
  const ig = (i) => String(i.captions?.instagram || i.caption || i.captions?.facebook || '');
  const norm = (l) => l.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const fixed = [...rules.mustAppear, ...rules.signoff.split(/\s*[·|]\s*/)].map(norm).filter((x) => x.length > 3);
  const SKIP = /^(comment |📞|📍|🔗|📧|✉️|☎️|@|#|dm me|link in bio)|https?:\/\/|email anytime|call or text|book (a|your) /i;
  const lines = (i) => ig(i).split('\n').map((l) => l.trim()).filter((l) => l.length > 20 && !SKIP.test(l) && !CREDIT.test(l)).map(norm)
    .filter((l) => l.split(' ').length >= 4 && !fixed.some((f) => l.includes(f)));
  const mine = lines(item); if (!mine.length) return [];
  const when = Date.parse(item.scheduled_at || item.published_at || '') || Date.now();
  const hits = [];
  for (const o of listItems()) {
    if (o.client !== item.client || o.id === item.id || !['published', 'publishing', 'scheduled', 'approved'].includes(o.stage)) continue;
    const t = Date.parse(o.scheduled_at || o.published_at || '') || 0;
    if (t >= when || when - t > 14 * 864e5) continue;
    const theirs = new Set(lines(o)); const same = mine.filter((l) => theirs.has(l));
    if (same.length) hits.push(`${same.length} line${same.length > 1 ? 's' : ''} from “${titleOf(o)}” (${shortDay(t)})`);
  }
  return [{ id: 'caption-repeat', ok: !hits.length, level: 'error', group: 'caption', label: hits.length ? `Caption repeats ${hits.join(' · ')}: write a new hook and body` : 'Caption lines not repeated from the last 14 days' }];
}
// The same on-screen words (meta.onScreen) as another reel or carousel of the client within 14 days. Four words at
// least, so a short label the client wears on every post doesn't count as a repeated idea.
function recentRepeatCheck(item, client) {
  if (!['reel', 'carousel'].includes(item.kind) || client?.house) return [];
  const when = Date.parse(item.scheduled_at || item.published_at || '') || Date.now();
  const raw = (i) => { const o = i.meta?.onScreen; return typeof o === 'string' ? o : Array.isArray(o?.lines) ? o.lines.join(' ') : ''; };
  const words = (i) => raw(i).replace(/^["“]|\(.*$/s, '').split(/["”]/)[0].trim().toLowerCase().slice(0, 40);
  const mine = words(item);
  if (mine.split(/\s+/).filter(Boolean).length < 4) return [];
  const hit = listItems().find((i) => i.client === item.client && i.id !== item.id && i.kind === item.kind
    && ['published', 'publishing', 'scheduled', 'approved', 'review'].includes(i.stage)
    && Math.abs(when - (Date.parse(i.scheduled_at || i.published_at || '') || 0)) < 14 * 864e5 && words(i) === mine);
  if (!hit) return [];
  return [{ id: 'recent-repeat', ok: false, level: 'error', group: 'video', label: `Same on-screen words as “${titleOf(hit)}” (${shortDay(hit.scheduled_at || hit.published_at)}): pick a different idea` }];
}

// ---------- the song (instant, from meta.music) ----------
// A reel doesn't reuse a song from the client's last 5 reels or the last 14 days. meta.musicOk (the owner's own pick)
// passes. Only runs for clients whose reels record their song.
const songKey = (s) => {
  const t = String(s || '').toLowerCase().replace(/,? from \d.*$|:.*$/, '').trim();
  const m = t.match(/^(.+?)\s*\((.+?)\)/);
  return m ? { title: m[1].trim(), artist: m[2].trim() } : { title: t.split(',')[0].trim(), artist: null };
};
const sameSong = (a, b) => a.title && a.title === b.title && (!a.artist || !b.artist || a.artist === b.artist);
function musicChecks(item, client) {
  if (item.kind !== 'reel' || client?.house) return [];
  const song = item.meta?.music;
  const reels = listItems().filter((i) => i.client === item.client && i.id !== item.id && i.kind === 'reel');
  if (!song) return reels.some((i) => i.meta?.music) ? [{ id: 'song', ok: false, level: 'warn', group: 'video', label: 'No song recorded on this card (meta.music): the reuse check can\'t run' }] : [];
  if (item.meta?.musicOk) return [];
  const me = songKey(song); const when = item.scheduled_at || item.published_at || '9999';
  const went = reels.filter((i) => (['published', 'publishing', 'scheduled', 'approved'].includes(i.stage) || (i.stage === 'review' && (i.scheduled_at || '') < new Date().toISOString()))
    && (i.published_at || i.scheduled_at || '') < when)
    .sort((a, b) => String(b.published_at || b.scheduled_at || '').localeCompare(String(a.published_at || a.scheduled_at || '')));
  const since = new Date(Date.parse(when === '9999' ? new Date().toISOString() : when) - 14 * 864e5).toISOString();
  const inWindow = (i, k) => k < 5 || (i.published_at || i.scheduled_at || '') >= since;
  const blind = went.filter((i, k) => inWindow(i, k) && !i.meta?.music);
  const recent = went.filter((i) => i.meta?.music).find((i, k) => inWindow(i, k) && sameSong(me, songKey(i.meta.music)));
  const day = (i) => shortDay(i.published_at || i.scheduled_at);
  const out = [{ id: 'song', ok: !recent, level: 'error', group: 'video',
    label: recent ? `${song} was used on ${titleOf(recent)} (${day(recent)}): in the last 14 days or 5 reels, pick a new song` : 'A song not used lately' }];
  if (blind.length) out.push({ id: 'song-blind', ok: false, level: 'warn', group: 'video',
    label: `${blind.length} recent reel${blind.length > 1 ? 's have' : ' has'} no song recorded (${blind.map(day).join(', ')}): look ${blind.length > 1 ? 'them' : 'it'} up and fill meta.music` });
  return out;
}
// A reel that remakes a post (meta.remakeOf, or a swipe-file ref in meta.swipe.refs) copies that post's sound and its
// on-screen font. The builder records the ref's sound (meta.refAudio) and font (meta.refFont); the card's song
// (meta.music) and font (meta.font) must match. meta.remakeText 'client-look': the remake keeps the ref's sound but wears
// the client's own text look, so only the sound is compared.
function remakeChecks(item) {
  const m = item.meta || {};
  const swipeRef = m.swipe?.refs?.[0];
  const remakeOf = m.remakeOf || (swipeRef ? (swipeRef.url || swipeRef.code || 'the swipe-file ref') : null);
  if (item.kind !== 'reel' || !remakeOf) return [];
  const same = (a, b) => String(a || '').toLowerCase().replace(/\W+/g, ' ').trim() === String(b || '').toLowerCase().replace(/\W+/g, ' ').trim();
  if (m.remakeText === 'client-look') {
    if (!m.refAudio) return [{ id: 'remake-ref', ok: false, level: 'error', group: 'video', label: `Remake of ${remakeOf}: record its sound (meta.refAudio) from the post itself` }];
    const songOk = same(m.music, m.refAudio);
    return [{ id: 'remake-song', ok: songOk, level: 'error', group: 'video', label: songOk ? `Same sound as the post it remakes (${m.refAudio})` : `Remake uses "${m.music || 'no song'}", but the post it remakes uses "${m.refAudio}"` }];
  }
  if (!m.refAudio || !m.refFont) return [{ id: 'remake-ref', ok: false, level: 'error', group: 'video', label: `Remake of ${remakeOf}: record its sound (meta.refAudio) and on-screen font (meta.refFont) from the post itself` }];
  const songOk = same(m.music, m.refAudio); const fontOk = same(m.font, m.refFont);
  return [
    { id: 'remake-song', ok: songOk, level: 'error', group: 'video', label: songOk ? `Same sound as the post it remakes (${m.refAudio})` : `Remake uses "${m.music || 'no song'}", but the post it remakes uses "${m.refAudio}"` },
    { id: 'remake-font', ok: fontOk, level: 'error', group: 'video', label: fontOk ? `Same on-screen font as the post it remakes (${m.refFont})` : `Remake's text is in "${m.font || 'no font recorded'}", but the post it remakes uses "${m.refFont}"` },
  ];
}
// A look whose client entry in swipe/looks.json has "maxInARow" isn't worn on more reels in a row than that.
function lookRepeatChecks(item, client) {
  if (item.kind !== 'reel' || client?.house) return [];
  const L = readJSON(path.join(REPO, 'swipe/looks.json'))?.looks;
  if (!Array.isArray(L)) return [];
  const capOf = (id) => (L.find((l) => l.id === id)?.clients || []).find((c) => c.slug === item.client && !c.until)?.maxInARow;
  const look = item.meta?.look; const cap = look && capOf(look);
  if (!cap) return [];
  const when = item.scheduled_at || item.published_at || '9999';
  const before = listItems().filter((i) => i.client === item.client && i.id !== item.id && i.kind === 'reel'
    && ['published', 'publishing', 'scheduled', 'approved'].includes(i.stage) && (i.published_at || i.scheduled_at || '') < when)
    .sort((a, b) => String(b.published_at || b.scheduled_at || '').localeCompare(String(a.published_at || a.scheduled_at || '')));
  let n = 0; for (const i of before) { if (i.meta?.look === look) n++; else break; }
  const name = L.find((l) => l.id === look)?.name || look;
  return [{ id: 'look-repeat', ok: n < cap, level: 'warn', group: 'video',
    label: n < cap ? `Look not over-used (${n} reel${n === 1 ? '' : 's'} in a row before this one)`
      : `${n} reels in a row already wore "${name}": make this one from a swipe-file ref so it doesn't look the same as usual` }];
}

// ---------- reels: read the exported video ----------
export async function analyzeVideo(file) {
  // One pass, small frames: scene cuts (select scene) and how much each frame changed from the last (YDIF).
  // A slowed clip repeats frames: many frames with no change (YDIF≈0) between moving ones.
  // A third output streams every frame as 64×112 grey to stdout, for the hidden-flash test below (blips).
  const v = await new Promise((res) => execFile('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-hwaccel', 'videotoolbox', '-i', file, '-an', '-filter_complex',
    '[0:v]scale=240:-2,split=3[a][b][c];[a]select=\'gt(scene,0.30)\',showinfo[sa];[b]signalstats,metadata=print:key=lavfi.signalstats.YDIF[sb];[c]scale=64:112:flags=area,format=gray[sc]',
    '-map', '[sa]', '-f', 'null', '-', '-map', '[sb]', '-f', 'null', '-', '-map', '[sc]', '-f', 'rawvideo', 'pipe:1'],
  { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 300_000 }, (err, stdout, stderr) => res({ raw: stdout || Buffer.alloc(0), stderr: String(stderr || '') })));
  // filter indices: 0 scale, 1 split, 2 select, 3 showinfo, 4 signalstats, 5 metadata (6 scale, 7 format: the grey frames)
  const cuts = [...v.stderr.matchAll(/\[Parsed_showinfo_3[^\]]*\][^\n]*pts_time:([\d.]+)/g)].map((x) => +x[1]);
  const ydif = []; let t = null;
  for (const line of v.stderr.split('\n')) {
    if (!line.includes('Parsed_metadata_5')) continue;
    const pt = line.match(/pts_time:([\d.]+)/); if (pt) { t = +pt[1]; continue; }
    const y = line.match(/YDIF=([\d.]+)/); if (y && t != null) ydif.push([+t.toFixed(3), +(+y[1]).toFixed(2)]);
  }
  const dur = +(v.stderr.match(/Duration: (\d+):(\d+):([\d.]+)/) || []).slice(1).reduce((a, x, i) => a + x * [3600, 60, 1][i], 0) || 0;
  // Audio loudness every 0.25 s, for fades, silent tails and level.
  const a = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'aresample=48000,asetnsamples=n=12000,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level', '-f', 'null', '-']);
  const rms = [...a.stderr.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((x) => (x[1] === '-inf' ? -120 : +x[1]));
  const hasAudio = /Stream #\d+:\d+[^\n]*Audio/.test(a.stderr);
  return { dur, cuts, ydif, rms, hasAudio, blips: findBlips(v.raw, ydif, dur), v: 3 };
}

// Hidden flashes: a frame (up to 0.2 s of frames) from another shot that scene>0.30 misses because both shots share
// the same tones. On the 64×112 grey frames: a jump into the flash and a jump out of it (each ≥ max(6, 4× the reel's
// median change), the frames around them calm, ≤ half the smaller jump). A light-leak or dissolve frame is a blend of
// the shots on either side, so in + out ≈ the change from the frame before to the frame after (ratio ≈ 1.0); a frame
// from another shot adds up to more. Each blip is [time, frames, ratio]; ratio ≥ 1.3 is a flash (reelChecks). Camera
// moves are runs of jumps with no calm frames, so they are not blips. A 3-frame flash between very different shots
// scores lower: the scene cuts catch that one.
const BLIP_W = 64; const BLIP_H = 112;
function findBlips(raw, ydif, dur) {
  const size = BLIP_W * BLIP_H; const n = Math.floor(raw.length / size);
  if (n < 4) return [];
  const diff = (i, j) => { let s = 0; const a = i * size; const b = j * size; for (let p = 0; p < size; p++) s += Math.abs(raw[a + p] - raw[b + p]); return s / size; };
  const d = Array.from({ length: n - 1 }, (_, k) => diff(k, k + 1));   // d[k]: frame k → k+1
  const med = [...d].sort((x, y) => x - y)[Math.floor(d.length / 2)];
  const jump = Math.max(6, 4 * med);
  const fps = dur ? n / dur : 30; const most = Math.max(1, Math.floor(0.2 * fps));
  const at = (k) => (ydif.length === n ? ydif[k][0] : +(k / fps).toFixed(3));
  const out = [];
  for (let a = 1; a < n - 1; a++) {                                    // a: first flash frame (d[a-1] jumps into it)
    if (d[a - 1] < jump) continue;
    for (let b = a; b < Math.min(a + most, n - 1); b++) {               // b: last flash frame (d[b] jumps out of it)
      if (d[b] < jump) continue;
      const lo = Math.min(d[a - 1], d[b]);
      const calm = Math.max(a >= 2 ? d[a - 2] : 0, b + 1 < d.length ? d[b + 1] : 0, ...d.slice(a, b));
      if (calm > 0.5 * lo) break;
      out.push([at(a), b - a + 1, +((d[a - 1] + d[b]) / Math.max(diff(a - 1, b + 1), 0.5)).toFixed(2)]);
      break;
    }
  }
  return out;
}

// Frame brightness and on-screen text colours (server/textcheck.py), cached by file and colours.
export async function analyzeFrames(file, colours) {
  const r = await run('python3', [path.join(HERE, 'textcheck.py')], { input: JSON.stringify({ file, colours }), timeout: 300_000 });
  try { const d = JSON.parse(r.stdout); return d.error ? null : d; } catch { return null; }
}

// 64-bit difference hashes of 3 frames per shot (at 20%, 50%, 80%), to spot the same footage used twice.
// Same footage scores 10 or less; different shots of one place 14 or more.
const runBuf = (cmd, args) => new Promise((res) => execFile(cmd, args, { encoding: 'buffer', maxBuffer: 1 << 20, timeout: 60_000 }, (err, stdout) => res(err ? null : stdout)));
const SAME_SHOT = 10;
export async function shotHashes(file, r) {
  const edges = [0, ...r.cuts.filter((t) => t > 0.05 && t < r.dur - 0.05), r.dur];
  const frame = async (t) => {
    const px = await runBuf('ffmpeg', ['-nostdin', '-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-']);
    if (!px || px.length < 72) return null;
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += px[y * 9 + x] < px[y * 9 + x + 1] ? '1' : '0';
    return BigInt('0b' + bits).toString(16).padStart(16, '0');
  };
  const out = [];
  for (let k = 1; k < edges.length; k++) {
    const a = edges[k - 1]; const len = edges[k] - a;
    out.push((await Promise.all([0.2, 0.5, 0.8].map((f) => frame(a + len * f)))).filter(Boolean));
  }
  return out;
}
const hamming = (a, b) => { let n = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } } return n; };
// Closest two frames of two shots (64 when either has none).
const shotDist = (A, B) => Math.min(64, ...(A || []).flatMap((x) => (B || []).map((y) => hamming(x, y))));

// Read from the exported frames (r.frames, server/textcheck.py).
function frameChecks(item, client, r, add) {
  const F = r.frames; const fps = F.fps || 4;
  const edges = [0, ...r.cuts.filter((t) => t > 0.05 && t < r.dur - 0.05), r.dur];
  const firstCut = edges[1] ?? r.dur;
  // A colour counts as on-screen text only when it sits still in one place from the first second and outlives the first
  // shot: footage that shares the colour moves or ends with its shot.
  const textOf = (k) => { const c = F.colours?.[k]; return c && c.end != null && c.end >= Math.min(firstCut + 0.25, 2) ? c : null; };
  // A remake keeps its reference's words and look, so the client's own look doesn't apply to it: a card with swipe refs,
  // a remake of a past post (meta.remakeOf, unless remakeText is 'client-look'), or a talking reel.
  const remake = !!(item.meta?.swipe?.refs?.length || (item.meta?.remakeOf && item.meta?.remakeText !== 'client-look') || /talking/i.test(item.title || ''));
  // 1. The client's text look (swipe/looks.json): its colour is on screen from the start. Only for reels dated on or
  //    after the day the client took the look (look.mine.since), and only on the look's card formats when it lists some.
  const look = F.look && reelLook(item.client);
  const when = item.scheduled_at || item.published_at || item.created_at;
  const day = when ? dayOf(when) : '';
  const forFormat = !look?.mine?.formats || look.mine.formats.includes(item.meta?.format);
  const who = client?.name || 'this client';
  if (look && look.id === F.look && !remake && forFormat && (!day || day >= String(look.mine.since || ''))) {
    const t = textOf('look');
    add('text-look', !!t, 'error', t ? `${look.name}: on screen from the start` : `No ${look.check.colour} text at the start: ${who}'s reels use "${look.name}" (swipe/looks.json)`);
    if (t && look.check.textEndMax) {
      // endExact/onCut come from a full-frame-rate read around the end (textcheck.py refine()); t.end is the 4 fps guess.
      const end = t.endExact ?? t.end;
      add('text-length', end <= look.check.textEndMax, 'error', end <= look.check.textEndMax ? `On-screen text on the opening only (to ${end.toFixed(2)} s in the file)`
        : `On-screen text runs to ${end.toFixed(1)} s${end >= r.dur - 0.5 ? ' (the whole reel)' : ''}: end it on a cut in the opening shots`);
      if (look.check.onCut && end <= look.check.textEndMax) {
        const onCut = t.onCut ?? edges.slice(1, -1).some((c) => c > end - 0.3 - 1 / fps && c < end + 0.3);
        const off = t.cutAt != null ? Math.round(Math.abs(end - t.cutAt) * 30) : null;
        add('text-cut', onCut, 'warn', onCut ? 'Text ends on a cut' : `Text ends at ${end.toFixed(2)} s${off ? `, ${off} frame${off > 1 ? 's' : ''} ${end > t.cutAt ? 'after' : 'before'} the cut at ${t.cutAt.toFixed(2)} s` : ', mid-shot'}: end it on the cut`);
      }
      const te = item.meta?.textEnd;
      if (te != null && Math.abs(+te - end) > 0.5) add('text-end-meta', false, 'warn', `meta.textEnd says ${(+te).toFixed(2)} s but the file shows text to ${end.toFixed(2)} s: re-export or fix the card`);
    }
  }
  // 2. Colours the client never uses (design.md "Never use").
  const banned = Object.keys(F.colours || {}).filter((k) => k.startsWith('#') && textOf(k));
  if (Object.keys(F.colours || {}).some((k) => k.startsWith('#'))) {
    add('colour-banned', !banned.length, 'error', banned.length ? `On-screen text in ${banned.join(', ')}: ${who} never uses it (design.md "Never use")` : 'No banned colours on screen');
  }
}

function reelChecks(item, client, r) {
  const out = [];
  // meta.ownerOk = { <check id>: "their words, date" }: the owner made this choice on purpose. The check stays visible
  // as a note, never a block.
  const okd = item.meta?.ownerOk || {};
  const add = (id, ok, level, label) => out.push(okd[id] && !ok
    ? { id, ok: false, level: 'warn', label: `${label} (the owner's choice: ${okd[id]})`, group: 'video' }
    : { id, ok: !!ok, level, label, group: 'video' });
  const v = (item.media || []).find((m) => m.type === 'video');
  if (!v) return out;
  const talking = !!client?.house; // the house account's own reels are often someone talking: different pacing, no fade rule
  if (v.w && v.h) {
    add('size', Math.min(v.w, v.h) >= 1080 && Math.abs(v.w / v.h - 9 / 16) < 0.03, 'error', Math.min(v.w, v.h) >= 1080 ? (Math.abs(v.w / v.h - 9 / 16) < 0.03 ? `${v.h >= 3840 ? '4K' : v.h >= 2560 ? '2K' : '1080p'} vertical` : 'Not 9:16 vertical') : `Only ${v.w}×${v.h} (needs 1080×1920 or more)`);
  }
  // Licensed songs on Instagram run 60 s at most: a reel with a recorded song (meta.music) longer than that is blocked.
  const d = v.duration || r?.dur || 0;
  if (d) {
    const licensed = !!item.meta?.music && !talking;
    add('length', d <= 60, licensed ? 'error' : 'warn', d <= 60 ? `${d.toFixed(1)} s` : `${d.toFixed(1)} s: ${licensed ? 'licensed songs need 60 s or less' : 'over 60 s (licensed songs stop at 60 s)'}`);
  }
  if (!r) return out;
  // Shots between scene cuts. A shot under 0.2 s is a flash; under 0.75 s is a quick cut.
  const edges = [0, ...r.cuts.filter((t) => t > 0.05 && t < r.dur - 0.05), r.dur];
  const shots = edges.slice(1).map((t, i) => ({ at: edges[i], len: t - edges[i] }));
  // A hidden flash (r.blips, ratio ≥ 1.3: findBlips) is one the scene cuts missed between two same-tone shots.
  const hidden = talking ? [] : (r.blips || []).filter(([t, , ratio]) => ratio >= 1.3 && !shots.some((s) => s.len < 0.2 && Math.abs(s.at - t) < 0.25)).map(([t]) => t);
  if (!talking && (shots.length > 2 || hidden.length)) {
    const flashes = [...shots.slice(0, -1).filter((s) => s.len < 0.2 && shots.length > 2).map((s) => s.at), ...hidden].sort((x, y) => x - y);
    add('flash', !flashes.length, 'error', flashes.length ? `Flash at ${flashes.map((t) => mmss(t)).join(', ')} (a frame from another shot)` : 'No flashes');
  }
  // A one-clip format (meta.oneClip: one shot with text on screen the whole time) has no cut pacing to judge.
  const oneClip = !!item.meta?.oneClip;
  if (!talking && shots.length > 2 && !oneClip) {
    const quick = shots.slice(0, -1).filter((s) => s.len >= 0.2 && s.len < 0.75);
    add('quick', !quick.length, 'warn', quick.length ? `${quick.length} quick cut${quick.length > 1 ? 's' : ''} under 0.75 s (${quick.slice(0, 3).map((s) => mmss(s.at)).join(', ')})` : `${shots.length} shots, none too quick`);
    add('opener', shots[0].len <= 2.05, 'warn', shots[0].len <= 2.05 ? 'First shot is short' : `First shot runs ${shots[0].len.toFixed(1)} s (aim for 1–1.5 s)`);
    // Overall pace: a median under 0.85 s a shot reads as frantic; well-received reels run about 1–1.9 s.
    const lens = shots.slice(0, -1).map((s) => s.len).sort((x, y) => x - y);
    const med = lens[Math.floor(lens.length / 2)];
    add('pace', med >= 0.85, 'error', med >= 0.85 ? `Pace ${med.toFixed(2)} s a shot` : `Cuts too fast: ${med.toFixed(2)} s a shot (aim for about 1–1.9 s; try two beats a shot)`);
    // The same footage twice: above all the last shot repeating the first.
    if (r.shots?.length === shots.length && Array.isArray(r.shots[0])) {
      const n = r.shots.length;
      const again = [];
      for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
        if (!(i === 0 && j === n - 1) && shotDist(r.shots[i], r.shots[j]) <= SAME_SHOT) again.push(`${mmss(shots[i].at)} and ${mmss(shots[j].at)}`);
      }
      const firstLast = n > 2 && shotDist(r.shots[0], r.shots[n - 1]) <= SAME_SHOT;
      add('same-shot', !firstLast && !again.length, firstLast ? 'error' : 'warn', firstLast ? 'The last shot is the same footage as the first'
        : again.length ? `The same footage twice: ${again.slice(0, 3).join(' · ')}` : 'No shot used twice');
    }
  }
  // Every text card (meta.onScreen.cards: { t: "1.0-3.5 s" or shots: "2-3", plus its lines }) stays up long enough to
  // read: 1 s + 0.35 s a word. A one-clip format keeps every word up the whole reel, so it isn't timed.
  const cards = Array.isArray(item.meta?.onScreen?.cards) ? item.meta.onScreen.cards : [];
  if (cards.length && !oneClip && !talking) {
    const span = (c) => {
      const t = /([\d.]+)\s*[-–]\s*([\d.]+)\s*s/.exec(c.t || '');
      if (t) return +t[2] - +t[1];
      const s = /(\d+)\s*[-–]\s*(\d+)/.exec(String(c.shots || '')) || /^(\d+)$/.exec(String(c.shots || ''));
      if (!s) return null;
      const a = +s[1], b = +(s[2] || s[1]);
      return a >= 1 && b <= shots.length ? shots.slice(a - 1, b).reduce((x, y) => x + y.len, 0) : null;
    };
    const short = cards.map((c, i) => {
      const words = Object.entries(c).filter(([k, val]) => !['t', 'shots', 'note'].includes(k) && typeof val === 'string').map(([, val]) => val).join(' ').split(/\s+/).filter((w) => w && w !== '/').length;
      const len = span(c), need = 1 + 0.35 * words;
      return len != null && words && len < need ? `card ${i + 1} (${words} words, ${len.toFixed(1)} s, needs ${need.toFixed(1)} s)` : null;
    }).filter(Boolean);
    add('read-time', !short.length, 'error', short.length ? `Too fast to read: ${short.slice(0, 3).join('; ')}${short.length > 3 ? ` +${short.length - 3} more` : ''}. Hold each card longer or cut words` : 'Every text card stays up long enough to read');
  }
  // Repeated frames, shot by shot (between cuts). A slowed clip repeats frames: in a shot that really moves (median
  // change ≥ 1.5), 30%+ of frames don't change at all. A near-still shot changes little on every frame and is not
  // flagged. 5+ unchanged frames in a moving shot = a freeze.
  const slow = []; const freeze = [];
  const bounds = [0, ...r.cuts, r.dur];
  for (let k = 1; k < bounds.length; k++) {
    const a = bounds[k - 1] + 0.05; const b = bounds[k] - 0.02;
    const w = r.ydif.filter(([x]) => x > a && x < b);
    if (w.length < 10) continue;
    const mv = w.map(([, y]) => y).filter((y) => y >= 0.3).sort((x, y) => x - y);
    const med = mv[Math.floor(mv.length / 2)] || 0;
    if (med < 1.5) continue; // near-still shot
    const still = w.filter(([, y]) => y < 0.3).length;
    if (still / w.length >= 0.3) slow.push(Math.floor(bounds[k - 1]));
    let runN = 0; for (const [x, y] of w) { runN = y < 0.3 ? runN + 1 : 0; if (runN === 5 && x < r.dur - 0.5) { freeze.push(Math.floor(x)); break; } }
  }
  const bad = [...new Set([...slow, ...freeze])].sort((x, y) => x - y);
  if (!talking) add('lag', !bad.length, 'warn', bad.length ? `Looks slowed or laggy at ${bad.slice(0, 4).map((x) => mmss(x)).join(', ')} (repeated frames)` : 'Smooth, no slowed clips');
  if (r.frames && !talking) frameChecks(item, client, r, add);
  // Sound.
  if (!r.hasAudio || !r.rms.length) { add('audio', false, 'error', 'No sound'); return out; }
  const loud = [...r.rms].sort((x, y) => x - y)[Math.floor(r.rms.length / 2)];
  add('audio', loud > -40, 'error', loud > -40 ? `Sound on (${loud.toFixed(0)} dB)` : 'Almost silent');
  // A video that keeps going after the music ends (clips left past the music).
  let tail = 0; for (let i = r.rms.length - 1; i >= 0 && r.rms[i] < -55; i--) tail += 0.25;
  add('tail', tail < 0.75, 'error', tail < 0.75 ? 'Ends with the music' : `${tail.toFixed(1)} s of silence at the end (clips past the music)`);
  // meta.noFade: a reel whose reference ends at full volume keeps that ending; every other reel fades its music out.
  if (item.meta?.noFade && r.rms.length > 12) {
    const last = r.rms.slice(-4).reduce((x, y) => x + y, 0) / 4;
    add('fade', last >= loud - 6, 'warn', last >= loud - 6 ? 'Full volume to the end, like the ref (no fade)' : 'Music fades out, but this reel keeps the ref’s ending (no fade)');
  } else if (!talking && r.rms.length > 12) {
    const last = r.rms.slice(-4).reduce((x, y) => x + y, 0) / 4;
    add('fade', last < loud - 6, 'warn', last < loud - 6 ? 'Music fades out' : 'The music doesn’t fade out at the end');
  }
  return out;
}

// ---------- carousels: read the slides ----------
async function analyzeImages(files) {
  const r = await run('python3', [path.join(HERE, 'imgcheck.py')], { input: JSON.stringify(files) });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

function carouselChecks(item, r, recent, house, photos, client) {
  const out = [];
  const add = (id, ok, level, label) => out.push({ id, ok: !!ok, level, label, group: 'slides' });
  if (!r) return out;
  const slides = r.filter((x) => !x.error);
  // 10 slides at most (cover/end "option" slides don't count): Instagram and Facebook refuse more.
  const posted = (item.media || []).filter((m) => m.type === 'image' && !/option/i.test(m.name || path.basename(m.path || ''))).length;
  add('max-10', posted <= 10, 'error', posted <= 10 ? `${posted} slide${posted === 1 ? '' : 's'} (10 at most)` : `${posted} slides: Instagram and Facebook take 10 at most, cut ${posted - 10}`);
  // Dead space: a third or more of the slide's content area has no detail (imgcheck.py).
  const empty = slides.map((x, i) => ({ n: i + 1, e: x.empty })).filter((x) => x.e >= 0.33);
  add('dead-space', !empty.length, 'warn', empty.length ? `Empty space on slide${empty.length > 1 ? 's' : ''} ${empty.map((x) => x.n).join(', ')}` : 'No empty space');
  // A photo still loading when the slide was drawn leaves the page's plain #111 along the bottom. Only slides the
  // renderer drew (their page is in _pages/): a hand-made dark slide may end in a plain dark strip on purpose.
  const drawn = (f) => !!f && fs.existsSync(path.join(path.dirname(f), '_pages', `${path.parse(f).name}.html`));
  const bar = house ? [] : slides.map((x, i) => ({ n: i + 1, u: x.unloaded || 0, f: x.path })).filter((x) => x.u >= 0.004 && drawn(x.f)).map((x) => x.n);
  add('black-bar', !bar.length, 'error', bar.length ? `Black bar along the bottom of slide${bar.length > 1 ? 's' : ''} ${bar.join(', ')} (drawn before its photo loaded): render ${bar.length > 1 ? 'them' : 'it'} again` : 'No black bars');
  const small = slides.filter((x) => x.w < 2160).length;
  add('2x', !small, 'warn', small ? `${small} slide${small > 1 ? 's are' : ' is'} under 2160 px wide (export at 2×)` : 'Exported at 2×');
  const dup = [];
  for (let i = 0; i < slides.length; i++) for (let j = i + 1; j < slides.length; j++) if (hamming(slides[i].hash, slides[j].hash) <= 3) dup.push(`${i + 1} and ${j + 1}`);
  // A talking video told as a swipe-through (format video-to-carousel) repeats its photos on every slide on purpose.
  const sameTwo = item.meta?.format === 'video-to-carousel';
  add('repeat', !dup.length || sameTwo, 'warn', sameTwo ? 'Same photos on every slide, like the ref' : dup.length ? `Slides ${dup.join(', ')} look the same` : 'No repeated slides');
  // One fact, one slide: a checklist line (✓) that another slide also says, by most of its words. A label the design
  // repeats on 3+ pages isn't a fact said twice. Swipe remakes copy their ref, so they're skipped.
  if (!house && !sameTwo && !item.meta?.swipe) {
    const pages = (item.media || []).filter((m) => m.type === 'image' && m.path).map((m, i) => ({ m, n: i + 1, name: m.name || path.basename(m.path) }));
    const firstOpt = pages.find((x) => /option/i.test(x.name));
    const lines = [];
    for (const x of pages) {
      if (/option/i.test(x.name) && x !== firstOpt) continue;
      const html = readPage(x.m); if (html == null) continue;
      const h = pageBody(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
      for (const t of h.split(/<(?:br|\/div|\/span|\/p|\/h\d)[^>]*>/i).map((c) => c.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim()).filter((c) => c.length > 3)) {
        if (/^(photo|source|credit|rendering)s?\b/i.test(t)) continue;
        const low = t.toLowerCase().replace(/[✓’',.!?:;()"“”·-]/g, ' ');
        lines.push({ n: x.n, t, tick: /^✓/.test(t), words: new Set(low.split(/\s+/).filter((w) => w.length >= 4 && !/^(with|from|your|this|that|into|over)$/.test(w))) });
      }
    }
    const key = (l) => [...l.words].sort().join(' ');
    const on = {}; for (const l of lines) (on[key(l)] ||= new Set()).add(l.n);
    const same = [];
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      if (a.n === b.n || !(a.tick || b.tick) || on[key(a)].size >= 3 || on[key(b)].size >= 3) continue;
      const shared = [...a.words].filter((w) => b.words.has(w)).length;
      const smallest = Math.min(a.words.size, b.words.size);
      if (smallest >= 2 && shared / smallest >= 0.6) same.push(`slides ${a.n} and ${b.n} ("${b.t.replace(/^✓\s*/, '')}")`);
    }
    if (lines.some((l) => l.tick)) add('same-fact', !same.length, 'warn', same.length ? `Same fact twice: ${[...new Set(same)].slice(0, 3).join('; ')}. Say each fact once` : 'Every fact said once');
  }
  if (!house) {
    const imgs = (item.media || []).filter((m) => m.type === 'image' && m.path);
    // Every slide can be edited in HQ (Edit text) when its page sits in <slide folder>/_pages/<name>.html. Only for
    // carousels drawn by the renderer (at least one slide has a page): uploaded images have none by nature.
    const stuck = imgs.map((m, i) => ({ n: i + 1, ok: fs.existsSync(pageOf(m)) })).filter((x) => !x.ok).map((x) => x.n);
    if (stuck.length < imgs.length) add('editable', !stuck.length, 'warn', stuck.length ? `Slide${stuck.length > 1 ? 's' : ''} ${stuck.join(', ')} can't be edited in HQ (no page: render into the card folder)` : 'Every slide can be edited in HQ');
    // Colours a client never uses (design.md "**Never use**" line).
    const banned = bannedColours(item.client);
    if (banned.length) {
      const hits = imgs.map((m, i) => {
        const html = readPage(m); if (html == null) return null;
        const found = banned.filter((h) => html.toUpperCase().includes(h));
        return found.length ? `${i + 1} (${found.join(', ')})` : null;
      }).filter(Boolean);
      add('colour-banned', !hits.length, 'error', hits.length ? `Slide${hits.length > 1 ? 's' : ''} ${hits.join(', ')} use a colour this client never uses (design.md "Never use")` : 'No banned colours');
    }
    // Lines set at the same size read as one voice, so they share one weight. Big lines only (56 px and up).
    const mixed = imgs.map((m, i) => {
      const html = readPage(m); if (html == null) return null;
      const bySize = {};
      for (const [, st] of pageBody(html).matchAll(/style="([^"]*)"/g)) {
        const sz = +(st.match(/font-size:\s*(\d+(?:\.\d+)?)px/) || [])[1]; const wt = (st.match(/font-weight:\s*(\d{3})/) || [])[1];
        if (sz >= 56 && wt) (bySize[sz] ||= new Set()).add(wt);
      }
      const hit = Object.entries(bySize).find(([, w]) => w.size > 1);
      return hit ? `${i + 1} (${hit[0]} px in ${[...hit[1]].join(' and ')})` : null;
    }).filter(Boolean);
    add('weight-mixed', !mixed.length, 'warn', mixed.length ? `Slide${mixed.length > 1 ? 's' : ''} ${mixed.join(', ')}: lines the same size in different weights; make them one weight` : 'Same-size lines share one weight');
    // An Instagram handle drawn on a slide is only right on Instagram and Threads: the same image goes to every
    // platform, where the handle may differ. Put the name on the slide instead.
    const ig = String(client?.instagram || '').toLowerCase();
    const elsewhere = Object.keys(item.captions || {}).filter((p) => !['instagram', 'threads'].includes(p));
    if (ig && elsewhere.length) {
      const withHandle = imgs.map((m, i) => {
        const html = readPage(m); if (html == null) return null;
        const text = pageBody(html).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').toLowerCase();
        return text.includes('@' + ig) ? i + 1 : null;
      }).filter(Boolean);
      add('handle-on-slide', !withHandle.length, 'warn', withHandle.length ? `Slide${withHandle.length > 1 ? 's' : ''} ${withHandle.join(', ')} show @${ig}, but this post also goes to ${elsewhere.join(', ')}, where the handle may differ: put the name on the slide instead` : 'No platform handle on the slides');
    }
    // The same photo on slide 2 and any cover option, or on two slides in a row. A swipe-file remake may copy a
    // reference that keeps one photo throughout: there it's a warning.
    if (photos?.mine?.length) {
      const M = photos.mine.filter((x) => typeof x.slide === 'number' && !x.blur); const twice = new Set();
      for (const a of M) for (const b of M) {
        if (a === b || !samePhoto(a, b, 4)) continue;
        if (a.slide === 1 && b.slide === 2 && !b.option) twice.add(`slide 2 = cover${a.option ? ` (${a.name})` : ''}`);
        else if (a.slide >= 2 && b.slide === a.slide + 1 && !a.option && !b.option) twice.add(`slides ${a.slide} and ${b.slide}`);
      }
      const remake = !!item.meta?.swipe?.refs?.length;
      if (sameTwo) add('photo-twice', true, 'warn', 'Same photos on every slide, like the ref');
      else add('photo-twice', !twice.size, remake ? 'warn' : 'error', twice.size ? `Same photo twice in a row: ${[...twice].join(' · ')}: ${remake ? 'fine only if the reference repeats its photo too' : 'use another photo'}` : 'No photo twice in a row');
    }
    // A photo already on another of this client's posts within 7 days (either side). The cover is an error (meta.coverReuseOk,
    // the owner's words, keeps it as a warning); a photo inside the carousel is a warning.
    if (photos?.mine?.length && photos.others?.length) {
      const coverHit = []; const inside = [];
      for (const p of photos.mine) {
        const o = photos.others.find((x) => samePhoto(p, x, x.rendered ? 6 : 4));
        if (o) (p.cover ? coverHit : inside).push(`${p.cover ? 'cover' : `slide ${p.slide}`} = ${o.label}`);
      }
      const reuseOk = item.meta?.coverReuseOk;
      add('photo-recent', !coverHit.length, reuseOk ? 'warn' : 'error', coverHit.length ? `Cover photo already used within 7 days: ${[...new Set(coverHit)].join(' · ')}: ${reuseOk ? `kept on the owner's OK (${reuseOk.words || 'yes'})` : 'pick another'}` : 'Cover photo not used in the last 7 days');
      if (inside.length) add('photo-recent-inside', false, 'warn', `Photo also on another post within 7 days: ${[...new Set(inside)].slice(0, 3).join(' · ')}`);
    }
  }
  // A cover reused from a recent post. Not for the house account's own series, which may share one template.
  if (slides[0] && recent.length && !house) {
    const same = recent.find((x) => hamming(slides[0].hash, x.hash) <= 3);
    add('cover-new', !same, 'warn', same ? `The cover looks like the ${same.label} post` : 'Cover not used recently');
  }
  return out;
}

// ---------- caching and file reads ----------
const fileKey = (m) => { try { const s = fs.statSync(m.path); return `${m.path}|${s.size}|${Math.round(s.mtimeMs)}`; } catch { return null; } };
const cacheGet = (k) => getSetting(`pf:${k}`);
const cacheSet = (k, v) => setSetting(`pf:${k}`, v);
const running = new Set();
let serial = Promise.resolve(); // one file read at a time

// Hand a cloud-synced file back to the cloud (Finder's "Remove Download"); the file stays in the cloud.
const evict = (file) => run('osascript', ['-l', 'JavaScript', '-e',
  'function run(a){ObjC.import("Foundation");return $.NSFileManager.defaultManager.evictUbiquitousItemAtURLError($.NSURL.fileURLWithPath(a[0]),null)?"ok":"no"}', file]);

// Hashes of the client's recent covers (first slide or video thumb), to spot a reused cover photo.
async function recentCovers(item) {
  const others = listItems().filter((i) => i.client === item.client && i.id !== item.id && (i.published_at || i.scheduled_at) && i.media?.[0]?.thumb)
    .sort((a, b) => String(b.published_at || b.scheduled_at || '').localeCompare(String(a.published_at || a.scheduled_at || ''))).slice(0, 10);
  const want = others.map((i) => ({ i, f: path.join(THUMB_DIR, i.media[0].thumb) })).filter((x) => fs.existsSync(x.f));
  if (!want.length) return [];
  const k = `covers2|${want.map((x) => x.i.media[0].thumb).join(',')}`;
  let r = cacheGet(k);
  if (!r) { r = await analyzeImages(want.map((x) => x.f)); if (r) cacheSet(k, r); }
  return (r || []).filter((x) => x.hash).map((x, n) => ({ hash: x.hash, label: shortDay(want[n].i.published_at || want[n].i.scheduled_at) }));
}

// Which colours to look for in a reel's frames: the client's text look and the colours they never use.
function frameColours(item) {
  const look = item.client ? reelLook(item.client) : null;
  const colours = {};
  if (look) colours.look = look.check.colour;
  for (const h of item.client ? bannedColours(item.client) : []) colours[h] = h;
  return { colours, look: look?.id || null, sig: `f4|${JSON.stringify(colours)}` }; // f4: the textcheck.py version these reads came from
}

// Photo fingerprints of this carousel's slide pages and of the client's other carousels within 7 days either side.
// Mean colour difference of two 8 × 8 thumbnails (imgcheck.py "tiny", 0-255): the same photo 0-5, a rendered slide
// over its photo about 5, different photos of the same kind of view 26+.
const tinyDiff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i += 2) d += Math.abs(parseInt(a.substr(i, 2), 16) - parseInt(b.substr(i, 2), 16)); return d / (a.length / 2); };
const samePhoto = (a, b, bits) => hamming(a.hash, b.hash) <= bits && (!a.tiny || !b.tiny || tinyDiff(a.tiny, b.tiny) <= 12);
async function photoHashes(list) {
  const want = list.filter((p) => fileKey({ path: p.file }));
  if (!want.length) return [];
  const k = `ph2|${want.map((p) => fileKey({ path: p.file })).join(',')}`;
  let r = cacheGet(k);
  if (!r) { r = await analyzeImages(want.map((p) => p.file)); if (r) cacheSet(k, r); }
  return (r || []).map((x, n) => x.hash && { ...want[n], hash: x.hash, tiny: x.tiny }).filter(Boolean);
}
// The client's own headshot (photos/head.jpg, headshot.jpg, self.jpg, avatar.jpg, me.jpg) can sit on many covers by
// design: it's their face, not a reused photo.
const HEADSHOT = /^(head|headshot|self\d*|avatar|me|portrait)\.(jpe?g|png|webp)$/i;
const notHead = (p) => !HEADSHOT.test(path.basename(p.file));
async function recentPhotos(item) {
  const mine = await photoHashes(pagePhotos(item).filter((p) => !p.end && notHead(p)));
  if (!mine.length) return null;
  const when = Date.parse(item.scheduled_at || item.published_at || new Date().toISOString());
  const live = ['review', 'approved', 'scheduled', 'publishing', 'published'];
  const near = listItems().filter((i) => i.client === item.client && i.id !== item.id && ['carousel', 'post'].includes(i.kind) && live.includes(i.stage)
    && (i.scheduled_at || i.published_at) && Math.abs(Date.parse(i.scheduled_at || i.published_at) - when) <= 7 * 864e5);
  const others = [];
  for (const i of near) {
    const label = `${titleOf(i)} (${shortDay(i.scheduled_at || i.published_at)})`;
    const pp = pagePhotos(i).filter((x) => !x.end && notHead(x));
    if (pp.length) { for (const p of await photoHashes(pp)) others.push({ hash: p.hash, tiny: p.tiny, label }); continue; }
    // No slide pages: its rendered slides, from HQ's thumbnails. Text on a slide moves the hash little, so 6 bits counts.
    const imgs = (i.media || []).filter((m) => m.type === 'image' && m.thumb);
    const nums = imgs.map((m) => parseInt(path.parse(m.name || '').name, 10) || 0); const last = Math.max(0, ...nums);
    const slides = imgs.filter((m, k) => !(last > 1 && nums[k] === last)).map((m) => ({ file: path.join(THUMB_DIR, m.thumb) })).filter((x) => fs.existsSync(x.file));
    for (const p of await photoHashes(slides)) others.push({ hash: p.hash, tiny: p.tiny, label, rendered: true });
  }
  return { mine, others };
}

// ---------- the copy in the client's folder (instant) ----------
// A card in Review or later has its files in the client's folder (meta.driveFile for a reel, meta.driveFolder for a
// carousel), the same size as the card's. Runs only for clients who have a folder under the content root (config.js).
function folderChecks(item, client, audit) {
  if (client?.house || !['review', 'approved', 'scheduled', ...(audit ? ['publishing', 'published'] : [])].includes(item.stage)) return [];
  if (!audit && item.scheduled_at && Date.parse(item.scheduled_at) < Date.now() - 864e5) return []; // delivered weeks stay as they are
  if (!item.scheduled_at && item.meta?.bench) return []; // a bench piece gets its day folder when it's moved onto a day (bench.js)
  const folder = clientFolder(item.client, client);
  if (!folder) return [];
  // Blocks once the card is approved: the files are in the client's folder before anything is scheduled. In Review it's
  // a warning, so a build isn't held for a delivery step.
  const add = (ok, level, label) => [{ id: 'drive-copy', ok: !!ok, level: level === 'error' && item.stage === 'review' ? 'warn' : level, label, group: 'files' }];
  const who = `${client?.name || 'the client'}'s folder`;
  const v = item.kind === 'reel' && (item.media || []).find((m) => m.type === 'video');
  if (v) {
    const found = !item.meta?.driveFile && folderVideoFor(item, v, folder);
    const f = contentFind(item.meta?.driveFile, folder) || found || null;
    if (!f) return add(false, 'error', item.meta?.driveFile ? `meta.driveFile isn't in ${who} (${path.basename(item.meta.driveFile)}): copy the export into ${WEEKLY}` : `Not in ${who} yet: copy the export into ${WEEKLY} and set meta.driveFile`);
    let a = 0; let b = 0; try { a = fs.statSync(f).size; b = fs.statSync(v.path).size; } catch {}
    return add(!b || a === b, 'warn', !b || a === b ? `In ${who}: ${path.basename(f)}${found ? ' (the card has no meta.driveFile: set it)' : ''}` : `The copy in ${who} (${path.basename(f)}) isn't the card's video: copy the new export (the old one to _removed/)`);
  }
  const slides = (item.media || []).filter((m) => m.type === 'image' && !/option/i.test(m.name || path.basename(m.path || '')));
  if (item.kind === 'carousel' && slides.length) {
    const d = contentFind(item.meta?.driveFolder, folder);
    const count = (dir) => { try { return fs.readdirSync(dir).filter((x) => /^\d+\.(png|jpe?g)$/i.test(x)).length; } catch { return 0; } };
    const n = count(d);
    // A day folder may hold "Version 1/", "Version 2/" … for the client to choose from.
    let vs = []; try { vs = fs.readdirSync(d).filter((x) => /^version \d+$/i.test(x)).sort(); } catch {}
    if (!n && vs.length) {
      const short = vs.filter((x) => count(path.join(d, x)) < slides.length);
      return add(!short.length, 'error', !short.length ? `In ${who}: ${path.basename(d)}/ ${vs.join(' + ')} (${slides.length} slides each)` : `${path.basename(d)}/${short.join(', ')} is missing slides: copy them`);
    }
    // Slides rebuilt in HQ after the copy: each slide in the folder must be the card's file, the same size.
    if (d && n >= slides.length) {
      const size = (f) => { try { return fs.statSync(f).size; } catch { return -1; } };
      let there = []; try { there = fs.readdirSync(d); } catch {}
      const stale = slides.filter((m) => {
        const p = path.parse(m.path || m.name || ''); const s = size(m.path); const num = parseInt(p.name, 10);
        const twin = there.find((x) => path.extname(x).toLowerCase() === p.ext.toLowerCase() && parseInt(path.parse(x).name, 10) === num && /^\d+$/.test(path.parse(x).name));
        return s > 0 && twin && size(path.join(d, twin)) !== s;
      }).map((m) => String(parseInt(path.parse(m.path || m.name).name, 10)));
      if (stale.length) return add(false, 'error', `Slide${stale.length > 1 ? 's' : ''} ${stale.join(', ')} in ${who} ${stale.length > 1 ? "aren't" : "isn't"} the card's: copy the new one${stale.length > 1 ? 's' : ''} (the old to _removed/)`);
    }
    return add(d && n >= slides.length, 'error', d && n >= slides.length ? `In ${who}: ${path.basename(d)}/ (${n} slides)`
      : d ? `${path.basename(d)}/ has ${n} of ${slides.length} slides: copy them` : `Not in ${who} yet: copy the slides into a ${WEEKLY} day folder and set meta.driveFolder`);
  }
  return [];
}

// What the files say, if already read. Starts the read in the background when it isn't (unless wait).
async function mediaResult(item, { wait = false } = {}) {
  const media = item.media || [];
  const video = item.kind === 'reel' ? media.find((m) => m.type === 'video') : null;
  const images = item.kind === 'carousel' || item.kind === 'post' ? media.filter((m) => m.type === 'image') : [];
  if (!video && !images.length) return { state: 'none' };
  const files = video ? [video] : images;
  // Cloud-only files are downloaded one at a time, checked, then handed back to the cloud, so the check never fills the disk.
  const cloud = files.filter((m) => isDataless(m.path));
  const cloudMB = cloud.reduce((a, m) => a + (m.size || 0), 0) / 1e6;
  if (cloud.length && (freeGB() < 1.5 || cloudMB > 600)) return { state: 'cloud' };
  const keys = files.map(fileKey);
  if (keys.some((k) => !k)) return { state: 'missing' };
  const key = `${video ? 'v2' : 'i2'}|${keys.join('#')}`;
  const hit = cacheGet(key);
  // Cached reads from an older version of the analysis get the missing parts (blips, shot hashes, frames) now (wait)
  // or in the background.
  const addBlips = async () => { const a = await analyzeVideo(video.path); if (a.ydif.length) { Object.assign(hit, a); cacheSet(key, hit); } for (const m of cloud) await evict(m.path); };
  if (hit && video && !(hit.v >= 3)) {
    if (wait) await (serial = serial.catch(() => {}).then(addBlips));
    else if (!running.has(`${key}|blips`)) {
      running.add(`${key}|blips`);
      serial = serial.catch(() => {}).then(addBlips).catch(() => {}).finally(() => { running.delete(`${key}|blips`); changed('items'); });
    }
  }
  const addShots = async () => { const shots = await shotHashes(video.path, hit); cacheSet(key, { ...hit, shots }); hit.shots = shots; for (const m of cloud) await evict(m.path); };
  if (hit && video && !Array.isArray(hit.shots?.[0])) {
    if (wait) await (serial = serial.catch(() => {}).then(addShots));
    else if (!running.has(`${key}|shots`)) {
      running.add(`${key}|shots`);
      serial = serial.catch(() => {}).then(addShots).catch(() => {}).finally(() => { running.delete(`${key}|shots`); changed('items'); });
    }
  }
  const fc = video ? frameColours(item) : null;
  const addFrames = async () => { const f = await analyzeFrames(video.path, fc.colours); if (f) { hit.frames = { ...f, sig: fc.sig, look: fc.look }; cacheSet(key, hit); } for (const m of cloud) await evict(m.path); };
  if (hit && video && hit.frames?.sig !== fc.sig) {
    if (wait) await (serial = serial.catch(() => {}).then(addFrames));
    else if (!running.has(`${key}|frames`)) {
      running.add(`${key}|frames`);
      serial = serial.catch(() => {}).then(addFrames).catch(() => {}).finally(() => { running.delete(`${key}|frames`); changed('items'); });
    }
  }
  if (hit) return { state: 'done', data: hit, key };
  const job = () => (serial = serial.catch(() => {}).then(async () => {
    const data = video ? await analyzeVideo(video.path) : await analyzeImages(images.map((m) => m.path));
    if (data && video) data.shots = await shotHashes(video.path, data);
    if (data && video) { const f = await analyzeFrames(video.path, fc.colours); if (f) data.frames = { ...f, sig: fc.sig, look: fc.look }; }
    if (data) cacheSet(key, data);
    for (const m of cloud) await evict(m.path);
    return data;
  }));
  if (wait) return { state: 'done', data: await job(), key };
  if (!running.has(key)) {
    running.add(key);
    job().catch(() => {}).finally(() => { running.delete(key); changed('items'); });
  }
  return { state: 'checking' };
}

// ---------- the calendar (instant) ----------
// Pacing suggestions, shown as warnings: no empty day right before a post, one post a day per client, and no two
// carousels on days next to each other (reels usually reach more people). meta.backToBack = { by: 'owner', said, day }
// is a one-off exception for that day only.
const LIVE = ['produce', 'review', 'approved', 'scheduled', 'publishing', 'published'];
function gapCheck(item, client) {
  if (client?.house || !item.scheduled_at || !['review', 'approved', 'produce', 'idea'].includes(item.stage)) return [];
  const live = ['idea', 'script', ...LIVE];
  const mine = Date.parse(dayOf(item.scheduled_at));
  const prev = mine - 864e5;
  if (prev <= Date.parse(dayOf(new Date().toISOString()))) return [];
  const others = listItems().filter((i) => i.client === item.client && i.id !== item.id && i.scheduled_at && live.includes(i.stage));
  if (others.some((i) => Date.parse(dayOf(i.scheduled_at)) === prev)) return [];
  const label = new Date(prev + 12 * 36e5).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).replace(/\./g, '');
  return [{ id: 'calendar-gap', ok: false, level: 'warn', group: 'calendar', label: `${label} is empty: move this post up a day` }];
}
function oneADay(item, client) {
  if (client?.house || !item.scheduled_at || !LIVE.includes(item.stage)) return [];
  const day = dayOf(item.scheduled_at);
  const same = listItems().filter((i) => i.client === item.client && i.id !== item.id && i.scheduled_at && LIVE.includes(i.stage) && dayOf(i.scheduled_at) === day);
  return [{ id: 'one-a-day', ok: !same.length, level: 'warn', group: 'calendar',
    label: same.length ? `${same.length + 1} posts on ${day}: ${same.map(titleOf).join(', ')} too. One post a day: put the new one on the next day and push the rest back` : 'Only post that day' }];
}
function calendarChecks(item, client) {
  const gap = [...gapCheck(item, client), ...oneADay(item, client)];
  if (item.kind !== 'carousel' || client?.house || !item.scheduled_at) return gap;
  const mine = Date.parse(dayOf(item.scheduled_at));
  const next = listItems().find((i) => i.client === item.client && i.id !== item.id && i.kind === 'carousel' && LIVE.includes(i.stage)
    && i.scheduled_at && Math.abs(Date.parse(dayOf(i.scheduled_at)) - mine) === 864e5);
  const when = next && new Date(next.scheduled_at).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }).replace(/\./g, '');
  const once = item.meta?.backToBack?.by === 'owner' && item.meta.backToBack.day === dayOf(item.scheduled_at);
  if (next && once) return [...gap, { id: 'carousel-row', ok: true, level: 'warn', group: 'calendar', label: `Two carousels in a row (${when}), a one-off exception for this day: “${item.meta.backToBack.said || 'yes'}”` }];
  return [...gap, { id: 'carousel-row', ok: !next, level: 'warn', group: 'calendar',
    label: next ? `Two carousels in a row: ${titleOf(next)} is a carousel too (${when}). Put a reel between them` : 'No carousel the day before or after' }];
}

// The nightly bench (server/bench.js): every bench piece names its format, a night's pieces for one client are all
// different formats and different subjects, and a format the client had in the last 14 days is flagged.
function benchChecks(item) {
  const bn = item.meta?.bench;
  if (!bn?.night || item.scheduled_at) return [];
  const fmt = item.meta?.format;
  const out = [{ id: 'bench-format', ok: !!fmt, level: 'error', group: 'calendar', label: fmt ? `Format: ${fmt}` : 'No meta.format on this bench piece: name its format (swipe/formats.json) so the variety checks can work' }];
  const mine = listItems().filter((i) => i.client === item.client && i.id !== item.id && i.stage !== 'killed');
  const tonight = mine.filter((i) => i.meta?.bench?.night === bn.night && !i.meta?.bench?.retired);
  const sameFmt = fmt ? tonight.filter((i) => i.meta?.format === fmt) : [];
  out.push({ id: 'bench-variety', ok: !sameFmt.length, level: 'error', group: 'calendar',
    label: sameFmt.length ? `Same format as “${titleOf(sameFmt[0])}” tonight: a night's pieces for one client are all different formats` : 'A different format from tonight’s other pieces' });
  const subject = (i) => String(i.meta?.subject || '').toLowerCase().trim();
  const sub = subject(item);
  const sameSub = sub ? tonight.filter((i) => subject(i) === sub) : [];
  if (sub) out.push({ id: 'bench-subject', ok: !sameSub.length, level: 'error', group: 'calendar',
    label: sameSub.length ? `${item.meta.subject} is already in tonight's “${titleOf(sameSub[0])}”: one new piece per subject per night` : 'Only piece about this subject tonight' });
  if (fmt) {
    const since = Date.now() - 14 * 864e5;
    const recent = mine.filter((i) => i.meta?.format === fmt && Date.parse(i.published_at || i.scheduled_at || 0) >= since);
    out.push({ id: 'bench-fresh', ok: !recent.length, level: 'warn', group: 'calendar',
      label: recent.length ? `This client had “${fmt}” in the last 14 days (${titleOf(recent[0])}): pick a format they haven't had lately` : `“${fmt}” is fresh for this client` });
  }
  return out;
}

// A video told as a swipe-through (format video-to-carousel, or look two-stills-subtitles) has one speaker, or nobody
// can tell who says each line. The builder records meta.speakers.
function speakerCheck(item) {
  if (!['video-to-carousel', 'video-words-on-photos'].includes(item.meta?.format) && item.meta?.look !== 'two-stills-subtitles') return [];
  const n = +item.meta?.speakers;
  if (!n) return [{ id: 'one-speaker', ok: false, level: 'warn', group: 'slides', label: 'How many people talk in the source video? Set meta.speakers: a swipe-through works with one speaker only' }];
  return [{ id: 'one-speaker', ok: n === 1, level: 'error', group: 'slides', label: n === 1 ? 'One speaker, so every line is clearly theirs' : `${n} people talk in this video: on stills nobody can tell who says each line. Use a video with one speaker` }];
}

// The Edit text page behind each slide (_pages/<slide>.html) must be the slide's own: a slide image newer than its page
// and edits.json by over 10 minutes was rebuilt elsewhere without its page, and Save would draw the old slide back.
function editPageCheck(item) {
  if (item.kind !== 'carousel' || ['published', 'publishing'].includes(item.stage)) return [];
  const t = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const stale = [];
  for (const m of item.media || []) {
    if (m.type !== 'image' || !m.path) continue;
    const name = path.parse(m.name || path.basename(m.path)).name; const dir = path.join(path.dirname(m.path), '_pages');
    const page = t(path.join(dir, `${name}.html`)); if (!page) continue;
    if (t(m.path) - Math.max(page, t(path.join(dir, 'edits.json'))) > 600e3) stale.push(name);
  }
  return stale.length ? [{ id: 'edit-page', ok: false, level: 'error', group: 'files', label: `Edit text would open the old slide${stale.length > 1 ? 's' : ''} ${stale.join(', ')}: copy the build's _pages/${stale.length > 1 ? '' : stale[0] + '.html'} and its photos onto the card (or build straight into the card's folder)` }] : [];
}
// A carousel in two languages (meta.translation): both versions of each slide have their text in the same place.
// HQ's editor edits the first language and copies the placement (server/slidepages.js); this catches any drift.
function twinPlacementCheck(item) {
  const tr = item.meta?.translation;
  if (item.kind !== 'carousel' || !tr?.media?.length) return [];
  const read = (dir) => readJSON(path.join(dir, '_pages', 'edits.json')) || {};
  const place = (e) => JSON.stringify(Object.fromEntries(Object.entries(e?.blocks || {}).map(([k, b]) => [k, ['dx', 'dy', 'scale', 'hidden'].map((x) => b[x] ?? null)])
    .filter(([, v]) => v.some((x) => x != null && x !== 1))));
  const off = [];
  (item.media || []).forEach((m, i) => {
    if (m.type !== 'image' || !m.path) return;
    const t = tr.media.find((x) => x.path && path.basename(x.path) === path.basename(m.path));
    if (!t) return;
    const name = path.parse(m.path).name;
    if (place(read(path.dirname(m.path))[name]) !== place(read(path.dirname(t.path))[name])) off.push(i + 1);
  });
  const a = tr.label || 'The first language'; const b = tr.baseLabel || 'the second';
  return [{ id: 'twin-placement', ok: !off.length, level: 'error', group: 'slides',
    label: off.length ? `${a} and ${b} text sit in different places on slide${off.length > 1 ? 's' : ''} ${off.join(', ')}: move it once in Edit text, it copies to both` : `${a} and ${b} text in the same place on every slide` }];
}

// Changed captions need approving again before they're scheduled. HQ stamps each platform's caption when the owner
// approves or schedules a card, or edits a caption on an approved one (index.js: meta.approvedCaptions); any other stage
// move clears the stamp. An approved card whose captions differ from the stamp is blocked.
const normCap = (t) => String(t || '').replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).join('\n').trim();
export function captionStamp(captions) {
  return Object.fromEntries(Object.entries(captions || {}).filter(([, t]) => normCap(t)).map(([k, t]) => [k, createHash('sha1').update(normCap(t)).digest('hex').slice(0, 12)]));
}
export function approvedCaptionsCheck(item) {
  const st = item.meta?.approvedCaptions?.h;
  if (!st || !item.client || !['approved', 'scheduled'].includes(item.stage)) return [];
  const now = captionStamp(item.captions);
  const diff = [...new Set([...Object.keys(st), ...Object.keys(now)])].filter((k) => st[k] !== now[k]);
  return [{ id: 'captions-approved', ok: !diff.length, level: 'error', group: 'caption',
    label: diff.length ? `Captions changed since they were approved (${diff.join(', ')}): move the card back to Review and approve them again before scheduling` : 'Captions are the ones that were approved' }];
}

// ---------- the public API ----------
// The full list for one post. `wait` reads the files now instead of in the background (hq check).
// `audit` runs every check whatever the stage (published cards too), for `hq check --audit`.
export async function preflight(item, client, { wait = false, audit = false } = {}) {
  const okd = item.meta?.checksOk || {};
  const live = audit || !['published', 'publishing'].includes(item.stage);
  const rules = profileRules(item.client, client);
  const out = [
    ...captionChecks(item, client, rules),
    ...(live ? [...musicChecks(item, client), ...lookRepeatChecks(item, client), ...recentRepeatCheck(item, client), ...captionRepeatCheck(item, client, rules),
      ...remakeChecks(item), ...calendarChecks(item, client), ...benchChecks(item), ...speakerCheck(item)] : []),
    ...folderChecks(item, client, audit), ...approvedCaptionsCheck(item), ...twinPlacementCheck(item), ...editPageCheck(item),
  ];
  if (live) {
    const m = await mediaResult(item, { wait });
    if (m.state === 'checking') out.push({ id: 'files', ok: true, level: 'info', label: 'Checking the video and slides…', group: 'files', pending: true });
    else if (m.state === 'cloud') out.push({ id: 'files', ok: false, level: 'warn', label: 'The file is in the cloud and the disk is nearly full, so it wasn’t checked', group: 'files' });
    else if (m.state === 'missing') out.push({ id: 'files', ok: false, level: 'warn', label: 'The file isn’t on this Mac', group: 'files' });
    else if (m.state === 'done' && item.kind === 'reel') out.push(...reelChecks(item, client, m.data));
    else if (m.state === 'done') out.push(...carouselChecks(item, m.data, client?.house ? [] : await recentCovers(item), !!client?.house, client?.house ? null : await recentPhotos(item), client));
  }
  // A videographer's cut posted as it is (meta.asIs) keeps its cuts and song, so those checks become notes; the file,
  // sound, length and caption checks still apply.
  const AS_IS = new Set(['flash', 'quick', 'opener', 'pace', 'same-shot', 'lag', 'tail', 'fade', 'song', 'song-recent', 'music']);
  const asIs = item.meta?.asIs;
  // Such a reel's on-screen text sits on the opening only, ending on a cut. The builder records where it ends as
  // meta.textEnd (seconds); when the file was read (frameChecks), the measured 'text-length' wins over the card's note.
  if (item.kind === 'reel' && !item.meta?.oneClip && (asIs || item.meta?.textEnd != null) && !out.some((c) => c.id === 'text-length') && (audit || (!['published', 'publishing'].includes(item.stage) && !(Date.parse(item.scheduled_at) < Date.now() - 864e5)))) {
    const te = +item.meta?.textEnd;
    out.push(item.meta?.textEnd == null
      ? { id: 'text-length', ok: false, level: 'warn', group: 'video', label: 'Where does the on-screen text end? Set meta.textEnd: on the opening only, ending on a cut' }
      : { id: 'text-length', ok: te <= 8, level: 'error', group: 'video', label: te <= 8 ? `On-screen text on the opening only (ends ${te.toFixed(2)} s)` : `On-screen text runs to ${te.toFixed(1)} s: end it on a cut in the opening shots, not the whole video` });
  }
  return out.map((c) => (asIs && AS_IS.has(c.id) && !c.ok ? { ...c, ok: true, level: 'info', label: `${c.label} · videographer's cut, posted as is` }
    : !c.ok && okd[c.id] ? { ...c, ok: true, overridden: true } : c));
}
