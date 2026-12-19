import { useEffect, useState } from 'react';
import { Icon, Empty, useToast } from '../components/ui.jsx';
import { api, useLive, ago, fmt } from '../lib/api.js';
import { appName, houseName, houseShort, cfg } from '../lib/config.js';

export default function Connect({ dash, query }) {
  const { data: s, reload } = useLive('/api/settings');
  const [token, setToken] = useState('');
  const [appId, setAppId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [goals, setGoals] = useState(null);
  const toast = useToast();
  useEffect(() => { if (query.get('connected')) toast('Instagram connected'); if (query.get('error')) toast('Instagram sign-in was cancelled', 'err'); }, []);
  useEffect(() => { if (s && !goals) setGoals(s.settings); }, [s]);
  if (!s) return <div className="page"><Empty icon="Loader" /></div>;

  const p = dash?.profile;
  const app = s.appId ? `https://developers.facebook.com/apps/${s.appId}` : 'https://developers.facebook.com/apps';
  const steps = [
    { t: 'Meta developer account', d: s.hasApp || s.connected ? 'Done. Signed in with your Facebook.' : 'developers.facebook.com → Get Started → sign in with your Facebook and verify your account.', done: s.hasApp || s.connected, link: 'https://developers.facebook.com/apps/' },
    { t: `Your Meta app (“${appName()}”)`, d: s.hasApp || s.connected ? `Created${s.appId ? ` · App ID ${s.appId}` : ''}` : `My Apps → Create App → name it “${appName()}” → use case “Manage messaging & content on Instagram”.`, done: s.hasApp || s.connected, link: `${app}/dashboard/` },
    { t: `Accept the tester invite on ${cfg().house?.handle ? `@${cfg().house.handle}` : 'your Instagram'}`, d: 'Instagram app → Settings → Website permissions → Apps and websites → Tester invites → Accept.', done: s.connected },
    { t: 'Generate the token, paste it here', d: 'Use cases → Instagram → API setup with Unified login → 2. Generate access tokens → Add account. The token stays on this Mac.', done: s.connected, link: `${app}/use_cases/customize/?use_case_enum=INSTAGRAM_BUSINESS&selected_tab=Unified-Login-API-Setup` },
  ];
  const nowIdx = steps.findIndex((x) => !x.done);

  const saveToken = async () => {
    setBusy(true);
    try { const r = await api('/api/connect/token', { method: 'POST', body: { token } }); setToken(''); setReplacing(false); toast(`Connected @${r.username}`); reload(); }
    catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const saveApp = async () => {
    try { await api('/api/connect/app', { method: 'POST', body: { appId, secret: undefined, appSecret: secret } }); setAppId(''); setSecret(''); toast('App saved'); reload(); }
    catch (e) { toast(e.message, 'err'); }
  };
  const saveGoals = async (patch) => {
    const next = { ...goals, ...patch };
    setGoals(next);
    await api('/api/settings', { method: 'PATCH', body: patch }).catch((e) => toast(e.message, 'err'));
  };
  const days = s.tokenExpires && s.tokenExpires !== 'never' ? Math.round((Date.parse(s.tokenExpires) - Date.now()) / 864e5) : null;

  return (
    <div className="page">
      <div className="ph"><div><div className="eyebrow">Accounts + settings</div><h1>Instagram</h1></div></div>
      <div className="connect">
        <div className="col" style={{ gap: 16 }}>
          <div className="card hero-ig">
            <span className="av ig" style={{ width: 72, height: 72 }}>{p?.profile_picture_url ? <img src={p.profile_picture_url} alt="" /> : <Icon name="Instagram" size={30} />}</span>
            <div className="grow">
              <div className="row" style={{ gap: 8 }}><b style={{ fontSize: 20, fontWeight: 500, letterSpacing: '-.01em' }}>@{s.username || s.settings.handle}</b>
                <span className="chip"><span className="dot" style={{ '--c': s.connected ? 'var(--good)' : 'var(--text-3)' }} />{s.connected ? 'Connected' : 'Not connected'}</span></div>
              {s.connected
                ? <div className="muted" style={{ marginTop: 6 }}>{fmt(p?.followers_count)} followers · {fmt(p?.media_count)} posts · {days === null ? 'token never expires' : `token good for ${days} days`}{s.syncedAt ? ` · synced ${ago(s.syncedAt)} ago` : ''}</div>
                : <div className="muted" style={{ marginTop: 6 }}>Posting, trial reels, DMs, comments, insights</div>}
            </div>
            {s.connected && <div className="col" style={{ gap: 8 }}>
              <button className="btn" onClick={() => setReplacing(!replacing)}><Icon name="KeyRound" size={15} />New token</button>
              <button className="btn ghost sm" onClick={async () => { if (confirm('Disconnect Instagram from the HQ?')) { await api('/api/connect/disconnect', { method: 'POST' }); reload(); } }}>Disconnect</button>
            </div>}
          </div>
          {replacing && (
            <div className="card pad row">
              <Icon name="KeyRound" size={18} color="var(--brand-2)" />
              <input className="input" type="password" autoFocus placeholder="Paste the new access token" value={token} onChange={(e) => setToken(e.target.value)} />
              <button className="btn primary" disabled={!token || busy} onClick={saveToken}>{busy ? <Icon name="Loader" size={16} className="spin" /> : 'Replace'}</button>
            </div>
          )}

          <div className="card pad">
            <div className="card-h"><span className="eyebrow">Connect in 4 steps</span><span className="faint" style={{ fontSize: 12 }}>{steps.filter((x) => x.done).length}/4</span></div>
            <div className="stepper">
              {steps.map((st, i) => (
                <div key={i} className={`step ${st.done ? 'done' : ''} ${i === nowIdx ? 'now' : ''}`}>
                  <div className="num">{st.done ? <Icon name="Check" size={18} /> : i + 1}</div>
                  <div>
                    <h4>{st.t}</h4>
                    <p>{st.d}</p>
                    {st.link && !st.done && <a className="btn sm" style={{ marginTop: 10 }} href={st.link} target="_blank" rel="noreferrer">Open<Icon name="ExternalLink" size={13} /></a>}
                    {i === 3 && !s.connected && (
                      <div className="row" style={{ marginTop: 12 }}>
                        <input className="input" type="password" placeholder="Paste access token" value={token} onChange={(e) => setToken(e.target.value)} />
                        <button className="btn primary" disabled={!token || busy} onClick={saveToken}>{busy ? <Icon name="Loader" size={16} className="spin" /> : 'Connect'}</button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card pad">
            <div className="card-h"><span className="eyebrow">Sync health</span></div>
            <div className="kv">
              {['profile', 'media', 'insights', 'comments', 'dms', 'token'].map((k) => {
                const st = s.syncStatus[k];
                return [
                  <span key={k + 'l'} style={{ textTransform: 'capitalize' }}>{k === 'dms' ? 'DMs' : k}</span>,
                  <span key={k + 'v'} className="row" style={{ gap: 8 }}><span className="dot" style={{ '--c': !st ? 'var(--text-3)' : st.ok ? 'var(--good)' : 'var(--bad)' }} />{!st ? 'Waiting' : st.ok ? `OK · ${ago(st.at)} ago` : <span className="ellip" title={st.msg}>{st.msg}</span>}</span>,
                ];
              })}
            </div>
          </div>
        </div>

        <div className="col" style={{ gap: 16 }}>
          <div className="card pad">
            <div className="card-h"><span className="eyebrow">Goals</span></div>
            {goals && (
              <div className="kv">
                <span>Posts / week</span><input className="input" type="number" min="1" max="50" value={goals.goal_posts_per_week} onChange={(e) => saveGoals({ goal_posts_per_week: +e.target.value })} style={{ width: 100 }} />
                <span>Bank target</span><input className="input" type="number" min="1" max="60" value={goals.goal_bank_days} onChange={(e) => saveGoals({ goal_bank_days: +e.target.value })} style={{ width: 100 }} />
                <span>Default time</span><input className="input" type="time" value={goals.default_post_time} onChange={(e) => saveGoals({ default_post_time: e.target.value })} style={{ width: 130 }} />
              </div>
            )}
          </div>
          <div className="card pad">
            <div className="card-h"><span className="eyebrow">Quick replies</span></div>
            {goals && <textarea className="textarea" rows={5} defaultValue={goals.quick_replies.join('\n')} onBlur={(e) => saveGoals({ quick_replies: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />}
            <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>One per line. They show as one-tap chips in the inbox.</div>
          </div>
          <div className="card pad">
            <div className="card-h"><span className="eyebrow">Where things live</span></div>
            <div className="kv">
              <span>Library</span><span className="code">{s.settings.library_dir?.replace(/.*CloudStorage\/GoogleDrive-[^/]+\//, 'Drive / ')}</span>
              <span>Media host</span><span className="row" style={{ gap: 8 }}><span className="dot" style={{ '--c': s.host.error && !s.host.lastOk ? 'var(--bad)' : s.host.lastOk ? 'var(--good)' : 'var(--text-3)' }} />{s.host.lastOk ? `Cloudflare · used ${ago(s.host.lastOk)} ago` : 'Cloudflare · first use on first post'}</span>
              <span>Posting</span><span className="muted">Scheduled posts go out while this Mac is awake</span>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
