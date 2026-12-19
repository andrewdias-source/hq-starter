// Edit text on a calendar carousel (post viewer → Edit text): the owner drags a text block, resizes it or rewrites it,
// and HQ renders that slide again, so text placement can be adjusted on any slide of any client's carousel.
// Every slide the carousel renderer makes keeps its page in <card folder>/_pages/
// <slide>.html, photos beside it. Edits live in _pages/edits.json, by slide name, so a rebuild of the carousel applies
// them again. Old images go to _removed/, never deleted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getItem, updateItem, log } from './db.js';
import { probe } from './media.js';
import { removedDir } from './removedbin.js';

const run = promisify(execFile);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const nameOf = (m) => path.parse(m.name || path.basename(m.path)).name;
const pagesOf = (m) => path.join(path.dirname(m.path), '_pages');
const readEdits = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'edits.json'), 'utf8')); } catch { return {}; } };
// A carousel in two languages (meta.translation: an English version beside the French one that posts). The owner edits
// the English only: the English slide opens in the editor, and every move,
// size and delete goes on the card's own slide (the French one that posts) too. New words stay in their language.
const twinOf = (item, m) => (m?.path ? item?.meta?.translation?.media?.find((t) => t.path && path.basename(t.path) === path.basename(m.path)) : null) || null;
const hasPage = (m) => !!m?.path && fs.existsSync(path.join(pagesOf(m), `${nameOf(m)}.html`));
const PLACE = ['dx', 'dy', 'scale', 'hidden'];
const pick = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => keys.includes(k)));

// Which slides of a card can be edited: [{index, page, edit}] (page = the file name inside /cardpages/<id>/<index>/).
export function slidePages(id) {
  const item = getItem(id);
  if (!item) throw Object.assign(new Error('No such post'), { status: 404 });
  const tr = item.meta?.translation;
  return (item.media || []).map((m, index) => {
    if (m.type === 'video' || !m.path) return null;
    const twin = twinOf(item, m);
    const e = hasPage(twin) ? twin : hasPage(m) ? m : null; // the slide the owner edits: the English one when there is one
    if (!e) return null;
    const name = nameOf(e);
    return { index, slot: e === twin ? `t${index}` : `${index}`, page: `${encodeURIComponent(name)}.html`, edit: readEdits(pagesOf(e))[name] || null,
      lang: e === twin ? tr.label || 'English' : null, also: e === twin ? tr.baseLabel || 'Français' : null };
  }).filter(Boolean);
}

// /cardpages/<id>/<index>/<file…>: the slide's page and its photos, only from inside that slide's _pages folder.
export function cardPageFile(p) {
  const [, , id, idx, ...rest] = p.split('/');
  const item = getItem(decodeURIComponent(id || ''));
  const t = /^t\d+$/.test(idx || ''); // t3: the English twin of slide 3
  const m = t ? twinOf(item, item?.media?.[+idx.slice(1)]) : item?.media?.[+idx];
  if (!m?.path || !rest.length) return null;
  const dir = pagesOf(m);
  const f = path.resolve(dir, ...rest.map(decodeURIComponent));
  return f.startsWith(dir + path.sep) ? f : null;
}

// A slide drawn before its photo arrived ends in rows of the page's plain background (#111): look at the last rows.
async function whole(png) {
  try {
    const { stdout } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-i', png, '-vf', 'crop=iw:6:0:ih-6', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 26 });
    if (!stdout.length) return true;
    let flat = 0;
    for (const v of stdout) if (Math.abs(v - 17) <= 2) flat++;
    return flat / stdout.length < 0.98;
  } catch { return true; }
}

function clean(blocks) {
  const out = {};
  for (const [k, e] of Object.entries(blocks || {}).slice(0, 30)) {
    if (!/^\d+$/.test(k) || !e) continue;
    const o = {};
    if (Math.round(+e.dx || 0)) o.dx = Math.round(+e.dx);
    if (Math.round(+e.dy || 0)) o.dy = Math.round(+e.dy);
    if (+e.scale && Math.abs(+e.scale - 1) > 0.005) o.scale = Math.min(Math.max(+e.scale, 0.4), 2.5);
    if (typeof e.text === 'string') o.text = e.text.slice(0, 600);
    if (e.hidden) o.hidden = true; // the box is deleted from the slide
    if (Object.keys(o).length) out[k] = o;
  }
  return out;
}

// Draw one slide again from its page with these edits, put the new picture in place (old one to _removed/), and
// write the edits beside the page so a rebuild keeps them. Returns the slide's fresh media info.
async function redraw(m, edit, tmp, tag) {
  const dir = pagesOf(m), name = nameOf(m);
  const w = 1080, h = m.w && m.h ? Math.round(1080 * m.h / m.w) : 1350;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const png = path.join(tmp, `${tag}.png`);
  // From the file, like the build script: over http a big photo can still be arriving when Chrome takes the picture,
  // and the slide can come out with a black strip at the bottom. Checked, and retried.
  const url = `file://${encodeURI(path.join(dir, `${name}.html`))}?o=${encodeURIComponent(JSON.stringify(edit || {}))}`;
  for (let tries = 1; ; tries++) {
    await run(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${w},${h}`,
      '--virtual-time-budget=10000', '--allow-file-access-from-files', `--screenshot=${png}`, url], { timeout: 120e3 });
    if (await whole(png)) break;
    if (tries === 3) throw new Error('The slide didn\'t draw completely (a photo was missing): not changed, try Save again');
  }
  const ext = path.extname(m.path).toLowerCase();
  let fresh = png;
  if (ext === '.jpg' || ext === '.jpeg') { fresh = path.join(tmp, `${tag}.jpg`); await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', png, '--out', fresh]); }
  const bin = removedDir(path.dirname(m.path));
  fs.mkdirSync(bin, { recursive: true });
  if (fs.existsSync(m.path)) fs.renameSync(m.path, path.join(bin, `${name} ${stamp}${ext}`));
  fs.copyFileSync(fresh, m.path);
  const edits = readEdits(dir);
  if (edit?.blocks && Object.keys(edit.blocks).length) edits[name] = edit; else delete edits[name];
  fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify(edits, null, 2));
  return { png, fresh, ext, stamp, info: await probe(m.path, { force: true }) };
}

export async function editCardSlide(id, index, body, port) {
  const item = getItem(id);
  if (!item) throw Object.assign(new Error('No such post'), { status: 404 });
  if (item.stage === 'published') throw new Error('This post is already live');
  const media = item.media || [];
  const n = +index, old = media[n];
  if (!old?.path) throw new Error('No such slide');
  const twin = twinOf(item, old);
  const two = hasPage(twin);
  if (!two && !hasPage(old)) throw new Error('This slide can\'t be edited: ask Claude to rebuild it');
  const blocks = clean(body?.blocks);
  const at = new Date().toISOString();
  // Two languages: the English edit as the owner made it; the French slide takes its moves, sizes and deletes, and keeps
  // its own words (a French text change Claude made stays).
  let baseEdit = { blocks, at };
  if (two) {
    const before = readEdits(pagesOf(old))[nameOf(old)]?.blocks || {};
    const mirrored = {};
    for (const k of new Set([...Object.keys(blocks), ...Object.keys(before)])) {
      const o = { ...pick(before[k], ['text']), ...pick(blocks[k], PLACE) };
      if (Object.keys(o).length) mirrored[k] = o;
    }
    baseEdit = { blocks: mirrored, at, from: 'english' };
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-slide-'));
  try {
    const tw = two ? await redraw(twin, { blocks, at }, tmp, 'en') : null;
    const { png, fresh, ext, stamp, info } = hasPage(old) ? await redraw(old, baseEdit, tmp, 'base') : {};
    const patch = {};
    if (info) patch.media = media.map((x, i) => (i === n ? { ...x, ...info } : x));
    if (tw) {
      const tr = item.meta.translation;
      patch.meta = { ...item.meta, translation: { ...tr, media: tr.media.map((x) => (x === twin ? { ...x, ...tw.info } : x)) } };
    }
    updateItem(id, patch);
    // The post's Drive folder holds the same slides as 1, 2, 3…: replace this one (old copy to the week's _removed/<post>/)
    let drive = null;
    const folder = item.meta?.driveFolder;
    if (info && folder && fs.existsSync(folder)) {
      const dst = [ext, '.png', '.jpg'].map((e) => path.join(folder, `${n + 1}${e}`)).find((f) => fs.existsSync(f));
      if (dst) {
        const b = path.join(removedDir(path.dirname(folder)), path.basename(folder));
        fs.mkdirSync(b, { recursive: true });
        fs.renameSync(dst, path.join(b, `${n + 1} ${stamp}${path.extname(dst)}`));
        if (path.extname(dst).toLowerCase() === ext.replace('.jpeg', '.jpg')) fs.copyFileSync(fresh, dst);
        else await run('sips', ['-s', 'format', path.extname(dst) === '.png' ? 'png' : 'jpeg', png, '--out', dst]);
        drive = dst;
      }
    }
    const tr = item.meta?.translation;
    const words = two && Object.values(blocks).some((b) => typeof b.text === 'string');
    log('owner', 'edited', `Slide ${n + 1} of “${item.title}”: text ${Object.keys(blocks).length ? 'moved or changed' : 'back to how Claude made it'}${two ? ` (${tr.label || 'English'}, placement copied to ${tr.baseLabel || 'Français'}${words ? `; new ${tr.label || 'English'} words still need the ${tr.baseLabel || 'Français'} version` : ''})` : ''}`, id);
    const cook = item.meta?.cook?.status;
    return { slide: n + 1, drive, both: two ? [tr.label || 'English', tr.baseLabel || 'Français'] : null, words,
      warn: cook && cook !== 'waiting' ? 'Already sent to Cook: Claude has to replace it there too' : null };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
