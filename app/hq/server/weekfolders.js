// A client's Drive "01 Weekly" folder is shared with the client. This week should be at the top, sorted by date rather
// than by month name, and content the owner hasn't approved stays hidden. So, on every client scan and whenever a card
// changes stage:
//   1. Week folders are named date first, "2026-11-30 · Nov 30–Dec 6", so Drive's A→Z order is date order.
//   2. Weeks that have ended move into "Past weeks/", so the top of 01 Weekly is this week (then next week).
//   3. A post that isn't finished yet (idea, script, produce) lives in the same place under "<Internal (not shared)>/
//      Clients/<client>/01 Weekly/" and moves into the client's folder the moment its card is in Review, before the
//      owner approves it, so the client's folder is ready without waiting on approval. Cover options ("1 option B …") and _removed
//      stay internal. Weeks that have ended are never touched: what's there was delivered.
//   4. Each post sits in its own day folder (the video or slides + a "Caption" Google Doc).
// Nothing is deleted or overwritten: a move whose target exists is skipped and reported. Card paths follow every move.
import fs from 'node:fs';
import path from 'node:path';
import { listItems, updateItem, log } from './db.js';
import { internalOf } from './config.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = Object.fromEntries(MON.map((m, i) => [m.toLowerCase(), i]));
export const PAST = 'Past weeks';
const SHOWN = new Set(['review', 'approved', 'scheduled', 'publishing', 'published', 'failed']);
// Files a client never sees, even in a shown day folder: old exports (_removed) and cover options the owner hasn't picked.
const internalOnly = (f) => f.startsWith('_') || /\boption\b/i.test(f);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// "2026-11-30 · Nov 30–Dec 6" (new) or "2026-Nov 30-Dec 6" / "2026-Dec 7-13" (old) → the Monday it starts.
export function weekStart(name) {
  let m = name.match(/^(\d{4})-(\d{2})-(\d{2}) · /);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = name.match(/^(\d{4})-([A-Za-z]{3})[a-z]*\.? ?(\d{1,2})\b/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined && !/^\d{4}-\d{2}-\d{2}/.test(name)) return new Date(+m[1], MONTHS[m[2].toLowerCase()], +m[3]);
  return null;
}
export const isWeekName = (name) => !!weekStart(name);

// The week's last day as its name says ("2026-Oct 11-18" ends on the 18th), else six days on.
export function weekEnd(name) {
  const start = weekStart(name);
  if (!start) return null;
  const m = name.replace(/^\d{4}-(\d{2}-\d{2} · )?/, '').match(/^[A-Za-z]{3}[a-z]*\.? ?\d{1,2}\s*[-–]\s*(?:([A-Za-z]{3})[a-z]*\.?[- ]?)?(\d{1,2})\b/);
  if (!m) return addDays(start, 6);
  const mon = m[1] ? MONTHS[m[1].toLowerCase()] : start.getMonth();
  if (mon === undefined) return addDays(start, 6);
  const end = new Date(start.getFullYear() + (mon < start.getMonth() ? 1 : 0), mon, +m[2]);
  return end >= start && end - start < 14 * 864e5 ? end : addDays(start, 6);
}

export function weekName(start, end = addDays(start, 6)) {
  const tail = end.getMonth() === start.getMonth() ? `${end.getDate()}` : `${MON[end.getMonth()]} ${end.getDate()}`;
  return `${ymd(start)} · ${MON[start.getMonth()]} ${start.getDate()}–${tail}`;
}

// Where a week folder belongs under a 01 Weekly root.
function weekHome(root, w, today) {
  const ended = ymd(w.end) < today;
  return path.join(root, ...(ended ? [PAST] : []), weekName(w.start, w.end));
}
const weekOf = (name) => { const start = weekStart(name); return start && { start, end: weekEnd(name) }; };

// The same place under the other root ("<Clients>/<c>/01 Weekly/…" ⇄ "<Internal>/<Clients>/<c>/01 Weekly/…", hq.config.json).
export function roots(clientFolder) {
  const shared = path.join(clientFolder, '01 Weekly');
  const i = internalOf(clientFolder);
  const internal = i ? path.join(i, '01 Weekly') : null;
  return { shared, internal };
}

// "…/01 Weekly/[Past weeks/]<week>/rest" → { root, start, rest } (rest may be '' for the week folder itself).
function locate(p, R) {
  for (const root of [R.shared, R.internal].filter(Boolean)) {
    if (!p.startsWith(root + '/')) continue;
    let parts = p.slice(root.length + 1).split('/');
    if (parts[0] === PAST) parts = parts.slice(1);
    const w = parts[0] && weekOf(parts[0]);
    return { root, w, rest: w ? parts.slice(1).join('/') : parts.join('/'), loose: !w };
  }
  return null;
}

// "Dec10 Kitchen", "Dec5 Tour.mp4", "dec4.mp4" → that day (in the week's year; Jan in a December week is next year).
function fileDate(name, start) {
  const m = name.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?(\d{1,2})\b/i);
  if (!m) return null;
  const mon = MONTHS[m[1].toLowerCase()];
  const y = start ? start.getFullYear() + (mon < start.getMonth() ? 1 : 0) : new Date().getFullYear();
  return ymd(new Date(y, mon, +m[2]));
}
const empty = (d) => fs.readdirSync(d).every((f) => f === '.DS_Store');

export function tidyWeekly(slug, clientFolder, { dryRun = false } = {}) {
  if (!clientFolder) return { slug, moves: [] };
  const R = roots(clientFolder);
  const today = ymd(new Date());
  const moves = [], skipped = [];
  const move = (from, to, why) => {
    if (from === to) return true;
    if (fs.existsSync(to)) {
      // Same week folder under two names: merge child by child.
      if (fs.statSync(from).isDirectory() && fs.statSync(to).isDirectory()) {
        let all = true;
        for (const f of fs.readdirSync(from)) if (f !== '.DS_Store') all = move(path.join(from, f), path.join(to, f), why) && all;
        if (all && !dryRun && empty(from)) { try { fs.rmSync(path.join(from, '.DS_Store'), { force: true }); fs.rmdirSync(from); } catch {} }
        return all;
      }
      skipped.push({ from, to, why: 'target exists' });
      return false;
    }
    moves.push({ from, to, why });
    if (!dryRun) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
    return true;
  };

  // 1–2. Names and Past weeks, under both roots.
  for (const root of [R.shared, R.internal].filter((r) => r && fs.existsSync(r))) {
    const weekDirs = [];
    for (const parent of [root, path.join(root, PAST)].filter((d) => fs.existsSync(d))) {
      for (const name of fs.readdirSync(parent)) {
        const p = path.join(parent, name);
        const w = weekOf(name);
        if (w && fs.statSync(p).isDirectory()) weekDirs.push({ p, w });
      }
    }
    for (const d of weekDirs) move(d.p, weekHome(root, d.w, today), 'name');
  }

  // 3. Each card's files: shown when approved, hidden when not (current and future weeks only).
  const pathMap = new Map(moves.map((m) => [m.from, m.to]));
  const mapped = (p) => { for (const [a, b] of pathMap) if (p === a || p.startsWith(a + '/')) return b + p.slice(a.length); return p; };
  const items = listItems().filter((i) => i.client === slug);
  for (const it of items) {
    const waiting = it.meta?.clientReview?.status === 'waiting'; // sent to the client for their own yes: they see it
    const show = SHOWN.has(it.stage) || waiting;
    const owned = new Set([it.source_dir, it.meta?.driveFile, it.meta?.driveFolder, ...(it.media || []).map((m) => m.path)]
      .filter((p) => typeof p === 'string').map(mapped));
    // A carousel's slides sit in a day folder ("Dec10 Kitchen/1.png"): move the folder, not slide by slide.
    const units = new Set();
    for (const p of owned) {
      const at = locate(p, R);
      if (!at || !at.rest) continue;
      const top = at.rest.split('/')[0];
      if (top.startsWith('_') || top.startsWith('.')) continue; // _removed and the like stay where they are
      const unitPath = at.loose ? path.join(at.root, top) : path.join(weekHome(at.root, at.w, today), top);
      units.add(JSON.stringify({ unitPath, root: at.root, w: at.w && { start: +at.w.start, end: +at.w.end }, top }));
    }
    for (const u of [...units].map((s) => JSON.parse(s))) {
      const w = u.w && { start: new Date(u.w.start), end: new Date(u.w.end) };
      // Only posts still to come are hidden (tomorrow on): anything dated today or earlier may already be out,
      // whatever its card says (hand-posted cards often stay in Review).
      const fileDay = fileDate(u.top, w?.start);
      const cardDay = it.scheduled_at ? ymd(new Date(it.scheduled_at)) : null;
      const upcoming = [fileDay, cardDay].filter(Boolean).every((d) => d > today) && (fileDay || cardDay);
      const inShared = u.root === R.shared;
      if (!dryRun && !fs.existsSync(u.unitPath)) continue;
      if (inShared && !show && upcoming && R.internal) {
        const to = w ? path.join(weekHome(R.internal, w, today), u.top) : path.join(R.internal, u.top);
        if (move(u.unitPath, to, `hide: ${it.stage} (${it.id})`)) pathMap.set(u.unitPath, to);
      } else if (!inShared && show) {
        const to = w ? path.join(weekHome(R.shared, w, today), u.top) : path.join(R.shared, u.top);
        // A day folder's own _removed/ (old exports) stays internal: never into the client's folder
        // (otherwise an approved move would carry old versions into the client's shared folder).
        const isDir = fs.existsSync(u.unitPath) && fs.statSync(u.unitPath).isDirectory();
        const hidden = isDir ? fs.readdirSync(u.unitPath).filter(internalOnly) : [];
        if (hidden.length) {
          let all = true;
          for (const f of fs.readdirSync(u.unitPath)) if (!internalOnly(f) && f !== '.DS_Store') all = move(path.join(u.unitPath, f), path.join(to, f), `show: ${it.stage} (${it.id})`) && all;
          if (all) pathMap.set(u.unitPath, to);
        } else if (move(u.unitPath, to, `show: ${it.stage} (${it.id})`)) pathMap.set(u.unitPath, to);
      }
    }
  }

  // 4. Every post sits in its own day folder, like a carousel's slides: "Dec4 Five Things/Dec4 Five Things.mp4" next to
  //    its "Caption" Google Doc (Claude makes the Doc with the Drive connector), so each day holds the file and its caption.
  //    Weeks that have ended stay as they were delivered.
  const captionDocsMissing = [];
  const abs = (p) => (p.startsWith('01 Weekly/') ? path.join(clientFolder, p) : p); // meta.driveFile is sometimes "01 Weekly/…"
  for (const it of items) {
    const owned = new Set([it.source_dir, it.meta?.driveFile, it.meta?.driveFolder, ...(it.media || []).map((m) => m.path)]
      .filter((p) => typeof p === 'string').map(abs));
    for (const orig of owned) {
      const p = mapped(orig);
      const at = locate(p, R);
      if (!at || !at.w || !at.rest || ymd(at.w.end) < today) continue;
      const top = at.rest.split('/')[0];
      if (top.startsWith('_') || top.startsWith('.')) continue;
      const dayDir = p.slice(0, p.length - at.rest.length) + top;
      if (!fs.existsSync(dryRun ? orig : p)) continue;
      if (!at.rest.includes('/') && fs.statSync(dryRun ? orig : p).isFile()) {
        if (!/\.(mp4|mov|m4v|jpe?g|png|heic|webp)$/i.test(top)) continue;
        const to = path.join(path.dirname(p), path.parse(top).name, top);
        if (move(p, to, `day folder (${it.id})`)) pathMap.set(p, to);
        continue;
      }
      // Already a day folder: does the client's copy have its caption?
      if (at.root === R.shared && fs.existsSync(dayDir) && !fs.readdirSync(dayDir).some((f) => /\.gdoc$/i.test(f))
        && !captionDocsMissing.some((c) => c.folder === dayDir)) captionDocsMissing.push({ id: it.id, folder: dayDir });
    }
  }

  // Future week folders left empty in the client's folder go too (their drafts are all hidden).
  if (fs.existsSync(R.shared) && R.internal) {
    for (const name of fs.readdirSync(R.shared)) {
      const w = weekOf(name), p = path.join(R.shared, name);
      if (!w || ymd(w.start) <= today || !fs.statSync(p).isDirectory()) continue; // only weeks that haven't started
      const left = fs.readdirSync(p).filter((f) => f !== '.DS_Store' && !moves.some((m) => m.from === path.join(p, f)));
      if (!left.length && !moves.some((m) => m.from === p)) move(p, weekHome(R.internal, w, today), 'hide: empty future week');
    }
  }

  // Card paths follow the moves.
  const allMoves = [...pathMap].map(([from, to]) => ({ from, to }));
  // Cards also note week folders as "01 Weekly/<week>/…" (meta.driveFile, notes): renamed weeks follow there too.
  const rel = (p) => { const i = p.indexOf('/01 Weekly/'); return i < 0 ? null : p.slice(i + 1); };
  for (const m of moves.filter((x) => x.why === 'name' || x.why.startsWith('day folder'))) if (rel(m.from) && rel(m.to)) allMoves.push({ from: rel(m.from), to: rel(m.to) });
  let cards = 0;
  if (allMoves.length && !dryRun) {
    const esc = (s) => JSON.stringify(s).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const it of listItems().filter((i) => i.client === slug)) {
      const patch = {};
      for (const field of ['media', 'source_dir', 'meta']) {
        let s = JSON.stringify(it[field] ?? null);
        const before = s;
        for (const { from, to } of allMoves) s = s.replace(new RegExp(esc(from) + '(?=[/"])', 'g'), JSON.stringify(to).slice(1, -1));
        if (s !== before) patch[field] = JSON.parse(s);
      }
      if (Object.keys(patch).length) { updateItem(it.id, patch); cards++; }
    }
    const hid = moves.filter((m) => m.why.startsWith('hide')).length, shown = moves.filter((m) => m.why.startsWith('show')).length;
    const named = moves.filter((m) => m.why === 'name').length, wrapped = moves.filter((m) => m.why.startsWith('day folder')).length;
    log('system', 'drive', `Drive 01 Weekly tidied: ${[named && `${named} week folder${named > 1 ? 's' : ''} renamed or filed`, hid && `${hid} unapproved hidden`, shown && `${shown} approved shown`, wrapped && `${wrapped} put in day folders`].filter(Boolean).join(', ')}`, null, { client: slug });
  }
  return { slug, moves, skipped, cards, dryRun, captionDocsMissing };
}
