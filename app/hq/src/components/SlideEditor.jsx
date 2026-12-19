import { useEffect, useRef, useState } from 'react';
import { Icon, useToast } from './ui.jsx';
import { api } from '../lib/api.js';

// Edit text on a calendar carousel slide (post viewer → Edit text), on any client's carousel. The slide's own page sits in a frame: tap a text block to
// pick it, drag it anywhere (arrow keys nudge, Shift for bigger steps), change its size, or its words when they are
// plain words. Save renders the slide again on the card and in its Drive folder (server/slidepages.js).
// A two-language carousel: the English slide opens here (slot t<index>), and Save puts every move, size and
// delete on the French slide too (server/slidepages.js), so only the English version needs editing.
export default function SlideEditor({ id, index, slot, lang, also, page, edit, ratio, onClose, onSaved }) {
  const toast = useToast();
  const frame = useRef(null);
  const w = 1080, h = Math.round(1080 / (ratio || 0.8));
  const scale = Math.min((window.innerHeight * 0.8) / h, (window.innerWidth - 420) / w, 0.6);
  const [list, setList] = useState(null); // [{i, text, text0, editable}]
  const [B, setB] = useState(() => edit?.blocks || {}); // {i: {dx, dy, scale, text}}
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const drag = useRef(null);
  const src = useRef(`/cardpages/${id}/${slot ?? index}/${page}?o=${encodeURIComponent(JSON.stringify({ blocks: edit?.blocks || {} }))}`).current;
  const win = () => frame.current?.contentWindow;

  const payload = (b = B) => {
    const out = {};
    for (const [k, e] of Object.entries(b)) {
      const o = {};
      if (e.dx) o.dx = Math.round(e.dx);
      if (e.dy) o.dy = Math.round(e.dy);
      if (e.scale && Math.abs(e.scale - 1) > 0.005) o.scale = e.scale;
      const t0 = list?.[k]?.text0;
      if (typeof e.text === 'string' && e.text !== t0) o.text = e.text;
      if (e.hidden) o.hidden = true;
      if (Object.keys(o).length) out[k] = o;
    }
    return out;
  };
  const redraw = useRef(null);
  const live = (b) => { clearTimeout(redraw.current); redraw.current = setTimeout(() => win()?.hqEdit?.({ blocks: payload(b) })?.then(() => tick((x) => x + 1)), 120); };
  const setBlock = (i, patch, redrawPage = true) => setB((b) => { const n = { ...b, [i]: { ...(b[i] || {}), ...patch } }; if (redrawPage) live(n); return n; });

  const onLoad = () => {
    const t = setInterval(() => {
      if (frame.current?.contentDocument?.body?.dataset.ready && win()?.hqBlocks) { clearInterval(t); setList(win().hqBlocks()); }
    }, 100);
    setTimeout(() => clearInterval(t), 15000);
  };
  // Keep a block on the slide: its edges stay inside the frame.
  const clamp = (i, dx, dy) => {
    const r = win()?.hqRect(i); if (!r) return [dx, dy];
    const e = B[i] || {};
    const L = r.left - (e.dx || 0), R = r.right - (e.dx || 0), T = r.top - (e.dy || 0), Bm = r.bottom - (e.dy || 0);
    return [Math.min(Math.max(dx, -L), w - R), Math.min(Math.max(dy, -T), h - Bm)].map(Math.round);
  };
  const moveTo = (i, dx, dy) => { [dx, dy] = clamp(i, dx, dy); win()?.hqMove(i, dx, dy); setBlock(i, { dx, dy }, false); };
  const at = (e) => { const r = e.currentTarget.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; };

  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); return onClose(); }
      if (/TEXTAREA|INPUT/.test(e.target.tagName) || sel == null) return;
      const k = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (!k) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const step = e.shiftKey ? 40 : 8, cur = B[sel] || {};
      moveTo(sel, (cur.dx || 0) + k[0] * step, (cur.dy || 0) + k[1] * step);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const reset = () => { setB({}); win()?.hqEdit?.({ blocks: {} })?.then(() => tick((x) => x + 1)); };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api(`/api/items/${id}/slides/${index}/edit`, { method: 'POST', body: { blocks: payload() } });
      toast(`Slide ${r.slide} saved${r.both ? ` in ${r.both.join(' and ')}` : ' on the calendar'}${r.drive ? ' and in Drive' : ''}${r.words ? ` · new ${r.both[0]} words: Claude writes the ${r.both[1]}` : ''}${r.warn ? ` · ${r.warn}` : ''}`);
      onSaved();
    } catch (e) { toast(e.message, 'err'); setBusy(false); }
  };

  const rect = sel != null ? win()?.hqRect?.(sel) : null;
  const name = (b) => { const t = (b.text0 || '').split('\n')[0]; return t.length > 34 ? t.slice(0, 32) + '…' : t; };
  const moved = (e = {}) => [e.dy ? `${e.dy < 0 ? '↑' : '↓'} ${Math.abs(e.dy)}` : '', e.dx ? `${e.dx < 0 ? '←' : '→'} ${Math.abs(e.dx)}` : ''].filter(Boolean).join(' · ');
  const changed = (b) => Object.keys(payload())?.includes(String(b.i));

  return (
    <div className="sp-move" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sp-move-box">
        <div className="sp-move-h">
          <b>Slide {index + 1}{lang ? ` · ${lang}` : ''}</b>
          <span className="muted">Tap a text box, then drag it · arrow keys nudge it (Shift for bigger steps)</span>
        </div>
        <div className="sp-move-body">
          <div className="sp-move-stage" style={{ width: w * scale, height: h * scale }}>
            <iframe ref={frame} src={src} title="slide" onLoad={onLoad} style={{ width: w, height: h, transform: `scale(${scale})` }} />
            <div className="sp-move-grab"
              onPointerDown={(e) => {
                const [x, y] = at(e); const i = win()?.hqAt(x, y);
                if (i == null || i < 0) { setSel(null); return; }
                e.currentTarget.setPointerCapture(e.pointerId);
                setSel(i);
                drag.current = { x, y, i, dx: B[i]?.dx || 0, dy: B[i]?.dy || 0 };
              }}
              onPointerMove={(e) => { const d = drag.current; if (!d) return; const [x, y] = at(e); moveTo(d.i, d.dx + x - d.x, d.dy + y - d.y); }}
              onPointerUp={() => { drag.current = null; }} />
            {rect && <div className="se-sel" style={{ left: rect.left * scale - 4, top: rect.top * scale - 4, width: (rect.right - rect.left) * scale + 8, height: (rect.bottom - rect.top) * scale + 8 }} />}
          </div>
          <div className="sp-edit-side">
            {!list && <span className="muted">Loading the slide…</span>}
            {list?.map((b) => {
              const e = B[b.i] || {};
              const on = sel === b.i;
              return (
                <div key={b.i} className={`sp-edit-box se-box ${on ? 'on' : ''}`} onClick={() => !on && setSel(b.i)}>
                  <div className="sp-edit-l">{name(b)}{changed(b) && <span className="sp-moved">changed</span>}{moved(e) && <span className="muted se-mv">{moved(e)} px</span>}</div>
                  {on && (b.editable
                    ? <textarea rows={Math.min(6, Math.max(2, (e.text ?? b.text0).split('\n').length))} value={e.text ?? b.text0} onChange={(ev) => setBlock(b.i, { text: ev.target.value })} />
                    : <span className="muted se-fixed">These words have more than one style in them: tell Claude what to change.</span>)}
                  {on && (
                    <div className="sp-edit-size">
                      <span className="muted">Size</span>
                      <button className="btn sm ghost" onClick={() => setBlock(b.i, { scale: Math.max(0.4, Math.round(((e.scale || 1) - 0.05) * 100) / 100) })} aria-label="Smaller"><Icon name="Minus" size={14} /></button>
                      <input type="range" min={0.5} max={1.8} step={0.01} value={e.scale || 1} onChange={(ev) => setBlock(b.i, { scale: +ev.target.value })} />
                      <button className="btn sm ghost" onClick={() => setBlock(b.i, { scale: Math.min(2.5, Math.round(((e.scale || 1) + 0.05) * 100) / 100) })} aria-label="Bigger"><Icon name="Plus" size={14} /></button>
                      <span className="sp-edit-n">{Math.round((e.scale || 1) * 100)}%</span>
                    </div>
                  )}
                  {on && (
                    <button className="btn sm ghost se-del" onClick={() => setBlock(b.i, { hidden: !e.hidden })}>
                      <Icon name={e.hidden ? 'Undo2' : 'Trash2'} size={14} />{e.hidden ? 'Bring this text back' : 'Delete this text'}
                    </button>
                  )}
                  {on && (e.dx || e.dy || (e.scale && e.scale !== 1) || (e.text != null && e.text !== b.text0) || e.hidden) && (
                    <button className="btn sm ghost se-undo" onClick={() => { const n = { ...B }; delete n[b.i]; setB(n); live(n); }}>Put this one back</button>
                  )}
                </div>
              );
            })}
            {also && <p className="sp-edit-note se-also"><Icon name="Languages" size={14} />Moves, sizes and deletes go on the {also} slide too. New words change the {lang} only: Claude writes the {also}.</p>}
            <p className="muted sp-edit-note">Press Return in the words for a new line. The font and box style stay the client's own.</p>
          </div>
        </div>
        <div className="sp-move-f">
          <span className="muted">{Object.keys(payload()).length ? `${Object.keys(payload()).length} text box${Object.keys(payload()).length > 1 ? 'es' : ''} changed` : 'As Claude made it'}</span>
          <div className="grow" />
          <button className="btn ghost" onClick={reset} disabled={busy}>Reset all</button>
          <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy || !list}><Icon name={busy ? 'Loader' : 'Check'} size={16} />{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
