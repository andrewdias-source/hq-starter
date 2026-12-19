import { useEffect, useRef, useState } from 'react';
import { Icon, UserAv, MiniRing, Empty, useToast } from '../components/ui.jsx';
import { api, useLive, ago, until } from '../lib/api.js';

const windowColor = (frac) => (frac > 0.5 ? 'var(--text-2)' : frac > 0.2 ? 'var(--warn)' : 'var(--bad)');

export default function Inbox({ dash, query }) {
  const { data: rows } = useLive('/api/inbox');
  const [filter, setFilter] = useState(query.get('f') || 'need');
  const [sel, setSel] = useState(null);
  const connected = dash?.connected;

  const list = (rows || []).filter((r) => (filter === 'need' ? r.needsReply : filter === 'all' ? true : r.type === filter));
  const counts = { need: (rows || []).filter((r) => r.needsReply).length, dm: (rows || []).filter((r) => r.type === 'dm').length, comment: (rows || []).filter((r) => r.type === 'comment').length };
  const current = (rows || []).find((r) => r.id === sel?.id) || sel;
  useEffect(() => { if (!sel && list.length) setSel(list[0]); }, [rows, filter]);

  if (!connected) {
    return (
      <div className="page">
        <div className="ph"><div><div className="eyebrow">DMs + comments</div><h1>Inbox</h1></div></div>
        <div className="card"><Empty icon="MessagesSquare" title="Connect Instagram to see DMs and comments" sub="Every DM and comment lands here, with a timer on the 24-hour reply window.">
          <a className="btn ig" href="#/connect"><Icon name="Instagram" size={16} />Connect</a>
        </Empty></div>
      </div>
    );
  }

  return (
    <div className="page" style={{ maxWidth: 'none', paddingBottom: 20 }}>
      <div className="ph">
        <div><div className="eyebrow">DMs + comments</div><h1>Inbox</h1></div>
        <div className="acts"><button className="btn icon" title="Sync" onClick={() => api('/api/sync', { method: 'POST' })}><Icon name="RefreshCw" size={16} /></button></div>
      </div>
      <div className="card inbox">
        <div className="list">
          <div style={{ padding: 10, borderBottom: '1px solid var(--line)' }}>
            <div className="seg" style={{ width: '100%' }}>
              {[['need', 'Needs reply', 'CircleDot'], ['all', 'All', 'Inbox'], ['dm', 'DMs', 'Send'], ['comment', 'Comments', 'MessageSquareText']].map(([k, l, ic]) => (
                <button key={k} className={filter === k ? 'on' : ''} style={{ flex: 1, justifyContent: 'center' }} onClick={() => setFilter(k)}>
                  <Icon name={ic} size={13} />{k === 'all' ? l : <>{l}{counts[k] ? <span className={`badge ${k === 'need' ? 'hot' : ''}`} style={{ height: 17, minWidth: 17, fontSize: 10.5 }}>{counts[k]}</span> : null}</>}
                </button>
              ))}
            </div>
          </div>
          <div className="scroll">
            {list.map((r) => {
              const frac = r.windowEnds ? (Date.parse(r.windowEnds) - Date.now()) / 864e5 : 0;
              return (
                <button key={r.type + r.id} className={`msg-row ${current?.id === r.id ? 'on' : ''} ${r.needsReply ? 'need' : ''}`} onClick={() => setSel(r)}>
                  <span className="av-wrap">
                    <UserAv name={r.username} size="lg" />
                    <span className="ty" ><Icon name={r.type === 'dm' ? 'Send' : 'MessageSquareText'} size={9} /></span>
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <span className="who"><span className="ellip">{r.username}</span>{r.needsReply && <span className="dot" style={{ '--c': 'var(--accent)' }} />}{r.hidden && <Icon name="EyeOff" size={12} color="var(--text-3)" />}</span>
                    <span className="sn ellip" style={{ display: 'block' }}>{r.lastFromMe ? 'You: ' : ''}{r.text}</span>
                  </span>
                  <span className="rt">
                    {ago(r.time)}
                    {r.type === 'dm' && r.needsReply && frac > 0 && <MiniRing value={frac} color={windowColor(frac)} />}
                    {r.type === 'comment' && r.post?.thumb && <img className="pt" src={r.post.thumb} alt="" />}
                  </span>
                </button>
              );
            })}
            {!list.length && <Empty icon="PartyPopper" title={filter === 'need' ? 'Inbox zero' : 'Nothing here'} sub={filter === 'need' ? 'Every DM and comment has a reply' : ''} />}
          </div>
        </div>
        {current ? (current.type === 'dm' ? <DmThread row={current} quick={dash.settings.quick_replies} /> : <CommentThread row={current} quick={dash.settings.quick_replies} />)
          : <Empty icon="MousePointerClick" title="Pick a conversation" />}
      </div>
    </div>
  );
}

function Composer({ onSend, quick, placeholder, disabled }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await onSend(text.trim()); setText(''); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  return (
    <div className="composer">
      <div className="quick">{quick.map((q) => <button key={q} onClick={() => setText(q)}>{q}</button>)}</div>
      <div className="compose-row">
        <textarea className="textarea" rows={1} value={text} disabled={disabled} placeholder={placeholder} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || !e.shiftKey)) { e.preventDefault(); send(); } }} />
        <button className="btn primary icon" style={{ height: 42, width: 42 }} onClick={send} disabled={busy || disabled}><Icon name={busy ? 'Loader' : 'ArrowUp'} size={18} className={busy ? 'spin' : ''} /></button>
      </div>
    </div>
  );
}

function DmThread({ row, quick }) {
  const { data } = useLive(`/api/inbox/dm/${row.id}`);
  const end = useRef();
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data]);
  const left = row.windowEnds ? Date.parse(row.windowEnds) - Date.now() : -1;
  const frac = left / 864e5;
  return (
    <div className="thread">
      <div className="thread-h">
        <UserAv name={row.username} size="lg" />
        <div className="grow"><b>{row.username}</b><div className="faint" style={{ fontSize: 12 }}>Instagram DM</div></div>
        {row.windowEnds && (left > 0
          ? <span className="wring" style={{ color: windowColor(frac) }}><MiniRing value={frac} size={22} color={windowColor(frac)} />{until(row.windowEnds)} to reply</span>
          : <span className="wring" style={{ color: 'var(--text-3)' }}><Icon name="Clock" size={15} />Reply window closed</span>)}
        <button className="btn sm" onClick={() => api(`/api/inbox/dm/${row.id}/done`, { method: 'POST', body: { done: !row.done } })}><Icon name="Check" size={14} />{row.done ? 'Undo' : 'Done'}</button>
      </div>
      <div className="thread-b">
        {(data?.messages || []).map((m) => (
          <div key={m.id} style={{ display: 'contents' }}>
            <div className={`bub ${m.mine ? 'me' : 'them'}`}>{m.text || <Attachments list={m.attachments} />}</div>
          </div>
        ))}
        {data?.messages?.length ? <div className={`bub-t ${data.messages.at(-1).mine ? 'me' : ''}`}>{ago(data.messages.at(-1).created_time)}</div> : null}
        <div ref={end} />
      </div>
      <Composer quick={quick} disabled={left <= 0 && row.windowEnds} placeholder={left > 0 || !row.windowEnds ? 'Message…' : 'Instagram only allows replies within 24h of their last message'}
        onSend={(text) => api(`/api/inbox/dm/${row.id}/send`, { method: 'POST', body: { text } })} />
    </div>
  );
}

// Button messages (FewChat / ManyChat DMs) arrive as a generic_template: show the text and its buttons like Instagram does.
function Attachments({ list }) {
  const items = Array.isArray(list) ? list : list?.data || [];
  if (!items.length) return null;
  return items.map((a, i) => {
    const t = a.generic_template;
    if (t) return (
      <div key={i}>
        {t.title}{t.subtitle ? `\n${t.subtitle}` : ''}
        {(t.cta || []).length > 0 && <div className="bub-btns">{t.cta.map((b, j) => b.url
          ? <a key={j} className="bub-btn" href={b.url} target="_blank" rel="noreferrer">{b.title}</a>
          : <span key={j} className="bub-btn">{b.title}</span>)}</div>}
      </div>
    );
    const label = a.image_data ? '📷 Photo' : a.video_data ? '🎥 Video' : a.audio_data ? '🎤 Voice message' : a.share || a.link ? '🔗 Shared a post' : '📎 Attachment';
    const url = a.image_data?.url || a.video_data?.url || a.share?.link || a.link;
    return <div key={i}>{url ? <a href={url} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>{label}</a> : label}</div>;
  });
}

function CommentThread({ row, quick }) {
  const { data } = useLive(`/api/inbox/comment/${row.id}`);
  const toast = useToast();
  return (
    <div className="thread">
      <div className="thread-h">
        <UserAv name={row.username} size="lg" />
        <div className="grow"><b>{row.username}</b><div className="faint" style={{ fontSize: 12 }}>Comment · {ago(row.time)}{row.likes ? ` · ♥ ${row.likes}` : ''}</div></div>
        <button className="btn sm" title={row.hidden ? 'Unhide' : 'Hide from everyone else'} onClick={() => api(`/api/inbox/comment/${row.id}/hide`, { method: 'POST', body: { hide: !row.hidden } }).catch((e) => toast(e.message, 'err'))}>
          <Icon name={row.hidden ? 'Eye' : 'EyeOff'} size={14} />{row.hidden ? 'Unhide' : 'Hide'}
        </button>
        <button className="btn sm danger" onClick={() => confirm('Delete this comment on Instagram? This can’t be undone.') && api(`/api/inbox/comment/${row.id}`, { method: 'DELETE' }).catch((e) => toast(e.message, 'err'))}><Icon name="Trash2" size={14} /></button>
        <button className="btn sm" onClick={() => api(`/api/inbox/comment/${row.id}/done`, { method: 'POST', body: { done: !row.done } })}><Icon name="Check" size={14} />{row.done ? 'Undo' : 'Done'}</button>
      </div>
      <div className="thread-b">
        {row.post && (
          <a className="postref" href={row.post.permalink} target="_blank" rel="noreferrer">
            {row.post.thumb && <img src={row.post.thumb} alt="" />}
            <div className="grow muted ellip" style={{ fontSize: 13 }}>{row.post.caption || 'Your post'}</div>
            <Icon name="ExternalLink" size={15} color="var(--text-3)" />
          </a>
        )}
        <div className="bub them" style={{ opacity: row.hidden ? 0.5 : 1 }}>{row.text}</div>
        {(data?.replies || []).map((r) => <div key={r.id} className={`bub ${r.mine ? 'me' : 'them'}`}>{!r.mine && <b style={{ display: 'block', fontSize: 12 }}>{r.username}</b>}{r.text}</div>)}
      </div>
      <Composer quick={quick} placeholder={`Reply to @${row.username}…`} onSend={(text) => api(`/api/inbox/comment/${row.id}/reply`, { method: 'POST', body: { text } })} />
    </div>
  );
}
