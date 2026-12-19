import { useState } from 'react';
import { Icon, Thumb, KindChip, Actor, TrialChip, useToast } from '../components/ui.jsx';
import { KINDS, STAGES, BOARD_STAGES } from '../lib/meta.js';
import { api, useLive, until, ago, coverOf } from '../lib/api.js';
import { appName, houseName, houseShort, cfg } from '../lib/config.js';

export default function Pipeline({ openItem, onNew, clients, lockClient }) {
  const { data: items, reload } = useLive('/api/items');
  const [kind, setKind] = useState('all');
  const [who, setWho] = useState(lockClient || 'all');
  const [q, setQ] = useState('');
  const [over, setOver] = useState(null);
  const [dragId, setDragId] = useState(null);
  const toast = useToast();

  const recentLive = (i) => i.stage !== 'published' || Date.parse(i.published_at || i.updated_at) > Date.now() - 10 * 864e5;
  const list = (items || []).filter((i) => (kind === 'all' || i.kind === kind) && (who === 'all' || i.client === who) && recentLive(i) && (!q || i.title.toLowerCase().includes(q.toLowerCase())));
  const cMap = Object.fromEntries((clients || []).map((c) => [c.slug, c]));
  const col = (s) => list.filter((i) => i.stage === s || (s === 'review' && i.stage === 'failed') || (s === 'scheduled' && i.stage === 'publishing'));

  const drop = async (stage) => {
    setOver(null);
    const it = items.find((i) => i.id === dragId);
    setDragId(null);
    if (!it || it.stage === stage) return;
    if (stage === 'published') return toast('Posts go live from the Post button', 'err');
    if (stage === 'scheduled') { openItem(it.id); return toast('Pick a time to schedule'); }
    try { await api(`/api/items/${it.id}`, { method: 'PATCH', body: { stage } }); reload(); }
    catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className={lockClient ? '' : 'page'} style={{ maxWidth: 'none' }}>
      {!lockClient && <div className="ph">
        <div><div className="eyebrow">{(items || []).length} pieces</div><h1>Pipeline</h1></div>
        <div className="acts"><button className="btn primary" onClick={() => onNew()}><Icon name="Plus" size={16} />New</button></div>
      </div>}
      <div className="filters">
        <div className="seg">
          <button className={kind === 'all' ? 'on' : ''} onClick={() => setKind('all')}>All</button>
          {Object.entries(KINDS).map(([k, v]) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}><Icon name={v.icon} size={14} />{v.label}</button>
          ))}
        </div>
        {!lockClient && <div className="seg">
          <button className={who === 'all' ? 'on' : ''} onClick={() => setWho('all')}>Everyone</button>
          {(clients || []).map((c) => (
            <button key={c.slug} className={who === c.slug ? 'on' : ''} onClick={() => setWho(c.slug)} title={c.name}>
              {c.house ? houseShort() : c.name.split(' ')[0]}
            </button>
          ))}
        </div>}
        <div className="row" style={{ marginLeft: 'auto', width: 220 }}>
          <input className="input" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} style={{ height: 36 }} />
        </div>
      </div>
      <div className="board">
        {BOARD_STAGES.map((s) => {
          const cards = col(s);
          const st = STAGES[s];
          return (
            <div key={s} className={`colm ${over === s ? 'drop' : ''} ${cards.length ? '' : 'slim'}`} style={{ '--c': st.color }} title={cards.length ? '' : `${st.label}: drop here`}
              onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver((o) => (o === s ? null : o))} onDrop={() => drop(s)}>
              <div className="colm-h"><Icon name={st.icon} size={16} className="ic" /><b>{st.label}</b><span className={`badge ${s === 'review' && cards.length ? 'hot' : ''}`}>{cards.length}</span></div>
              <div className="colm-bar" />
              <div className="colm-body">
                {cards.map((i) => (
                  <div key={i.id} className={`kcard ${dragId === i.id ? 'dragging' : ''} ${i.stage === 'failed' ? 'failed' : ''}`} draggable
                    onDragStart={() => setDragId(i.id)} onDragEnd={() => setDragId(null)} onClick={() => openItem(i.id)}>
                    <Thumb src={coverOf(i)} kind={i.kind} count={i.media.length} duration={i.kind === 'reel' ? i.media[0]?.duration : null} trial={i.trial} stage={i.stage} />
                    <div className="ti">{i.title}</div>
                    <div className="meta">
                      {i.stage === 'failed' ? <span className="chip sm" style={{ color: 'var(--bad)' }}><Icon name="TriangleAlert" size={12} />Failed</span>
                        : i.stage === 'scheduled' ? <span className="chip sm"><Icon name="Clock" size={12} />{until(i.scheduled_at)}</span>
                        : i.stage === 'published' ? <span className="chip sm"><Icon name="Radio" size={12} color="var(--good)" />{ago(i.published_at)}</span>
                        : <KindChip kind={i.kind} sm />}
                      {i.trial && <TrialChip sm />}
                      {cMap[i.client] && !cMap[i.client].house && <span className="cav" title={cMap[i.client].name} style={{ '--c': cMap[i.client].color, width: 20, height: 20, fontSize: 8.5, marginLeft: 'auto' }}>{cMap[i.client].name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>}
                      <Actor actor={i.created_by} size="sm" />
                    </div>
                  </div>
                ))}
                {!cards.length && <div className="colm-empty">Drop here</div>}
              </div>
              {!cards.length && s === 'idea' && over !== s && <button className="btn ghost sm icon add" title="New idea" onClick={() => onNew('reel', 'idea')}><Icon name="Plus" size={15} /></button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
