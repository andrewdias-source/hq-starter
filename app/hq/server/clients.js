// Clients = the folders in clients/<slug>/ (profile.md is the source of truth).
// Their posts come from two places that already exist in the owner's workflow:
//   • Drive "Clients/<Client>/01 Weekly/…": the finished files, one per day (NovD.mp4, NovD/ slides, "2026-10-12 Mon - Reel - …")
//   • clients/<slug>/weeks/*.md: the title, approval status and the caption for each platform
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { REPO } from './env.js';
import { clientsRoot } from './config.js';
import { db, getSetting, setSetting, listItems, createItem, updateItem, getItem, log, now, newId, changed } from './db.js';
import { probe, isMedia, VIDEO_EXT, frameThumb, thumbnail } from './media.js';
import { DATA_DIR } from './env.js';
import * as IG from './instagram.js';
import { tidyWeekly, weekStart, roots as weekRoots, PAST } from './weekfolders.js';

export const PLATFORMS = ['instagram', 'facebook', 'linkedin', 'x', 'threads', 'tiktok', 'youtube', 'pinterest'];
// Clients don't get their own colours: the chrome stays graphite and their posts carry the colour (DESIGN.md).
const PALETTE = {};
const EXTRA = ['#85858B'];
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const driveRoot = () => clientsRoot();

// ---------- profiles ----------
export function listClients() {
  const dir = path.join(REPO, 'clients');
  return fs.readdirSync(dir).filter((d) => !d.startsWith('_') && !d.startsWith('.') && fs.existsSync(path.join(dir, d, 'profile.md')))
    .map((slug, i) => parseProfile(slug, i)).sort((a, b) => (a.house ? -1 : b.house ? 1 : a.name.localeCompare(b.name)));
}

export function parseProfile(slug, i = 0) {
  const md = fs.readFileSync(path.join(REPO, 'clients', slug, 'profile.md'), 'utf8');
  const field = (label) => md.match(new RegExp(`\\*\\*${label}[^*]*:\\*\\*[ \\t]*(.+)`, 'i'))?.[1]?.trim() || null;
  const name = md.match(/^#\s+(.+?)(:|$)/m)?.[1]?.trim() || slug;
  // First sentence only: "Instagram, Facebook, LinkedIn, TikTok, YouTube, Pinterest. Their request… No X…"
  let pl = (field('Platforms in package') || field('Platforms') || '').split(/\.\s/)[0].replace(/\bno x\b/gi, '');
  let platforms = /instagram only/i.test(pl) ? ['instagram'] : PLATFORMS.filter((p) => new RegExp(p === 'x' ? '\\bX\\b' : p, p === 'x' ? '' : 'i').test(pl));
  if (!platforms.length) platforms = ['instagram'];
  const ig = (md.match(/instagram\.com\/([A-Za-z0-9._]+)/) || [])[1] || null;
  const status = field('Status') || '';
  return {
    slug, name: name.replace(/ Inc\.$/, ''), house: slug === IG.HOUSE,
    brokerage: (field('Must appear on every post') || field('Business name') || field('Brokerage') || '').split(' (')[0].replace(/^n\/a.*/i, '').trim() || null,
    platforms, instagram: slug === IG.HOUSE ? getSetting('handle') : ig,
    // A prospect (proof week, call booked) gets its own tab in HQ, behind current clients.
    status: /prospect/i.test(status) ? 'prospect' : /onboarding/i.test(status) ? 'onboarding' : /paused/i.test(status) ? 'paused' : 'active',
    statusText: status, postsPerWeek: parseInt(field('Posts per week')) || (/every day|daily/i.test(field('Posts per week') || '') ? 7 : null),
    package: field('Package / tier'), color: PALETTE[slug] || EXTRA[i % EXTRA.length],
    connected: IG.connected(slug),
    avatar: avatarOf(slug),
    links: quickLinks(md),
    // "- **ManyChat:** no" in the profile: captions end on "DM me", so posts need no comment keyword.
    manychat: !/^(no|none)\b/i.test(field('ManyChat') || 'yes'),
    board: boardOf(slug),
    sitecheck: getSetting(`sitecheck:${slug}`) || null,
  };
}

// "## Quick links" in profile.md: one "- **Label:** https://…" per line, shown as buttons on the client page.
function quickLinks(md) {
  const sec = md.split(/^## /m).find((s) => /^quick links/i.test(s));
  if (!sec) return [];
  return sec.split('\n').map((l) => l.match(/^-\s+\*\*(.+?):?\*\*:?\s*(https?:\/\/\S+)/)).filter(Boolean).map((m) => ({ label: m[1].replace(/:$/, ''), url: m[2] }));
}

// The twice-a-day website check (listings-check.py, if set up) saves its result here: did every upcoming post
// match the client's own website? Shown at the top of the client page.
export function setSitecheck(slug, b) {
  const v = { at: b.at || now(), sources: (b.sources || []).slice(0, 6), checked: +b.checked || 0, issues: (b.issues || []).slice(0, 8).map(String), fixed: (b.fixed || []).slice(0, 8).map(String) };
  setSetting(`sitecheck:${slug}`, v);
  changed('clients');
  return v;
}

// Headshots live in app/hq/data/avatars/<slug>.jpg (not in the repo: client media stays out of git).
const AVATARS = path.join(DATA_DIR, 'avatars');
fs.mkdirSync(AVATARS, { recursive: true });
function avatarOf(slug) {
  const f = ['jpg', 'jpeg', 'png', 'webp'].map((e) => `${slug}.${e}`).find((n) => fs.existsSync(path.join(AVATARS, n)));
  return f ? `/avatars/${f}` : null;
}
export const avatarPath = (name) => path.join(AVATARS, path.basename(name));

// Design-system boards live in app/hq/data/brand/<slug>-board.png: they hold client photos, so not in git.
const BRAND = path.join(DATA_DIR, 'brand');
fs.mkdirSync(BRAND, { recursive: true });
function boardOf(slug) {
  const f = path.join(BRAND, `${slug}-board.png`);
  return fs.existsSync(f) ? `/brand/${slug}-board.png?v=${Math.round(fs.statSync(f).mtimeMs)}` : null;
}
export const brandPath = (name) => path.join(BRAND, path.basename(name));

// The parts of profile.md worth showing in the workspace: rules, compliance, voice, links.
export function profileSections(slug) {
  const md = fs.readFileSync(path.join(REPO, 'clients', slug, 'profile.md'), 'utf8');
  const clean = (t) => t.replace(/<!--[\s\S]*?-->/g, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[(.+?)\]\((.+?)\)/g, '$1').replace(/`/g, '').trim();
  const section = (name) => {
    const body = md.split(/^## /m).find((sec) => sec.startsWith(name));
    return body ? body.split('\n').slice(1).filter((l) => /^- /.test(l)).map((l) => clean(l.slice(2))).filter((l) => l && !/:\s*unknown/i.test(l)) : [];
  };
  return { rules: section('Posting rules'), compliance: section('Compliance'), voice: section('Voice'), audience: section('Audience'), links: section('Social links') };
}

// Onboarding checklist per client, kept in the HQ (ticked off together at the onboarding meeting).
const DEFAULT_STEPS = [
  ['contract', 'Contract signed'], ['payment', 'First payment'],
  ['rules', 'Posting rules confirmed'], ['design', 'Look and voice approved (colours, fonts, tone)'], ['socials', 'Social accounts connected for posting'],
  ['tester', 'Instagram: HQ tester invite accepted'], ['drive', 'Folder for photos and logos'],
  ['firstmonth', 'First month approved'],
];
export function onboarding(slug) {
  const saved = getSetting(`onboarding:${slug}`) || {};
  return DEFAULT_STEPS.map(([id, label]) => ({ id, label, done: !!saved[id]?.done, note: saved[id]?.note || '' }));
}
export function setOnboarding(slug, id, patch) {
  const saved = getSetting(`onboarding:${slug}`) || {};
  saved[id] = { ...(saved[id] || {}), ...patch, at: now() };
  setSetting(`onboarding:${slug}`, saved);
  changed('clients');
  return onboarding(slug);
}

// Import a month plan: one planned post per day (stage idea, with a date). Days that already have a post are skipped.
export async function importPlan(slug, entries, { replacePlanned = false } = {}) {
  const items = listItems().filter((i) => i.client === slug);
  let added = 0, skipped = 0;
  for (const e of entries) {
    const at = new Date(`${e.date}T${e.time || getSetting('default_post_time') || '10:00'}:00`);
    const sameDay = items.filter((i) => i.scheduled_at && ymd(new Date(i.scheduled_at)) === e.date);
    if (sameDay.some((i) => !i.meta?.planned || !replacePlanned)) { skipped++; continue; }
    for (const old of sameDay) db.prepare('DELETE FROM items WHERE id = ?').run(old.id);
    const cover = e.cover ? await frameThumb(e.cover, e.coverAt ?? 0.4) : e.coverImage && fs.existsSync(e.coverImage) ? await thumbnail(e.coverImage, { mtime: fs.statSync(e.coverImage).mtimeMs }) : null;
    createItem({
      client: slug, title: e.title, kind: e.kind || 'reel', stage: e.stage || 'idea',
      hook: e.hook || '', notes: e.notes || '', captions: e.captions || {}, caption: e.captions?.instagram || '',
      scheduled_at: at.toISOString(), created_by: 'claude', sort: at.getTime(),
      meta: { planned: true, listing: e.listing || null, music: e.music || null, credit: e.credit || null, pillar: e.pillar || null, cover, ready: e.ready || null },
    });
    added++;
  }
  log('claude', 'planned', `Planned ${added} post${added === 1 ? '' : 's'} for ${parseProfile(slug).name}`, null, { client: slug });
  return { added, skipped };
}


// ---------- week files: titles, status, captions ----------
// One entry per "## <day> · <listing> · <format>" section. A day can hold more than one post,
// so this is a list, not a map by date (two posts on Tue 24 used to overwrite each other).
// Captions sit under "### Instagram" style headings, or "#### Instagram" under a
// "### Captions rewritten … (these replace the drafts above)" block. Headings marked "old draft" are ignored.
export function parseWeeks(slug) {
  const dir = path.join(REPO, 'clients', slug, 'weeks');
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const sec of text.split(/^## /m).slice(1)) {
      const head = sec.split('\n')[0];
      const date = head.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
      if (!date) continue;
      const parts = head.split(' · ').map((s) => s.trim());
      out.push({ date, title: parts[1] || null, format: parts[2] || '', kind: kindOf(parts[2]), keys: listingKeys(parts[1]),
        posted: /posted/i.test(head), approved: /approved/i.test(head), captions: sectionCaptions(sec), file: f });
    }
  }
  return out;
}

export function sectionCaptions(sec) {
  const plain = {}, rewritten = {};
  let inRewrite = false;
  for (const b of sec.split(/^(?=#{3,4} )/m).slice(1)) {
    const level = b.match(/^#+/)[0].length;
    const h = b.split('\n')[0].replace(/^#+\s*/, '');
    if (level === 3) inRewrite = /rewritten|replace the drafts/i.test(h);
    if (/old draft/i.test(h)) continue;
    const code = b.match(/```[a-z]*\n([\s\S]*?)```/)?.[1]?.trim();
    if (!code) continue;
    const into = inRewrite ? rewritten : plain;
    if (/instagram/i.test(h)) into.instagram = code;
    if (/facebook/i.test(h)) into.facebook = code;
    if (/linkedin/i.test(h)) into.linkedin = /facebook/i.test(h) ? code.split('\n').filter((l) => !/🔗|https?:\/\//.test(l)).join('\n') : code;
    if (/^X\b/.test(h)) into.x = code;
    if (/tiktok/i.test(h)) into.tiktok = code;
    if (/youtube/i.test(h)) into.youtube = code;
    if (/pinterest/i.test(h)) into.pinterest = code;
    if (/threads/i.test(h)) into.threads = code;
  }
  return { ...plain, ...rewritten };
}

// "Reel", "photo carousel (8 slides)", "NEW PRICE carousel" → reel / carousel; anything else → null.
function kindOf(s = '') {
  if (/\breel\b/i.test(s)) return 'reel';
  if (/carousel/i.test(s)) return 'carousel';
  return null;
}

// Street addresses in a heading or card title: "12 Main St, Old Town" → ["12 main"].
// Used to tell posts apart; a heading without an address never matches anything.
const NOT_STREET = /^(of|slides?|covers?|photos?|beds?|baths?|min|sec|seconds|days?|weeks?|k)$/i;
export function listingKeys(s = '') {
  const keys = new Set();
  for (const m of String(s || '').matchAll(/\b(\d{1,5})\s+([A-Za-z][A-Za-z'’.-]*)/g)) if (!NOT_STREET.test(m[2])) keys.add(`${m[1]} ${m[2].toLowerCase().replace(/[.’']/g, '')}`);
  return [...keys].sort();
}
const itemKeys = (it) => { const k = listingKeys(it.meta?.listing); return k.length ? k : listingKeys(it.title); };
const sameKeys = (a, b) => a.length > 0 && a.length === b.length && a.every((k, i) => k === b[i]);
const dayOf = (iso) => (iso ? ymd(new Date(iso)) : null);

// The week-file section that is this card's post: same listing, same format, same day as the card is scheduled.
// Anything less certain returns null and the card's captions are left alone.
export function sectionFor(item, sections) {
  const keys = itemKeys(item);
  const day = dayOf(item.scheduled_at);
  if (!keys.length || !day) return null;
  const hits = sections.filter((s) => s.date === day && s.kind === item.kind && sameKeys(keys, s.keys));
  return hits.length === 1 ? hits[0] : null;
}

// Stages where the captions are the owner's or already out: never touched by a scan.
const LOCKED_STAGES = ['approved', 'scheduled', 'publishing', 'published', 'failed'];
const hashOf = (captions) => JSON.stringify(Object.keys(captions).sort().map((k) => [k, captions[k]]));

// Should the scan refresh this card's captions from the week file? Returns the patch, or null.
// Only when the section is confidently this post, the card is still a draft, the owner hasn't edited it,
// and the week file's text changed since the scan last read it (so captions written in the HQ survive).
export function captionRefresh(item, sections) {
  if (item.meta?.edited || LOCKED_STAGES.includes(item.stage)) return null;
  const s = sectionFor(item, sections);
  if (!s || !Object.keys(s.captions).length) return null;
  const hash = hashOf(s.captions);
  const sync = { file: s.file, date: s.date, hash };
  const last = item.meta?.weekSync;
  if (!last) return { meta: { ...item.meta, weekSync: sync } }; // first look: remember the text, change nothing
  if (last.hash === hash) return null;
  if (hashOf(item.captions || {}) === hash) return { meta: { ...item.meta, weekSync: sync } };
  return { captions: s.captions, caption: s.captions.instagram || item.caption, meta: { ...item.meta, weekSync: sync } };
}

// ---------- Drive 01 Weekly ----------
export function driveFolder(client) {
  const root = driveRoot();
  if (!fs.existsSync(root)) return null;
  // The folder named exactly like the client, else the first one holding their last name.
  const dirs = fs.readdirSync(root).filter((d) => !d.startsWith('.'));
  const last = client.name.split(' ').at(-1).toLowerCase();
  const hit = dirs.find((d) => d.toLowerCase() === client.name.toLowerCase()) || dirs.find((d) => d.toLowerCase().includes(last));
  return hit ? path.join(root, hit) : null;
}

// yearHint: a year, or the Monday a week folder starts (a "Jan2" file in the week of Dec 28 is next year).
function dateFrom(name, yearHint) {
  let m = name.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = name.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?(\d{1,2})\b/i);
  if (!m) return null;
  const mon = MONTHS[m[1].toLowerCase()];
  if (yearHint instanceof Date) return new Date(yearHint.getFullYear() + (mon < yearHint.getMonth() ? 1 : 0), mon, +m[2]);
  let y = yearHint || new Date().getFullYear();
  if (!yearHint && mon > new Date().getMonth() + 2) y -= 1;
  return new Date(y, mon, +m[2]);
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function entries(weekly) {
  const out = [];
  const visit = (dir, yearHint, depth) => {
    for (const name of fs.readdirSync(dir).sort(natural)) {
      if (name.startsWith('.') || name.startsWith('_') || /\.(zip|gdoc|gsheet|txt|md)$/i.test(name)) continue;
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory() && depth === 0 && name === PAST) { visit(p, null, 0); continue; } // weekfolders.js
      const start = st.isDirectory() && depth === 0 ? weekStart(name) : null; // "2026-11-30 · Nov 30–Dec 6" or "2026-Nov 30-Dec 6"
      if (start) { visit(p, start, 1); continue; }
      const date = dateFrom(name, yearHint);
      if (!date) continue;
      if (st.isFile() && !isMedia(name)) continue;
      out.push({ path: p, name, date, dir: st.isDirectory() });
    }
  };
  visit(weekly, null, 0);
  return out;
}

// Quick file list without opening anything (opening a Drive file downloads it). Thumbnails come later, in the queue.
const quick = (p) => { const st = fs.statSync(p); return { path: p, name: path.basename(p), type: VIDEO_EXT.test(p) ? 'video' : 'image', size: st.size, mtime: st.mtimeMs }; };
const queue = [];
let draining = false;
function enqueue(id) { queue.push(id); drain(); }
async function drain() {
  if (draining) return;
  draining = true;
  while (queue.length) {
    const id = queue.shift();
    const item = getItem(id);
    if (!item) continue;
    let media = item.media, changedAny = false;
    for (const [i, m] of media.entries()) {
      if (m.thumb || m.cloud === 'skip') continue;
      if (m.type === 'image' && i > 0 && media.length > 6 && i > 5) continue; // first slides are enough for previews
      const full = await probe(m.path).catch(() => null);
      if (!full || full.cloud) continue; // cloud-only video: leave the placeholder
      media = media.map((x, j) => (j === i ? { ...x, ...full } : x));
      changedAny = true;
    }
    if (changedAny) updateItem(id, { media });
  }
  draining = false;
}

function mediaFor(e) {
  if (!e.dir) return [quick(e.path)];
  const files = [];
  const walk = (d, depth) => {
    for (const f of fs.readdirSync(d).sort(natural)) {
      if (f.startsWith('.') || f.startsWith('_')) continue;
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) { if (depth < 1) walk(p, depth + 1); }
      else if (isMedia(f)) files.push(p);
    }
  };
  walk(e.path, 0);
  return files.slice(0, 20).map(quick);
}

function titleFrom(e, client) {
  const n = e.name.replace(/\.(mp4|mov|m4v)$/i, '');
  const typed = n.match(/^\d{4}-\d{2}-\d{2}\s+\w{3}\s+-\s+(Reel|Carousel|Post|Story)\s+-\s+(.+)$/i);
  if (typed) return { title: typed[2], kind: typed[1].toLowerCase() };
  const stripped = n.replace(new RegExp(`^${client.name.split(' ')[0]}[^–-]*[–-]\\s*`, 'i'), '').replace(/\s*[–-]\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?\d{1,2}$/i, '').trim();
  return { title: /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?\d{1,2}$/i.test(stripped) ? null : stripped, kind: null };
}

// "…/Nov25 v2.mp4" and "…/Nov25.mp4" are versions of one post; "…/Nov23" (slides folder) and "…/Nov23.mp4" are not.
// The same post in the client's folder or the internal one, under an old or new week name, in Past weeks or not.
function weekNorm(p) {
  const m = p.match(/^(?:.*\/)?01 Weekly\/(?:Past weeks\/)?([^/]+)(\/.*)?$/); // full paths and "01 Weekly/…" notes
  if (!m) return p;
  const s = weekStart(m[1]);
  return `WEEK:${s ? ymd(s) : m[1]}${m[2] || ''}`;
}
function versionKey(p) {
  p = weekNorm(p);
  const ext = /^\.[a-z0-9]{2,4}$/i.test(path.extname(p)) ? path.extname(p) : ''; // folders (carousel slides) have none
  const base = path.basename(p, ext).replace(/(\s+(v\d+|copy|final)|\s*\(\d+\))$/i, '').trim().toLowerCase();
  return `${path.dirname(p)}/${base}|${ext.toLowerCase()}`;
}

// A card that already stands for this Drive file: it uses the file (or an earlier version of it) as its media,
// or Claude made it for the same day and format before the file existed (and nothing says it's another listing).
export function existingCardFor(e, kind, keys, items) {
  const key = versionKey(e.path);
  const day = ymd(e.date);
  // A card can own a Drive file without using it as media (missing this made duplicate cards on the calendar):
  // its video plays from the local export because the Drive copy is cloud-only (meta.driveFile), or its slides live
  // in HQ uploads and the card has moved to another day (meta.driveFolder). Match those by the file's week folder + name.
  const rel = `${path.basename(path.dirname(e.path))}/${e.name}`;
  const owns = (i) => [i.meta?.driveFile, i.meta?.driveFolder].some((v) => typeof v === 'string' && (v.includes(rel) || v.includes(e.path) || weekNorm(v) === weekNorm(e.path)));
  return items.find(owns) || items.find((i) => [i.source_dir, ...(i.media || []).map((m) => m.path)].filter(Boolean)
    .some((p) => p === e.path || p.startsWith(e.path + '/') || versionKey(p) === key))
    || items.find((i) => !i.source_dir && dayOf(i.scheduled_at) === day && i.kind === kind && (!keys.length || !itemKeys(i).length || sameKeys(keys, itemKeys(i))));
}

// dryRun: report what the scan would do and change nothing.
export async function scanClient(slug, { dryRun = false } = {}) {
  const client = parseProfile(slug);
  if (client.house) return { slug, added: 0, updated: 0 };
  const folder = driveFolder(client);
  const weekly = folder && path.join(folder, '01 Weekly');
  if (!weekly || !fs.existsSync(weekly)) return { slug, added: 0, updated: 0, folder };
  const internalWeekly = weekRoots(folder).internal; // drafts not approved yet (weekfolders.js)
  const sections = parseWeeks(slug);
  const items = listItems().filter((i) => i.client === slug);
  const known = new Map(items.filter((i) => i.source_dir).map((i) => [i.source_dir, i]));
  const claimed = new Set(items.map((i) => sectionFor(i, sections)).filter(Boolean)); // sections that already have their card
  const today = ymd(new Date());
  const time = getSetting('default_post_time') || '10:00';
  let added = 0, updated = 0;
  const changes = [];
  const from = Date.now() - (getSetting('client_scan_days') || 35) * 864e5;
  const list = [...entries(weekly), ...(internalWeekly && fs.existsSync(internalWeekly) ? entries(internalWeekly) : [])]
    // Cover images saved next to a post (e.g. "Nov28 Kitchen cover.jpg") are not posts of their own.
    .filter((e) => e.date.getTime() >= from && !/not approved|rejected|unused|old version|\bcover\b/i.test(e.name))
    .sort((a, b) => b.date - a.date);
  for (const e of list) {
    const day = ymd(e.date);
    const existing = known.get(e.path);
    if (existing) {
      // Captions come from the week file only when it is confidently this card's post (see captionRefresh).
      const patch = captionRefresh(existing, sections);
      if (patch) {
        if (!dryRun) updateItem(existing.id, patch);
        if (patch.captions) { updated++; changes.push({ id: existing.id, title: existing.title, action: 'captions', from: patch.meta.weekSync }); }
        else changes.push({ id: existing.id, title: existing.title, action: 'remember-week-text' });
      }
      continue;
    }
    const media = mediaFor(e);
    if (!media.length) continue;
    const t = titleFrom(e, client);
    let kind = t.kind || (media.some((m) => m.type === 'video') && media.length === 1 ? 'reel' : media.length > 1 ? 'carousel' : 'post');
    if (kind === 'post' && media[0]?.type === 'video') kind = 'reel';
    const keys = listingKeys(t.title);
    const dup = existingCardFor(e, kind, keys, items);
    if (dup) { changes.push({ id: dup.id, title: dup.title, action: 'skip-existing-card', file: e.name }); continue; }
    // Captions for a new card: the section with this file's listing, or (no listing in the file name)
    // the only section of this format on this day that no other card has claimed. Otherwise none.
    const sameDay = sections.filter((s) => s.date === day && s.kind === kind);
    const w = keys.length ? (sameDay.filter((s) => sameKeys(keys, s.keys)).length === 1 ? sameDay.find((s) => sameKeys(keys, s.keys)) : null)
      : sameDay.length === 1 && !claimed.has(sameDay[0]) ? sameDay[0] : null;
    const past = day < today;
    const [h, mi] = time.split(':').map(Number);
    const at = new Date(e.date); at.setHours(h, mi, 0, 0);
    const card = {
      client: slug, title: w?.title || t.title || `${kind[0].toUpperCase() + kind.slice(1)} · ${e.date.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}`,
      kind, stage: past ? 'published' : w?.approved ? 'approved' : 'review',
      media, source_dir: e.path, captions: w?.captions || {}, caption: w?.captions?.instagram || '',
      scheduled_at: at.toISOString(), published_at: past ? at.toISOString() : null,
      meta: { from: 'drive', handPosted: past, confirmed: !!w?.posted, week: w?.file || null, ...(w ? { weekSync: { file: w.file, date: w.date, hash: hashOf(w.captions) } } : {}) },
      created_by: 'claude', sort: at.getTime(),
    };
    changes.push({ action: 'create', title: card.title, file: e.name, captionsFrom: w ? `${w.file} ${w.date}` : null });
    if (dryRun) continue;
    const created = createItem(card);
    items.push(created);
    if (w) claimed.add(w);
    enqueue(created.id);
    added++;
  }
  if (dryRun) return { slug, added, updated, folder, changes, dryRun: true, tidy: tidyWeekly(slug, folder, { dryRun: true }) };
  for (const it of listItems().filter((i) => i.client === slug && i.media.some((m) => !m.thumb && m.type === 'image'))) if (!queue.includes(it.id)) enqueue(it.id);
  if (added) log('system', 'imported', `${added} post${added > 1 ? 's' : ''} from ${client.name}'s Drive`, null, { client: slug });
  let tidy = null;
  try { tidy = tidyWeekly(slug, folder); } catch (e) { tidy = { error: e.message }; }
  if (updated) log('system', 'captions', `Refreshed captions on ${updated} ${client.name} post${updated > 1 ? 's' : ''} from the week files`, null, { client: slug });
  return { slug, added, updated, folder, changes, tidy };
}

// After a card changes stage: show or hide its files in the client's Drive at once (weekfolders.js).
export function tidyClientWeekly(slug) {
  const client = parseProfile(slug);
  if (client.house) return null;
  return tidyWeekly(slug, driveFolder(client));
}

export async function scanAllClients(opts) {
  const out = [];
  for (const c of listClients()) out.push(await scanClient(c.slug, opts).catch((e) => ({ slug: c.slug, error: e.message })));
  return out;
}

// ---------- per-client numbers ----------
export function clientSummary(slug, month) {
  const items = listItems().filter((i) => i.client === slug);
  const [y, m] = (month || ymd(new Date()).slice(0, 7)).split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const inMonth = items.filter((i) => { const d = i.scheduled_at || i.published_at; if (!d) return false; const x = new Date(d); return x.getFullYear() === y && x.getMonth() === m - 1; });
  const filled = new Set(inMonth.map((i) => new Date(i.scheduled_at || i.published_at).getDate())).size;
  const since = Date.now() - 30 * 864e5;
  const leads = db.prepare('SELECT * FROM leads WHERE client = ? ORDER BY created_at DESC').all(slug);
  const recent = leads.filter((l) => Date.parse(l.created_at) > since);
  const stats = db.prepare('SELECT * FROM client_stats WHERE client = ? ORDER BY day').all(slug);
  const f30 = stats.filter((s) => Date.parse(s.day) >= since);
  return {
    month: `${y}-${String(m).padStart(2, '0')}`, days, filled,
    bank: items.filter((i) => ['approved', 'review'].includes(i.stage) && !i.scheduled_at).length,
    followers: stats.at(-1)?.followers ?? null,
    newFollowers: f30.length > 1 ? f30.at(-1).followers - f30[0].followers : null,
    followerSeries: stats.slice(-30).map((s) => s.followers),
    leads30: recent.length,
    hot30: recent.filter((l) => ['hot', 'booked'].includes(l.stage)).length,
    booked30: recent.filter((l) => l.stage === 'booked').length,
    // Cumulative funnel: every lead counts as "new"; engaged includes hot + booked, and so on.
    funnel: ['new', 'engaged', 'hot', 'booked'].map((s, i) => ({ stage: s, n: recent.filter((l) => ['new', 'engaged', 'hot', 'booked'].indexOf(l.stage) >= i).length })),
    leads,
  };
}

export async function syncClientFollowers() {
  for (const c of listClients().filter((x) => !x.house && IG.connected(x.slug))) {
    try {
      const p = await IG.me(c.slug);
      db.prepare('INSERT INTO client_stats(client, day, followers) VALUES(?,?,?) ON CONFLICT(client, day) DO UPDATE SET followers = excluded.followers')
        .run(c.slug, ymd(new Date()), p.followers_count ?? null);
    } catch {}
  }
  changed('clients');
}

// ---------- leads ----------
export function addLead(b) {
  const id = newId();
  db.prepare('INSERT INTO leads(id, client, name, handle, source, stage, listing, note, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id, b.client, b.name || b.handle || 'Lead', b.handle || null, b.source || 'instagram_dm', b.stage || 'new', b.listing || null, b.note || null, b.created_at || now(), now());
  log(b.actor || 'owner', 'lead', `New lead for ${b.client}: ${b.name || b.handle}`, null, { client: b.client });
  return db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
}
export function updateLead(id, b) {
  const keys = ['stage', 'note', 'listing', 'name', 'handle'].filter((k) => b[k] !== undefined);
  if (keys.length) db.prepare(`UPDATE leads SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => b[k]), now(), id);
  changed('clients');
  return db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
}

// ---------- captions, written by Claude Code with the repo's captions skill ----------
const writing = new Set();
export const isWriting = (id) => writing.has(id);

export function writeCaptions(id, ask = '', only = null) {
  const item = getItem(id);
  if (!item) throw new Error('Not found');
  if (writing.has(id)) return;
  const client = parseProfile(item.client);
  const platforms = only?.length ? client.platforms.filter((p) => only.includes(p)) : client.platforms;
  if (!platforms.length) return;
  const prompt = [
    `Write social captions for one ${client.name} post. You are in this business's HQ folder.`,
    `Follow CLAUDE.md and .claude/skills/captions/SKILL.md. Read clients/${item.client}/profile.md (Voice, Captions, Posting rules), clients/${item.client}/examples.md if it exists, memory.md if it exists, and the 2 most recent files in clients/${item.client}/weeks/ so you don't repeat an opener or call to action.`,
    `Never invent facts. Use only what the files, the links in the profile (you may fetch them) or the post details below state; leave a detail out if it isn't verified.`,
    `Post: ${JSON.stringify({ title: item.title, kind: item.kind, date: item.scheduled_at, hook: item.hook, notes: item.notes, script: item.script, slides: item.media.length, current: item.captions })}`,
    ask ? `The owner's note for this version: ${ask}` : '',
    `Platforms: ${platforms.join(', ')}.`,
    `Reply with ONLY a JSON object whose keys are exactly: ${platforms.map((p) => JSON.stringify(p)).join(', ')}. Each value is the final caption text. No markdown fences, no commentary.`,
  ].filter(Boolean).join('\n\n');
  writing.add(id);
  changed('items');
  log('claude', 'writing', `Writing ${platforms.length} caption${platforms.length > 1 ? 's' : ''} for “${item.title}”`, id);
  const claude = [path.join(process.env.HOME, '.local/bin/claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude'].find((p) => fs.existsSync(p)) || 'claude';
  const p = spawn(claude, ['-p', prompt, '--output-format', 'json', '--allowedTools', 'Read,Glob,Grep,WebFetch'], { cwd: REPO, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  const timer = setTimeout(() => p.kill('SIGTERM'), 4 * 60e3);
  p.on('close', (code) => {
    clearTimeout(timer);
    writing.delete(id);
    try {
      const res = JSON.parse(out);
      if (res.is_error) throw new Error(/not logged in/i.test(res.result || '') ? 'Claude Code is not signed in on this Mac. Open Terminal, run `claude`, then type /login once.' : String(res.result || 'Claude error'));
      const text = String(res.result || '');
      const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      const caps = Object.fromEntries(Object.entries(json).filter(([k, v]) => PLATFORMS.includes(k) && typeof v === 'string'));
      const cur = getItem(id);
      updateItem(id, { captions: { ...cur.captions, ...caps }, caption: caps.instagram || cur.caption, meta: { ...cur.meta, edited: false, captionsBy: 'claude' } });
      log('claude', 'captions', `Wrote captions for “${item.title}”: ${Object.keys(caps).join(', ')}`, id);
    } catch (e) {
      log('system', 'failed', `Caption writing failed for “${item.title}”: ${(e.message || err || out).slice(0, 200)}`, id);
    }
    changed('items');
  });
}
