import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, ProgressLine, useToast } from './ui.jsx';
import { KINDS, STAGES } from '../lib/meta.js';
import { api, thumbSrc, dur, niceTitle, coverOf, isPlanned } from '../lib/api.js';
import { initials } from './Shell.jsx';
import { appName, houseName, houseShort, cfg } from '../lib/config.js';

// ---- one horizontal row, like a Netflix shelf ----
export function Row({ title, meta, href, children, count }) {
  const track = useRef();
  const scroll = (d) => track.current?.scrollBy({ left: d * track.current.clientWidth * 0.8, behavior: 'smooth' });
  if (!count) return null;
  return (
    <section className="rowblock">
      <div className="rowh">
        <h3>{title}</h3>
        {meta && <span className="meta">{meta}</span>}
        {href && <a className="more" href={href}>See all<Icon name="ChevronRight" size={14} /></a>}
      </div>
      <button className="paddle l" aria-label="Scroll left" onClick={() => scroll(-1)}><Icon name="ChevronLeft" size={24} /></button>
      <div className="track" ref={track}>{children}</div>
      <button className="paddle r" aria-label="Scroll right" onClick={() => scroll(1)}><Icon name="ChevronRight" size={24} /></button>
    </section>
  );
}

// ---- hover preview, shared by every poster on the page ----
const PeekCtx = createContext(null);
export function PeekProvider({ children, openItem, clients }) {
  const [peek, setPeek] = useState(null);
  const timer = useRef();
  const inside = useRef(false);
  const api_ = {
    hover(el, item) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setPeek({ item, rect: el.getBoundingClientRect() }), 420);
    },
    leave() {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { if (!inside.current) setPeek(null); }, 140);
    },
    close() { clearTimeout(timer.current); setPeek(null); },
  };
  useEffect(() => {
    const f = () => setPeek(null);
    window.addEventListener('wheel', f, { passive: true });
    window.addEventListener('hashchange', f);
    return () => { window.removeEventListener('wheel', f); window.removeEventListener('hashchange', f); };
  }, []);
  return (
    <PeekCtx.Provider value={api_}>
      {children}
      {peek && createPortal(
        <Peek peek={peek} clients={clients} openItem={(id) => { setPeek(null); openItem(id); }}
          onEnter={() => (inside.current = true)} onLeave={() => { inside.current = false; setPeek(null); }} />,
        document.body,
      )}
    </PeekCtx.Provider>
  );
}

function Peek({ peek, clients, openItem, onEnter, onLeave }) {
  const { item, rect } = peek;
  const [i, setI] = useState(0);
  const toast = useToast();
  const shots = item.media.filter((m) => m.thumb).length ? item.media.filter((m) => m.thumb) : coverOf(item) ? [{ thumb: coverOf(item) }] : [];
  useEffect(() => {
    if (shots.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % shots.length), 1100);
    return () => clearInterval(t);
  }, [item.id]);
  const W = 300;
  const left = Math.max(16, Math.min(window.innerWidth - W - 16, rect.left + rect.width / 2 - W / 2));
  const top = Math.max(72, Math.min(window.innerHeight - 520, rect.top - 48));
  const c = clients?.find((x) => x.slug === item.client);
  const k = KINDS[item.kind];
  const when = item.scheduled_at || item.published_at;
  const approve = async (e) => {
    e.stopPropagation();
    await api(`/api/items/${item.id}`, { method: 'PATCH', body: { stage: 'approved' } }).then(() => toast(`Approved: ${niceTitle(item)}`)).catch((er) => toast(er.message, 'err'));
    onLeave();
  };
  return (
    <div className="peek" style={{ left, top }} onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={() => openItem(item.id)}>
      <div className="pv-img">
        {shots[i] ? <img src={thumbSrc(shots[i].thumb)} alt="" /> : <div className="empty" style={{ height: '100%' }}><Icon name={k?.icon} size={24} /></div>}
        {shots.length > 1 && <div className="dots">{shots.slice(0, 10).map((_, j) => <i key={j} className={j === i ? 'on' : ''} />)}</div>}
      </div>
      <div className="body">
        <div className="acts">
          <button className="cbtn primary" title="Open" onClick={(e) => { e.stopPropagation(); openItem(item.id); }}><Icon name="Play" size={16} fill="currentColor" /></button>
          {item.stage === 'review' && <button className="cbtn" title="Approve" onClick={approve}><Icon name="Check" size={16} /></button>}
          {item.permalink && <a className="cbtn" title="View on Instagram" href={item.permalink} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Icon name="ArrowUpRight" size={16} /></a>}
          {c && !c.house && <a className="cbtn" title={`${c.name}'s month`} href={`#/client/${c.slug}`} onClick={(e) => e.stopPropagation()}><Icon name="CalendarRange" size={16} /></a>}
        </div>
        <div>
          <div className="t">{niceTitle(item)}</div>
          <div className="m" style={{ marginTop: 4, display: 'block' }}>
            {[c ? c.name : houseName(), k?.label, item.media.length > 1 ? `${item.media.length} slides` : item.media[0]?.duration ? dur(item.media[0].duration) : null,
              when ? new Date(when).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : null].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className="row" style={{ gap: 12 }}>
          <ProgressLine stage={item.stage} style={{ flex: 1 }} />
          <span className="m">{isPlanned(item) ? 'Planned' : STAGES[item.stage]?.label}</span>
        </div>
      </div>
    </div>
  );
}

// ---- a poster ----
export function Poster({ item, client, onOpen, wide }) {
  const peek = useContext(PeekCtx);
  const ref = useRef();
  const k = KINDS[item.kind];
  const src = thumbSrc(coverOf(item));
  const when = item.scheduled_at || item.published_at;
  const sub = [client && !client.house ? client.name : null, when ? new Date(when).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }) : STAGES[item.stage]?.label].filter(Boolean).join(' · ');
  return (
    <div className={`poster ${wide ? 'wide' : ''}`} ref={ref} onClick={() => { peek?.close(); onOpen(item.id); }}
      onMouseEnter={() => peek?.hover(ref.current, item)} onMouseLeave={() => peek?.leave()}>
      {src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <span className="ph-ic"><Icon name={k?.icon || 'Image'} size={28} /></span>}
      <div className="tl">
        {client && !client.house && <span className="mono-av" title={client.name}>{initials(client.name)}</span>}
        {item.trial && <span className="tag">Trial</span>}
      </div>
      <div className="tr">
        {item.media?.length > 1 ? <span className="tag"><Icon name="Copy" size={11} />{item.media.length}</span> : item.kind === 'reel' ? <span className="tag"><Icon name="Play" size={10} fill="currentColor" />{item.media?.[0]?.duration ? dur(item.media[0].duration) : ''}</span> : null}
      </div>
      <div className="shade" />
      <div className="cap"><b>{niceTitle(item)}</b><span>{sub}</span></div>
      <ProgressLine stage={item.stage} />
    </div>
  );
}
