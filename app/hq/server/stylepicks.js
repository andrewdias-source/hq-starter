// Style picks: "which competitor style should this client's post copy?" Each pick lives in
// data/stylepicks/<client>/<pick id>/pick.json with its images beside it (built by the style-pick script).
// Swipe file → Looks → Style picks shows them (formats.js looksBoard); the owner's choice is saved back into pick.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR } from './env.js';
import { getItem, updateItem, log } from './db.js';
import { probe } from './media.js';
import { removedDir } from './removedbin.js';

const run = promisify(execFile);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const FONT_DIR = path.join(DATA_DIR, 'fonts'); // Instagram's fonts, copied from the Edits app

export const STYLEPICK_DIR = path.join(DATA_DIR, 'stylepicks');
const safe = (s) => /^[a-z0-9][a-z0-9._-]*$/i.test(s || '');

export function listStylePicks(slug) {
  if (!safe(slug)) return [];
  const dir = path.join(STYLEPICK_DIR, slug);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((id) => safe(id) && fs.existsSync(path.join(dir, id, 'pick.json')))
    .map((id) => {
      try { return { ...JSON.parse(fs.readFileSync(path.join(dir, id, 'pick.json'), 'utf8')), id }; } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
}

export async function saveStylePick(slug, id, body, port) {
  if (!safe(slug) || !safe(id)) throw new Error('bad pick');
  const f = path.join(STYLEPICK_DIR, slug, id, 'pick.json');
  if (!fs.existsSync(f)) throw new Error('no such pick');
  const pick = JSON.parse(fs.readFileSync(f, 'utf8'));
  if ('picked' in body) {
    if (body.picked !== null && !pick.styles.some((s) => s.key === body.picked)) throw new Error('no such style');
    pick.picked = body.picked;
    pick.picked_at = body.picked ? new Date().toISOString() : null;
  }
  if ('note' in body) pick.note = String(body.note || '').slice(0, 4000);
  // Remove a slide the owner doesn't need (a spare version, a cover option) or bring it back: kept in pick.json, never
  // deleted, so a removal can always be undone.
  if (body.slide) {
    const m = pick.styles.flatMap((s) => s.mine || []).find((x) => x.file === body.slide);
    if (!m) throw new Error('no such slide');
    if (body.removed) m.removed = new Date().toISOString(); else delete m.removed;
  }
  // Picking a style for a post puts that style on the post, so styles are approved in the app. pick.for.card set and
  // pick.for.apply true: the card's slides become the picked style's kept slides, in order, with the owner's edits.
  let card = null;
  if (body.picked && pick.for?.card && pick.for.apply) {
    pick.for.style = body.picked;
    card = await applyStyle(slug, id, pick, port).catch((e) => ({ error: e.message }));
  }
  fs.writeFileSync(f, JSON.stringify(pick, null, 2));
  return { ...pick, id, card };
}

// Render each kept slide of the picked style at the card's size (2x) into the card's folder as 1.jpg, 2.jpg…, with its page
// in _pages/ so it stays editable on the card. The card's old slides go to _removed/, never deleted.
async function applyStyle(slug, id, pick, port) {
  const item = getItem(pick.for.card);
  if (!item) return { error: `card ${pick.for.card} not found` };
  const style = pick.styles.find((x) => x.key === pick.for.style);
  const kept = (style?.mine || []).filter((x) => !x.removed && x.html);
  if (!kept.length) return { error: 'That style has no slides to put on the post' };
  const first = (item.media || []).find((m) => m.path);
  const dir = first ? path.dirname(first.path) : path.join(DATA_DIR, 'uploads', item.id);
  fs.mkdirSync(path.join(dir, '_pages', 'photos'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bin = removedDir(dir);
  fs.mkdirSync(bin, { recursive: true });
  for (const m of item.media || []) if (m.path && fs.existsSync(m.path)) fs.renameSync(m.path, path.join(bin, `${path.parse(m.name || m.path).name} ${stamp}${path.extname(m.path)}`));
  for (const f of fs.existsSync(path.join(dir, '_pages')) ? fs.readdirSync(path.join(dir, '_pages')) : []) {
    if (f.endsWith('.html')) fs.renameSync(path.join(dir, '_pages', f), path.join(bin, `page ${path.parse(f).name} ${stamp}.html`));
  }
  const src = path.join(STYLEPICK_DIR, slug, id);
  const media = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-apply-'));
  try {
    for (const [i, m] of kept.entries()) {
      const n = i + 1;
      const [w, h] = m.size || [1080, 1350];
      const edit = m.edit ? { dx: m.edit.dx || 0, dy: m.edit.dy || 0, ...(m.edit.boxes ? { boxes: m.edit.boxes } : {}) } : {};
      const png = path.join(tmp, `${n}.png`), jpg = path.join(dir, `${n}.jpg`);
      const url = `http://127.0.0.1:${port}/stylepicks/${slug}/${id}/${m.html}?o=${encodeURIComponent(JSON.stringify(edit))}`;
      await run(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${w},${h}`,
        '--virtual-time-budget=8000', `--screenshot=${png}`, url], { timeout: 120e3 });
      await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', png, '--out', jpg]);
      const page = fs.readFileSync(path.join(src, m.html), 'utf8');
      fs.writeFileSync(path.join(dir, '_pages', `${n}.html`), page);
      for (const ph of new Set([...page.matchAll(/photos\/([^"')]+?\.jpg)/g)].map((x) => x[1]))) {
        const from = path.join(src, 'photos', ph);
        if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dir, '_pages', 'photos', ph));
      }
      media.push(await probe(jpg, { force: true }));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  updateItem(item.id, { media, meta: { ...(item.meta || {}), look: `${pick.id} · ${style.key} ${style.name}` } });
  log('owner', 'picked', `Style ${style.key} (${style.name}) put on “${item.title}”`, item.id);
  return { id: item.id, slides: media.length };
}

// The owner edits a slide in the Styles tab: moves its text, changes the words or the size. The slide's page (written
// by its build script, copied here by the style-pick script) takes the edit as ?o={dx, dy, boxes: [{text, size}]}; HQ renders it again at 2x
// and replaces the slide's image. Rebuilding the pick keeps it.
export async function editSlide(slug, id, { file, dx = 0, dy = 0, boxes = [] }, port) {
  if (!safe(slug) || !safe(id)) throw new Error('bad pick');
  const f = path.join(STYLEPICK_DIR, slug, id, 'pick.json');
  if (!fs.existsSync(f)) throw new Error('no such pick');
  const pick = JSON.parse(fs.readFileSync(f, 'utf8'));
  const m = pick.styles.flatMap((s) => s.mine || []).find((x) => x.file === file);
  if (!m?.html) throw new Error('This slide can\'t be edited');
  const edit = { dx: Math.round(+dx || 0), dy: Math.round(+dy || 0) };
  const bx = (Array.isArray(boxes) ? boxes : []).slice(0, 12).map((b) => {
    if (!b) return null;
    const o = {};
    if (typeof b.text === 'string') o.text = b.text.slice(0, 600);
    if (+b.size) o.size = Math.min(Math.max(+b.size, 24), 200);
    return Object.keys(o).length ? o : null;
  });
  if (bx.some(Boolean)) edit.boxes = bx;
  const [w, h] = m.size || [1080, 1350];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-edit-'));
  try {
    const png = path.join(tmp, 's.png');
    const url = `http://127.0.0.1:${port}/stylepicks/${slug}/${id}/${m.html}?o=${encodeURIComponent(JSON.stringify(edit))}`;
    await run(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${w},${h}`,
      '--virtual-time-budget=8000', `--screenshot=${png}`, url], { timeout: 120e3 });
    await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', '-Z', '1440', png, '--out', path.join(STYLEPICK_DIR, slug, id, m.file)]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  delete m.move; // the first version kept only the offset
  if (edit.dx || edit.dy || edit.boxes) m.edit = { ...edit, at: new Date().toISOString() }; else delete m.edit;
  m.v = Date.now();
  fs.writeFileSync(f, JSON.stringify(pick, null, 2));
  const card = await toCard(slug, id, pick, m, edit, port).catch((e) => ({ error: e.message }));
  return { ...pick, id, card };
}

// The post on the calendar follows the Styles tab: saving there updates the carousel on the calendar. pick.for = {card, style}: the card's slides are that
// style's slides the owner kept (not removed), in order. Saving an edit renders the slide again at the card's size (4:5 when the
// card is 4:5: Instagram's API won't take 3:4, so each text box keeps its distance from its edge) and replaces the card's
// image and the Drive copy (meta.driveFolder/<n>.jpg). Old files go to _removed/, never deleted.
async function toCard(slug, id, pick, m, edit, port) {
  const link = pick.for;
  if (!link?.card || !link.style) return null;
  const style = pick.styles.find((s) => s.key === link.style);
  const kept = (style?.mine || []).filter((x) => !x.removed);
  const n = kept.indexOf(m);
  if (n < 0) return null; // a slide of another style, or one that was removed: not on the post
  const item = getItem(link.card);
  if (!item) return { error: `card ${link.card} not found` };
  const media = item.media || [];
  if (media.length !== kept.length) return { error: `The card has ${media.length} slides and Styles has ${kept.length}: not changed, tell Claude` };
  const old = media[n];
  const w = 1080, h = old.w && old.h ? Math.round(1080 * old.h / old.w) : (m.size || [1080, 1350])[1];
  const dir = path.join(STYLEPICK_DIR, slug, id);
  const page = `card-${m.html}`; // the slide's page at the card's height, removed after the render
  const [pw, ph] = m.size || [1080, 1440];
  fs.writeFileSync(path.join(dir, page), fs.readFileSync(path.join(dir, m.html), 'utf8').replace(`width:${pw}px;height:${ph}px`, `width:${w}px;height:${h}px`));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-card-'));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bin = (file) => { const b = removedDir(path.dirname(file)); fs.mkdirSync(b, { recursive: true }); return path.join(b, `${path.parse(file).name} ${stamp}${path.extname(file)}`); };
  try {
    const png = path.join(tmp, 's.png'), jpg = path.join(tmp, 's.jpg');
    const url = `http://127.0.0.1:${port}/stylepicks/${slug}/${id}/${page}?o=${encodeURIComponent(JSON.stringify(edit))}`;
    await run(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${w},${h}`,
      '--virtual-time-budget=8000', `--screenshot=${png}`, url], { timeout: 120e3 });
    await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', png, '--out', jpg]);
    if (fs.existsSync(old.path)) fs.renameSync(old.path, bin(old.path));
    fs.copyFileSync(jpg, old.path);
    const fresh = await probe(old.path, { force: true });
    updateItem(item.id, { media: media.map((x, i) => (i === n ? { ...x, ...fresh } : x)) });
    let drive = null;
    const folder = item.meta?.driveFolder;
    if (folder && fs.existsSync(folder)) {
      const dst = path.join(folder, `${n + 1}.jpg`);
      // The post's folder is what the client sees when it is shared: old versions go to the week's _removed/<post>/ in the internal folder (removedbin.js)
      if (fs.existsSync(dst)) {
        const b = path.join(removedDir(path.dirname(folder)), path.basename(folder));
        fs.mkdirSync(b, { recursive: true });
        fs.renameSync(dst, path.join(b, `${n + 1} ${stamp}.jpg`));
      }
      fs.copyFileSync(jpg, dst);
      drive = dst;
    }
    log('owner', 'edited', `Slide ${n + 1} of “${item.title}” updated from the Styles tab`, item.id);
    const cook = item.meta?.cook?.status;
    return { id: item.id, slide: n + 1, drive, warn: cook && cook !== 'waiting' ? 'Already sent to Cook: Claude has to replace it there too' : null };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(path.join(dir, page), { force: true });
  }
}

// /fonts/<file>: Instagram's fonts for the slide pages.
export const fontFile = (p) => { const n = path.basename(decodeURIComponent(p)); return safe(n) ? path.join(FONT_DIR, n) : null; };

// /stylepicks/<client>/<pick>/<file>: only files inside that pick's folder.
export function stylePickFile(p) {
  const parts = decodeURIComponent(p).split('/').filter(Boolean).slice(1);
  if (parts.length < 3 || !parts.every((x) => safe(x))) return null;
  return path.join(STYLEPICK_DIR, ...parts);
}
