import { useCallback, useEffect, useRef, useState } from 'react';
import { SideBar, TopBar, TabBar, CommandK, NewItem } from './components/Shell.jsx';
import ItemSheet from './components/ItemSheet.jsx';
import PostViewer from './components/PostViewer.jsx';
import { ToastProvider } from './components/ui.jsx';
import { useLive, onBench } from './lib/api.js';
import Home from './views/Home.jsx';
import Pipeline from './views/Pipeline.jsx';
import Planner from './views/Planner.jsx';
import Inbox from './views/Inbox.jsx';
import Insights from './views/Insights.jsx';
import Connect from './views/Connect.jsx';
import Swipe from './views/Swipe.jsx';
import Scripts from './views/Scripts.jsx';
import Photos from './views/Photos.jsx';
import VideoLab from './views/VideoLab.jsx';
import ReelMaker from './views/ReelMaker.jsx';
import { ClientsGrid, ClientPage } from './views/Clients.jsx';
import { PresentMode } from './views/Workspace.jsx';
import { on as featureOn } from './lib/config.js';

const FEAT_KEYS = { pipeline: 'pipeline', planner: 'planner', inbox: 'inbox', insights: 'insights', swipe: 'swipe' };

function useRoute() {
  const read = () => {
    const [p, q] = (location.hash.replace(/^#\/?/, '') || 'today').split('?');
    const [route, id] = p.split('/');
    return { route, id, query: new URLSearchParams(q || '') };
  };
  const [r, setR] = useState(read);
  useEffect(() => { const f = () => setR(read()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return r;
}

// "Pick up where you left off": the last posts opened on this Mac.
const remember = (id) => {
  try {
    const list = JSON.parse(localStorage.getItem('hq-recent') || '[]').filter((x) => x !== id);
    localStorage.setItem('hq-recent', JSON.stringify([id, ...list].slice(0, 12)));
  } catch {}
};

export default function App() {
  const { route, id: routeId, query } = useRoute();
  const { data: clients } = useLive('/api/clients');
  const { data: dash } = useLive('/api/dashboard');
  const { data: items } = useLive('/api/items');
  const [itemId, setItemIdRaw] = useState(() => new URLSearchParams(location.hash.split('?')[1] || '').get('item'));
  const [viewId, setViewId] = useState(null); // the post open big in the middle
  const [side, setSide] = useState(() => { try { const v = localStorage.getItem('hq-side'); return v ? v === 'open' : window.innerWidth >= 1180; } catch { return true; } });
  const [cmd, setCmd] = useState(false);
  const [newOpen, setNewOpen] = useState(null);
  const [solid, setSolid] = useState(false);
  const main = useRef();
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('hq-theme') || 'dark'; } catch { return 'dark'; } });
  const setItemId = useCallback((id) => { if (id) remember(id); setItemIdRaw(id); }, []);
  const view = useCallback((id) => { if (id) remember(id); setViewId(id); }, []);
  useEffect(() => { try { localStorage.setItem('hq-side', side ? 'open' : 'rail'); } catch {} }, [side]);
  useEffect(() => { setViewId(null); }, [route, routeId]);

  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('hq-theme', theme); } catch {} }, [theme]);
  useEffect(() => { main.current?.scrollTo(0, 0); setSolid(false); }, [route, routeId]);
  // Inside the Mac app: tell the window which top-bar spots are buttons, so every other spot drags the window.
  useEffect(() => {
    const bridge = window.webkit?.messageHandlers?.hqBar;
    if (!bridge) return;
    let raf = 0;
    const report = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rects = [...document.querySelectorAll('.hqside a, .hqside button, .topbar a, .topbar button, .topbar input, .menu, .pbar a, .pbar button, .pvw-h button')]
          .map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.top < 80)
          .map((r) => [r.left, r.top, r.width, r.height]);
        const enabled = !document.querySelector('body > div .scrim, .sheet, .modal');
        bridge.postMessage({ rects, enabled });
      });
    };
    report();
    const mo = new MutationObserver(report);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', report);
    return () => { mo.disconnect(); window.removeEventListener('resize', report); cancelAnimationFrame(raf); };
  }, []);
  useEffect(() => {
    const k = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmd((c) => !c); }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); setSide((v) => !v); }
      const typing = /input|textarea|select/i.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if (!typing && !e.metaKey && !e.ctrlKey && !itemId && !viewId && !cmd && !newOpen) {
        const map = { '1': 'today', '2': 'pipeline', '3': 'planner', '4': 'inbox', '5': 'insights', '6': 'swipe', r: 'review' };
        if (map[e.key] && (!FEAT_KEYS[map[e.key]] || featureOn(FEAT_KEYS[map[e.key]]))) location.hash = `#/${map[e.key]}`;
        if (e.key === 'n') { e.preventDefault(); setNewOpen({}); }
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [itemId, viewId, cmd, newOpen]);

  // Review queue: after approving, the next post that needs you slides in. Posting never happens on its own.
  const reviewQueue = (items || []).filter((i) => i.stage === 'review' && !onBench(i)).map((i) => i.id);
  const onApproved = (id) => {
    const rest = reviewQueue.filter((x) => x !== id);
    if (rest.length) setItemId(rest[0]); else setItemIdRaw(null);
    return rest.length;
  };
  const onViewApproved = (id) => {
    const rest = reviewQueue.filter((x) => x !== id);
    if (rest.length) view(rest[0]); else setViewId(null);
    return rest.length;
  };
  // #/review (opened by `hq review` or the Review button): today's posts that need you, one after another.
  // The list is fixed when review opens, so approving one doesn't reshuffle the rest. ?day=YYYY-MM-DD and ?client=slug narrow it.
  const [rvList, setRvList] = useState(null);
  const [rvId, setRvId] = useState(null);
  const rvKey = route === 'review' ? location.hash : '';
  useEffect(() => { setRvList(null); setRvId(null); }, [rvKey]);
  useEffect(() => {
    if (route !== 'review' || !items || rvList) return;
    const local = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    const day = query.get('day') || local(new Date());
    const who = query.get('client');
    const open = items.filter((i) => i.stage === 'review' && !onBench(i) && (!who || i.client === who));
    const dayOnes = open.filter((i) => i.scheduled_at && local(i.scheduled_at) === day);
    const list = (dayOnes.length ? dayOnes : open)
      .sort((a, b) => (a.client || '').localeCompare(b.client || '') || Date.parse(a.scheduled_at || 0) - Date.parse(b.scheduled_at || 0))
      .map((i) => i.id);
    setRvList(list); setRvId(list[0] || null);
    if (!list.length) location.hash = '#/today';
  }, [route, items, rvList]);
  const onReviewApproved = (id) => {
    const k = rvList.indexOf(id);
    const next = rvList.slice(k + 1)[0];
    if (next) { setRvId(next); return rvList.length - k - 1; }
    location.hash = '#/today';
    return 0;
  };
  // Left and right in the viewer walk the same client's days, in order.
  const viewing = (items || []).find((i) => i.id === viewId);
  const dayIds = viewing ? (items || []).filter((i) => i.client === viewing.client && (i.scheduled_at || i.published_at)).sort((a, b) => Date.parse(a.scheduled_at || a.published_at) - Date.parse(b.scheduled_at || b.published_at)).map((i) => i.id) : [];

  const onNew = (kind, stage) => setNewOpen({ kind, stage });
  const props = { dash, openItem: view, editItem: setItemId, onNew, query, clients, routeId };
  const isHome = route === 'today' || !['pipeline', 'planner', 'scripts', 'inbox', 'insights', 'swipe', 'photos', 'lab', 'make', 'connect', 'clients', 'client', 'present'].includes(route);
  if (route === 'present') return <ToastProvider><div className="app"><main className="main" ref={main}><PresentMode slug={routeId} /></main></div></ToastProvider>;
  // A screen that's switched off in hq.config.json opens Home instead.
  const FEAT = { pipeline: 'pipeline', planner: 'planner', scripts: 'scripts', inbox: 'inbox', insights: 'insights', swipe: 'swipe', photos: 'photos', lab: 'videoLab', make: 'reelMaker' };
  const View = FEAT[route] && !featureOn(FEAT[route]) ? Home
    : { pipeline: Pipeline, planner: Planner, scripts: Scripts, inbox: Inbox, insights: Insights, swipe: Swipe, photos: Photos, lab: VideoLab, make: ReelMaker, connect: Connect, clients: ClientsGrid }[route];

  return (
    <ToastProvider>
      <div className={`app ${side ? '' : 'rail'}`}>
        <SideBar route={isHome ? 'today' : route} routeId={routeId} dash={dash} clients={clients} open={side} setOpen={setSide} theme={theme} setTheme={setTheme} onSearch={() => setCmd(true)} onNew={onNew} />
        <main className="main" ref={main} onScroll={(e) => setSolid(e.currentTarget.scrollTop > 24)}>
          <TopBar route={isHome ? 'today' : route} routeId={routeId} dash={dash} clients={clients} solid={solid || !isHome}
            onSearch={() => setCmd(true)} onNew={onNew} theme={theme} setTheme={setTheme} />
          {isHome ? <Home {...props} />
            : route === 'client' ? <div className="enter" key={routeId}><ClientPage slug={routeId} {...props} /></div>
            : <div className="enter" key={route}><View {...props} /></div>}
        </main>
        <TabBar route={isHome ? 'today' : route} dash={dash} />
      </div>
      {route === 'review' && rvId && !viewId && <PostViewer id={rvId} ids={rvList || []} review onGo={setRvId} onClose={() => { location.hash = '#/today'; }} onEdit={(id) => setItemId(id)} onApproved={onReviewApproved} />}
      {viewId && <PostViewer id={viewId} ids={dayIds} onGo={view} onClose={() => setViewId(null)} onEdit={(id) => { setViewId(null); setItemId(id); }} onApproved={onViewApproved} />}
      {itemId && <ItemSheet id={itemId} onClose={() => setItemIdRaw(null)} settings={dash?.settings} connected={dash?.connected} onApproved={onApproved} queueLeft={reviewQueue.length} />}
      <CommandK open={cmd} onClose={() => setCmd(false)} items={items || []} onOpenItem={view} onNew={onNew} />
      <NewItem open={!!newOpen} init={newOpen} onClose={() => setNewOpen(null)} onCreated={setItemId} />
    </ToastProvider>
  );
}
