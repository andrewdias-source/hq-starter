// Style picks: "which competitor style should this post copy?" Each style shows its reference posts large with their
// numbers, then the client's own slides made in that style, and a button to pick it. They live in Swipe file → Looks
// so every client's picks are in one place.
// Data: GET /api/swipe/looks → picks (each with its client's slug; built by the style-pick script). Saved back with POST
// /api/clients/:slug/stylepicks/:id.
import { useEffect, useRef, useState } from 'react';
import { Icon, useToast } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { SwipePostViewer } from './Swipe.jsx';

const VERDICT = { works: ['Works', 'good'], variant: ['Your look, new colour', 'good'], current: ['What the card has now', 'warn'], didnt: ["Didn't work", 'bad'] };

export function StylePicksList({ picks, reload, openItem }) {
  const [open, setOpen] = useState(null);
  const [post, setPost] = useState(null); // { code, list }: a reference open in the swipe file's player
  const [editing, setEditing] = useState(null); // { pick, m }: a slide open in the editor
  if (!picks?.length) return null;
  return (
    <div className="sp-page">
      {picks.map((p) => <Pick key={`${p.slug}/${p.id}`} pick={p} slug={p.slug} reload={reload} zoom={setOpen} play={setPost} edit={(m) => setEditing({ pick: p, m })} />)}
      {editing && <EditSlide slug={editing.pick.slug} pick={editing.pick} m={editing.m} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {post && <SwipePostViewer code={post.code} list={post.list} onClose={() => setPost(null)} onOpen={(code) => setPost({ ...post, code })}
        editItem={(id) => { setPost(null); openItem?.(id); }} />}
      {open && <SlideViewer {...open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Pick({ pick, slug, reload, zoom, play, edit }) {
  const toast = useToast();
  const base = `/stylepicks/${slug}/${pick.id}/`;
  // Each reference opens in HQ's swipe-file player (reels play with sound, carousels swipe), like the Swipe file tab.
  const codes = [...new Set(pick.styles.flatMap((s) => s.refs.map(codeOf)).filter(Boolean))];
  const openRef = (r) => { const code = codeOf(r); if (code) play({ code, list: codes }); else window.open(r.url, '_blank'); };
  // Remove a slide (X) or bring it back. A removed slide stays in its place as a faded tile with Restore, and ⌘Z
  // brings back the last one.
  const last = useRef(null);
  const remove = async (m, removed) => {
    try {
      await api(`/api/clients/${slug}/stylepicks/${pick.id}`, { method: 'POST', body: { slide: m.file, removed } });
      last.current = removed ? m : null;
      toast(removed ? `${m.label} removed · ⌘Z or Restore brings it back` : `${m.label} is back`);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  useEffect(() => {
    const key = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || e.shiftKey || !last.current) return;
      if (/TEXTAREA|INPUT/.test(document.activeElement?.tagName) || document.querySelector('.sp-move')) return;
      e.preventDefault(); remove(last.current, false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const choose = async (key) => {
    try {
      if (pick.picked !== key && pick.for?.apply) toast(`Putting style ${key} on the post…`);
      const r = await api(`/api/clients/${slug}/stylepicks/${pick.id}`, { method: 'POST', body: { picked: pick.picked === key ? null : key } });
      toast(pick.picked === key ? 'Pick cleared' : r?.card?.error ? r.card.error : r?.card?.slides ? `Style ${key} is on the post: ${r.card.slides} slides` : `Picked style ${key}`, r?.card?.error ? 'err' : undefined);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <section className="sp-pick">
      <header className="sp-head">
        <div className="eyebrow">Style pick · {pick.for?.label}</div>
        <h2>{pick.title}</h2>
        <p className="muted">{pick.summary}</p>
        <nav className="sp-jump">
          {pick.styles.map((s) => (
            <a key={s.key} href={`#sp-${pick.id}-${s.key}`} onClick={(e) => { e.preventDefault(); document.getElementById(`sp-${pick.id}-${s.key}`)?.scrollIntoView({ behavior: 'smooth' }); }}
              className={`sp-jump-i ${VERDICT[s.verdict]?.[1] || ''} ${pick.picked === s.key ? 'on' : ''}`}>
              <b>{s.key}</b>{s.name}{pick.picked === s.key && <Icon name="Check" size={14} />}
            </a>
          ))}
          {pick.for?.card && <a className="btn sm ghost" href={`#/today?item=${pick.for.card}`}><Icon name="ArrowUpRight" size={14} />Open the post</a>}
        </nav>
      </header>
      {pick.styles.map((s) => {
        const [vl, vc] = VERDICT[s.verdict] || ['', ''];
        const picked = pick.picked === s.key;
        return (
          <article key={s.key} id={`sp-${pick.id}-${s.key}`} className={`sp-style ${picked ? 'picked' : ''}`}>
            <div className="sp-style-h">
              <span className="sp-key">{s.key}</span>
              <div className="grow" style={{ minWidth: 0 }}>
                <h3>{s.name}</h3>
                <div className="sp-meta"><span className={`sp-verdict ${vc}`}>{vl}</span><span className={`sp-num ${vc}`}>{s.numbers}</span></div>
              </div>
              {s.verdict !== 'didnt' && s.mine?.length > 0 && (
                <button className={`btn ${picked ? 'good' : 'primary'}`} onClick={() => choose(s.key)}>
                  <Icon name={picked ? 'Check' : 'MousePointerClick'} size={16} />{picked ? 'Picked' : 'Pick this style'}
                </button>
              )}
            </div>
            <p className="sp-why">{s.why}</p>
            <div className="sp-label">References</div>
            <div className="sp-row">
              {s.refs.map((r) => (
                <figure key={r.file} className="sp-fig">
                  <button className="sp-ref" onClick={() => openRef(r)} title="Watch the post">
                    <img src={base + r.file} alt="" style={{ aspectRatio: r.aspect || '4/5' }} />
                    <span className="sp-play"><Icon name={r.aspect === '9/16' ? 'Play' : 'GalleryHorizontal'} size={18} fill={r.aspect === '9/16' ? 'currentColor' : 'none'} />{r.aspect === '9/16' ? 'Reel' : 'Carousel'}</span>
                  </button>
                  <figcaption>
                    <span className="sp-h"><button className="sp-hl" onClick={() => openRef(r)}>{r.handle}</button><a href={r.url} target="_blank" rel="noreferrer" title="Open on Instagram"><Icon name="ArrowUpRight" size={12} /></a></span>
                    {r.numbers && <span className={`sp-num ${vc}`}>{r.numbers}</span>}
                  </figcaption>
                </figure>
              ))}
            </div>
            {s.mine?.length > 0 && <>
              <div className="sp-label">{s.verdict === 'current' ? `${pickName(slug)} now` : `${pickName(slug)} in this style`} · {s.mine.filter((m) => !m.removed).length} slides</div>
              <div className="sp-row scroll">
                {s.mine.map((m) => {
                  const src = base + m.file + (m.v ? `?v=${m.v}` : '');
                  if (m.removed) return (
                    <figure key={m.file} className="sp-fig sp-gone">
                      <img src={src} alt="" style={{ aspectRatio: s.aspect || '4/5' }} />
                      <figcaption>
                        <span>{m.label}</span>
                        <button className="btn sm ghost" onClick={() => remove(m, false)}><Icon name="Undo2" size={14} />Restore</button>
                      </figcaption>
                    </figure>
                  );
                  return (
                    <figure key={m.file} className="sp-fig">
                      <div className="sp-slide">
                        <img src={src} alt="" style={{ aspectRatio: s.aspect || '4/5' }} onClick={() => {
                          const live = s.mine.filter((x) => !x.removed);
                          zoom({ title: `${s.key} · ${s.name}`, aspect: s.aspect || '4/5', at: live.indexOf(m),
                            slides: live.map((x) => ({ src: base + x.file + (x.v ? `?v=${x.v}` : ''), label: x.label })) });
                        }} />
                        <button className="sp-x" title="Remove this slide (you can restore it)" aria-label={`Remove ${m.label}`} onClick={() => remove(m, true)}><Icon name="X" size={16} /></button>
                      </div>
                      <figcaption>
                        <span>{m.label}{(m.edit || m.move) && <span className="sp-moved">edited</span>}</span>
                        {m.html && <button className="btn sm ghost" onClick={() => edit(m)}><Icon name="PenLine" size={14} />Edit</button>}
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            </>}
          </article>
        );
      })}
    </section>
  );
}

const codeOf = (r) => r.code || (r.url || '').match(/instagram\.com\/(?:p|reel)\/([^/?#]+)/)?.[1] || null;
const pickName = (slug) => slug.split('-')[0].replace(/^./, (c) => c.toUpperCase());

// Edit a slide: its own page in a frame. Drag the text (or arrow keys), change each box's words and size on the right;
// the page redraws Instagram's box live. Save renders the slide again. Snaps to the centre line; text stays on the slide.
function EditSlide({ slug, pick, m, onClose, onSaved }) {
  const toast = useToast();
  const frame = useRef(null);
  const [w, h] = m.size || [1080, 1350];
  const scale = Math.min((window.innerHeight * 0.8) / h, (window.innerWidth - 400) / w, 0.6);
  const start = m.edit || m.move || {};
  const [pos, setPos] = useState({ dx: start.dx || 0, dy: start.dy || 0 });
  const [boxes, setBoxes] = useState(null); // [{text, size, text0, size0}]
  const [busy, setBusy] = useState(false);
  const drag = useRef(null);
  const src = useRef(`/stylepicks/${slug}/${pick.id}/${m.html}?o=${encodeURIComponent(JSON.stringify({ dx: start.dx || 0, dy: start.dy || 0, boxes: start.boxes || [] }))}`).current;
  const win = () => frame.current?.contentWindow;
  const grp = () => frame.current?.contentDocument?.querySelector('.grp');
  const changes = (bs) => (bs || []).map((b) => {
    const o = {};
    if (b.text !== b.text0) o.text = b.text;
    if (Math.abs(b.size - b.size0) > 0.1) o.size = b.size;
    return Object.keys(o).length ? o : null;
  });
  // Wait for the page to draw its boxes, then read each box's words and size.
  const onLoad = () => {
    const t = setInterval(() => {
      const d = frame.current?.contentDocument;
      if (d?.body?.dataset.ready && win()?.igBoxes) { clearInterval(t); setBoxes(win().igBoxes()); }
    }, 100);
    setTimeout(() => clearInterval(t), 15000);
  };
  const redraw = useRef(null);
  const live = (bs, p = pos) => { // redraw the page with the new words and sizes (debounced while typing)
    clearTimeout(redraw.current);
    redraw.current = setTimeout(() => win()?.igEdit?.({ ...p, boxes: changes(bs) }), 120);
  };
  const setBox = (i, patch) => setBoxes((bs) => { const n = bs.map((b, j) => (j === i ? { ...b, ...patch } : b)); live(n); return n; });
  const limits = () => { // how far the block can go and stay on the slide (40 px in from each edge)
    const g = grp(); if (!g) return null;
    const [tx = 0, ty = 0] = (g.style.translate || '').split(' ').map((v) => parseFloat(v) || 0);
    const rs = [...g.querySelectorAll('svg path')].map((x) => x.getBoundingClientRect()); // the drawn boxes, not the full-width block
    if (!rs.length) return null;
    const L = Math.min(...rs.map((r) => r.left)) - tx, R = Math.max(...rs.map((r) => r.right)) - tx;
    const T = Math.min(...rs.map((r) => r.top)) - ty, B = Math.max(...rs.map((r) => r.bottom)) - ty;
    return { x: [Math.min(0, 40 - L), Math.max(0, w - 40 - R)], y: [Math.min(0, 40 - T), Math.max(0, h - 40 - B)] };
  };
  const move = (dx, dy) => {
    const lim = limits();
    if (lim) { dx = Math.min(Math.max(dx, lim.x[0]), lim.x[1]); dy = Math.min(Math.max(dy, lim.y[0]), lim.y[1]); }
    if (Math.abs(dx) < 14) dx = 0; // snap to the centre line
    dx = Math.round(dx); dy = Math.round(dy);
    const g = grp(); if (g) g.style.translate = dx || dy ? `${dx}px ${dy}px` : '';
    setPos({ dx, dy });
  };
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') return onClose();
      if (/TEXTAREA|INPUT/.test(e.target.tagName)) return;
      const k = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (!k) return;
      e.preventDefault();
      const step = e.shiftKey ? 40 : 8;
      setPos((p) => { const g = grp(); const n = { dx: p.dx + k[0] * step, dy: p.dy + k[1] * step }; if (g) g.style.translate = `${n.dx}px ${n.dy}px`; return n; });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const reset = () => {
    const n = boxes?.map((b) => ({ ...b, text: b.text0, size: b.size0 }));
    setBoxes(n); setPos({ dx: 0, dy: 0 });
    win()?.igEdit?.({ dx: 0, dy: 0, boxes: [] });
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api(`/api/clients/${slug}/stylepicks/${pick.id}/edit`, { method: 'POST', body: { file: m.file, ...pos, boxes: changes(boxes) } });
      // The calendar's post follows the Styles tab (server/stylepicks.js toCard)
      const c = r?.card;
      if (c?.error) toast(`${m.label}: saved here, but the calendar post wasn't updated: ${c.error}`, 'err');
      else toast(c?.slide ? `${m.label}: saved · slide ${c.slide} updated on the calendar${c.drive ? ' and in Drive' : ''}${c.warn ? ` · ${c.warn}` : ''}` : `${m.label}: saved`);
      onSaved();
    } catch (e) { toast(e.message, 'err'); setBusy(false); }
  };
  const label = (i, n) => (n === 1 ? 'Text' : i === 0 ? 'Top box' : i === n - 1 ? 'Bottom box' : `Box ${i + 1}`);
  return (
    <div className="sp-move" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sp-move-box">
        <div className="sp-move-h">
          <b>{m.label}</b>
          <span className="muted">Drag the text to move it · arrow keys nudge (Shift for bigger steps)</span>
        </div>
        <div className="sp-move-body">
          <div className="sp-move-stage" style={{ width: w * scale, height: h * scale }}>
            <iframe ref={frame} src={src} title="slide" onLoad={onLoad} style={{ width: w, height: h, transform: `scale(${scale})` }} />
            <div className="sp-move-grab"
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ...pos }; }}
              onPointerMove={(e) => { const d = drag.current; if (d) move(d.dx + (e.clientX - d.x) / scale, d.dy + (e.clientY - d.y) / scale); }}
              onPointerUp={() => { drag.current = null; }} />
            {pos.dx === 0 && <div className="sp-move-centre" />}
          </div>
          <div className="sp-edit-side">
            {!boxes && <span className="muted">Loading the slide…</span>}
            {boxes?.map((b, i) => (
              <div key={i} className="sp-edit-box">
                <div className="sp-edit-l">{label(i, boxes.length)}{(b.text !== b.text0 || Math.abs(b.size - b.size0) > 0.1) && <span className="sp-moved">changed</span>}</div>
                <textarea rows={Math.min(6, Math.max(2, Math.ceil(b.text.length / 34)))} value={b.text} onChange={(e) => setBox(i, { text: e.target.value })} />
                <div className="sp-edit-size">
                  <span className="muted">Size</span>
                  <button className="btn sm ghost" onClick={() => setBox(i, { size: Math.max(24, Math.round(b.size) - 2) })} aria-label="Smaller"><Icon name="Minus" size={14} /></button>
                  <input type="range" min={40} max={130} step={0.5} value={b.size} onChange={(e) => setBox(i, { size: +e.target.value })} />
                  <button className="btn sm ghost" onClick={() => setBox(i, { size: Math.min(200, Math.round(b.size) + 2) })} aria-label="Bigger"><Icon name="Plus" size={14} /></button>
                  <span className="sp-edit-n">{Math.round(b.size)}</span>
                </div>
              </div>
            ))}
            <p className="muted sp-edit-note">Press Return in the words for a new line. Instagram's font and box stay the same; the box follows the words.</p>
          </div>
        </div>
        <div className="sp-move-f">
          <span className="muted">{pos.dy === 0 && pos.dx === 0 ? 'Text where I put it' : `${pos.dy < 0 ? '↑' : '↓'} ${Math.abs(pos.dy)} px${pos.dx ? ` · ${pos.dx < 0 ? '←' : '→'} ${Math.abs(pos.dx)} px` : ''}`}</span>
          <div className="grow" />
          <button className="btn ghost" onClick={reset} disabled={busy}>Reset all</button>
          <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy || !boxes}><Icon name={busy ? 'Loader' : 'Check'} size={16} />{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

// A style's slides, big, swiped through like a carousel on the calendar: arrows, dots, ← → keys, swipe or drag; Esc closes.
// Removed slides are left out, so it plays the carousel as it would post.
function SlideViewer({ slides, at = 0, title, aspect, onClose }) {
  const [i, setI] = useState(Math.max(0, at));
  const n = slides.length;
  const go = (d) => setI((x) => Math.min(n - 1, Math.max(0, x + d)));
  const sw = useRef(null);
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [n]);
  const cur = slides[i];
  if (!cur) return null;
  return (
    <div className="sp-view" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sp-view-top">
        <span>{title}</span>
        <button className="pvw-x sp-view-x" onClick={onClose} aria-label="Close"><Icon name="X" size={20} /></button>
      </div>
      <div className="sp-view-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className="pvw-media" style={{ '--r': aspect.replace('/', ' / ') }}
          onPointerDown={(e) => { sw.current = e.clientX; }}
          onPointerUp={(e) => { const d = sw.current == null ? 0 : e.clientX - sw.current; sw.current = null; if (Math.abs(d) > 40) go(d < 0 ? 1 : -1); }}>
          <img key={cur.src} src={cur.src} alt="" draggable={false} />
          {i > 0 && <button className="pvw-sl l" onClick={() => go(-1)} aria-label="Previous slide"><Icon name="ChevronLeft" size={20} /></button>}
          {i < n - 1 && <button className="pvw-sl r" onClick={() => go(1)} aria-label="Next slide"><Icon name="ChevronRight" size={20} /></button>}
          {n > 1 && <div className="pvw-dots">{slides.map((_, k) => <i key={k} className={k === i ? 'on' : ''} onClick={() => setI(k)} />)}</div>}
        </div>
      </div>
      <div className="sp-view-cap">{i + 1} / {n} · {cur.label}</div>
      <div className="sp-view-strip">
        {slides.map((x, k) => <img key={x.src} src={x.src} alt="" className={k === i ? 'on' : ''} style={{ aspectRatio: aspect }} onClick={() => setI(k)} />)}
      </div>
    </div>
  );
}
