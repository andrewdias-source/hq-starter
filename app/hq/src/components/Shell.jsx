import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, StageChip, useToast } from './ui.jsx';
import { KINDS, STAGES } from '../lib/meta.js';
import { api, fmt } from '../lib/api.js';
import { appName, clientsLabel, on as featureOn } from '../lib/config.js';

// Screens marked with a feature only show when hq.config.json switches it on.
const ALL_NAV = [
  { id: 'today', label: 'Home', icon: 'House' },
  { id: 'pipeline', label: 'Pipeline', icon: 'Columns3', feature: 'pipeline' },
  { id: 'planner', label: 'Planner', icon: 'CalendarDays', feature: 'planner' },
  { id: 'scripts', label: 'Scripts', icon: 'Mic', feature: 'scripts' },
  { id: 'inbox', label: 'Inbox', icon: 'MessageCircle', feature: 'inbox' },
  { id: 'insights', label: 'Insights', icon: 'ChartNoAxesColumnIncreasing', feature: 'insights' },
  { id: 'photos', label: 'Photos', icon: 'Images', feature: 'photos' },
  { id: 'swipe', label: 'Swipe file', icon: 'Bookmark', feature: 'swipe' },
  { id: 'make', label: 'Reel maker', icon: 'Film', feature: 'reelMaker' },
  { id: 'lab', label: 'Video lab', icon: 'Clapperboard', feature: 'videoLab' },
];
export const navItems = () => ALL_NAV.filter((n) => !n.feature || featureOn(n.feature));

// The logo: the first letter of the app's name (hq.config.json appName).
export const Logo = ({ size = 18, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
    <text x="10" y="15.5" textAnchor="middle" fontSize="17" fontWeight="700" fontFamily="-apple-system, system-ui, sans-serif" fill={color}>{(appName().trim()[0] || 'H').toUpperCase()}</text>
  </svg>
);
export const initials = (n = '') => n.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function useClickAway(ref, onAway) {
  useEffect(() => {
    const f = (e) => ref.current && !ref.current.contains(e.target) && onAway();
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, [onAway]);
}

// The left side, like Notion: the screens, then one tab per client with their Instagram photo.
export function SideBar({ route, routeId, dash, clients, open, setOpen, theme, setTheme, onSearch, onNew }) {
  const [menu, setMenu] = useState(false);
  const wrap = useRef();
  useClickAway(wrap, () => setMenu(false));
  const inbox = (dash?.needs?.comments || 0) + (dash?.needs?.dms || 0);
  const p = dash?.profile;
  const list = [...(clients || [])].sort((x, y) => (y.house ? 1 : 0) - (x.house ? 1 : 0) || x.name.localeCompare(y.name));
  const house = list.filter((c) => c.house); const others = list.filter((c) => !c.house && c.status !== 'prospect');
  // Prospects sit under their own fold, closed unless you open it or are on one.
  const prospects = list.filter((c) => !c.house && c.status === 'prospect');
  const onProspect = route === 'client' && prospects.some((c) => c.slug === routeId);
  const [showP, setShowP] = useState(() => localStorage.getItem('hq:prospects') === '1');
  const toggleP = () => { localStorage.setItem('hq:prospects', showP ? '0' : '1'); setShowP(!showP); };
  const Tab = ({ c }) => (
    <a href={`#/client/${c.slug}`} title={c.name} className={`sclient ${route === 'client' && routeId === c.slug ? 'on' : ''}`} aria-current={route === 'client' && routeId === c.slug ? 'page' : undefined}>
      <span className="sav">{c.avatar ? <img src={c.avatar} alt="" /> : initials(c.name)}</span>
      <span className="snm"><b className="ellip">{c.name}</b>{c.instagram && <i className="ellip">@{c.instagram}</i>}</span>
      {c.review > 0 && <span className="scount" title={`${c.review} to review`}>{c.review}</span>}
    </a>
  );
  return (
    <aside className="hqside" aria-label="Main">
      <div className="side-h">
        <a href="#/today" className="wordmark"><Logo /><span>{appName()}</span></a>
        <button className="ibtn sm" onClick={() => setOpen(!open)} title={`${open ? 'Hide' : 'Show'} names  ⌘\\`} aria-label={open ? 'Hide names' : 'Show names'}><Icon name="PanelLeft" size={18} /></button>
      </div>
      <nav className="snav">
        <button onClick={onSearch} title="Search  ⌘K"><Icon name="Search" size={18} /><span>Search</span><kbd className="kbd">⌘K</kbd></button>
        {navItems().map((n) => (
          <a key={n.id} href={`#/${n.id}`} title={n.label} className={route === n.id ? 'on' : ''}>
            <Icon name={n.icon} size={18} /><span>{n.label}</span>{n.id === 'inbox' && inbox > 0 && <span className="scount">{inbox}</span>}
          </a>
        ))}
      </nav>
      <div className="slabel"><a href="#/clients" title={`All ${clientsLabel().toLowerCase()}`}>{clientsLabel()}</a></div>
      <div className="slist">
        {others.map((c) => <Tab key={c.slug} c={c} />)}
        {house.length > 0 && <div className="sdiv" />}
        {house.map((c) => <Tab key={c.slug} c={c} />)}
        {prospects.length > 0 && (
          <>
            <button className={`sfold ${showP || onProspect ? 'open' : ''}`} onClick={toggleP} title={`${prospects.length} prospects`} aria-expanded={showP || onProspect}>
              <Icon name="ChevronRight" size={14} /><span>Prospects</span><i className="mono">{prospects.length}</i>
            </button>
            {(showP || onProspect) && prospects.map((c) => <Tab key={c.slug} c={c} />)}
          </>
        )}
      </div>
      <div className="side-f drop" ref={wrap}>
        <button className="sme" onClick={() => setMenu(!menu)} title="Account">
          <span className="sav">{p?.profile_picture_url ? <img src={p.profile_picture_url} alt="" /> : <Logo size={14} />}</span>
          <span className="snm"><b className="ellip">@{p?.username || dash?.settings?.handle || 'not connected'}</b><i>{dash?.connected ? `${fmt(p?.followers_count)} followers` : 'Not connected'}</i></span>
        </button>
        {menu && (
          <div className="menu up">
            <a href="#/connect" onClick={() => setMenu(false)}><Icon name="Instagram" size={16} />Instagram and settings</a>
            <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'Sun' : 'Moon'} size={16} />{theme === 'dark' ? 'Light theme' : 'Dark theme'}</button>
          </div>
        )}
      </div>
    </aside>
  );
}

// What's left of the top bar: the bell and New, floating over the billboard.
export function TopBar({ dash, solid, onNew, onSearch }) {
  const review = dash?.needs?.review?.length || 0;
  return (
    <header className={`topbar ${solid ? 'solid' : ''}`}>
      <a href="#/today" className="wordmark only-sm"><Logo />{appName()}</a>
      <div className="tright">
        <button className="ibtn only-sm" title="Search" onClick={onSearch}><Icon name="Search" size={18} /></button>
        {review > 0 && <a className="btn primary sm" href="#/review" title="Review today's posts one by one (R)"><Icon name="CheckCheck" size={16} />Review {review}</a>}
        <a className="ibtn" href={review ? '#/review' : '#/today'} title={`${review} to review`}><Icon name="Bell" size={18} />{review > 0 && <span className="pip">{review}</span>}</a>
        <button className="btn sm hide-sm" onClick={() => onNew()}><Icon name="Plus" size={16} />New</button>
      </div>
    </header>
  );
}

export function TabBar({ route, dash }) {
  const n = (dash?.needs?.comments || 0) + (dash?.needs?.dms || 0);
  const nav = (id) => ALL_NAV.find((t) => t.id === id);
  const tabs = [nav('today'), featureOn('pipeline') ? nav('pipeline') : nav('swipe'), { id: 'clients', label: clientsLabel(), icon: 'Users' }, featureOn('inbox') ? nav('inbox') : nav('scripts'), { id: 'connect', label: 'Account', icon: 'CircleUser' }];
  return (
    <nav className="tabbar">
      {tabs.map((t) => (
        <a key={t.id} href={`#/${t.id}`} className={route === t.id ? 'on' : ''}>
          <Icon name={t.icon} size={20} />{t.label}
          {t.id === 'inbox' && n > 0 && <span className="badge">{n}</span>}
        </a>
      ))}
    </nav>
  );
}

// ---- ⌘K command bar ----
export function CommandK({ open, onClose, items = [], onOpenItem, onNew }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const toast = useToast();
  const inputRef = useRef();
  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => inputRef.current?.focus(), 10); } }, [open]);

  const actions = useMemo(() => {
    const go = (id, label, icon) => ({ sec: 'Go to', label, icon, run: () => (location.hash = `#/${id}`) });
    const list = [
      ...Object.entries(KINDS).map(([k, v]) => ({ sec: 'Create', label: `New ${v.label.toLowerCase()}`, icon: v.icon, run: () => onNew(k) })),
      { sec: 'Create', label: 'New idea', icon: 'Lightbulb', run: () => onNew('reel', 'idea') },
      ...navItems().map((n) => go(n.id, n.label, n.icon)),
      go('clients', 'Clients', 'Users'),
      go('connect', 'Instagram and settings', 'Instagram'),
      { sec: 'Do', label: 'Sync Instagram now', icon: 'RefreshCw', run: () => api('/api/sync', { method: 'POST' }).then(() => toast('Syncing Instagram')) },
      { sec: 'Do', label: 'Check Drive for new posts', icon: 'FolderSync', run: () => api('/api/library/scan', { method: 'POST' }).then((r) => toast(`Drive checked: ${r.added} new`)) },
      ...items.map((i) => ({ sec: 'Posts', label: i.title, icon: KINDS[i.kind]?.icon, stage: i.stage, run: () => onOpenItem(i.id) })),
    ];
    const s = q.trim().toLowerCase();
    return s ? list.filter((a) => a.label.toLowerCase().includes(s)) : list.filter((a) => a.sec !== 'Posts').concat(list.filter((a) => a.sec === 'Posts').slice(0, 6));
  }, [q, items]);

  if (!open) return null;
  const run = (a) => { onClose(); a.run(); };
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(actions.length - 1, s + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    if (e.key === 'Enter' && actions[sel]) run(actions[sel]);
    if (e.key === 'Escape') onClose();
  };
  let lastSec = null;
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal">
        <div className="cmd-in"><Icon name="Search" size={18} color="var(--text-3)" /><input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={key} placeholder="Search" /><span className="kbd">esc</span></div>
        <div className="cmd-list">
          {actions.map((a, i) => {
            const head = a.sec !== lastSec ? <div className="cmd-sec">{a.sec}</div> : null;
            lastSec = a.sec;
            return (
              <div key={i}>
                {head}
                <button className={`cmd-it ${i === sel ? 'on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => run(a)}>
                  <span className="ic"><Icon name={a.icon} size={16} /></span>
                  <span className="grow ellip">{a.label}</span>
                  {a.stage && <StageChip stage={a.stage} sm />}
                </button>
              </div>
            );
          })}
          {!actions.length && <div className="empty" style={{ padding: 32 }}>Nothing found</div>}
        </div>
      </div>
    </>
  );
}

// ---- New post ----
export function NewItem({ open, init, onClose, onCreated }) {
  const [kind, setKind] = useState('reel');
  const [title, setTitle] = useState('');
  const [stage, setStage] = useState('idea');
  const toast = useToast();
  useEffect(() => { if (open) { setKind(init?.kind || 'reel'); setStage(init?.stage || 'idea'); setTitle(''); } }, [open]);
  if (!open) return null;
  const create = async () => {
    try {
      const item = await api('/api/items', { method: 'POST', body: { title: title.trim() || `New ${KINDS[kind].label.toLowerCase()}`, kind, stage } });
      onClose();
      onCreated(item.id);
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal" style={{ padding: 20 }}>
        <div className="row" style={{ marginBottom: 16 }}><b style={{ fontSize: 16, fontWeight: 500, flex: 1 }}>New post</b><button className="btn ghost icon" onClick={onClose}><Icon name="X" size={18} /></button></div>
        <div className="kinds">
          {Object.entries(KINDS).map(([k, v]) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              <span className="ic"><Icon name={v.icon} size={20} /></span>{v.label}
            </button>
          ))}
        </div>
        <input className="input" style={{ marginTop: 16, height: 44, fontSize: 16 }} autoFocus placeholder="What's it about" value={title}
          onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
        <div className="row" style={{ marginTop: 16 }}>
          <div className="seg">
            {['idea', 'script', 'produce', 'review'].map((s) => (
              <button key={s} className={stage === s ? 'on' : ''} onClick={() => setStage(s)}>{STAGES[s].label}</button>
            ))}
          </div>
          <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={create}>Create</button>
        </div>
      </div>
    </>
  );
}
