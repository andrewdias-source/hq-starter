// Instagram API. Two kinds of token work:
//  • "Unified login" (all Meta apps created after Oct 2026, incl. this HQ's own app): a system-user token that never expires,
//    called on graph.facebook.com; the Instagram account comes from /me/assigned_instagram_accounts.
//  • "Instagram login" (older apps): a 60-day token on graph.instagram.com, refreshed automatically.
// saveToken() detects which one it got and stores IG_API_HOST next to the token.
import { env, writeEnv } from './env.js';

export const SCOPES = [
  'instagram_business_basic',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_messages',
  'instagram_business_manage_insights',
];
// No version pinned = the version that was current when the Meta app was created (Meta's documented default).
// Set IG_API_VERSION=v27.0 in .env to pin one.
const FB = 'graph.facebook.com', IGH = 'graph.instagram.com';
const hostOf = (acct) => env(key('IG_API_HOST', acct)) || IGH;
export const isFacebookHost = (acct) => hostOf(acct) === FB;
const base = (acct, host = hostOf(acct)) => `https://${host}${env('IG_API_VERSION') ? '/' + env('IG_API_VERSION') : ''}`;
// One Instagram login per client. Your own account uses the plain keys (IG_ACCESS_TOKEN…);
// a client uses suffixed keys, e.g. IG_ACCESS_TOKEN__JO_SMITH. All live in app/hq/.env only.
export { HOUSE } from './config.js';
import { HOUSE } from './config.js';
export const key = (base, acct = HOUSE) => (!acct || acct === HOUSE ? base : `${base}__${acct.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`);
export const token = (acct) => env(key('IG_ACCESS_TOKEN', acct));
export const userId = (acct) => env(key('IG_USER_ID', acct));
export const connected = (acct) => !!token(acct);

export class IGError extends Error {
  constructor(e, status) {
    super(e?.error_user_msg || e?.message || `Instagram error ${status}`);
    this.code = e?.code; this.subcode = e?.error_subcode; this.status = status; this.raw = e;
  }
}

export async function ig(pathname, { method = 'GET', params = {}, json, tokenOverride, acct, host } = {}) {
  const t = tokenOverride || token(acct);
  if (!t) throw new IGError({ message: 'Instagram is not connected yet' }, 401);
  const url = new URL(pathname.startsWith('http') ? pathname : base(acct, host) + pathname);
  const init = { method, headers: { Authorization: `Bearer ${t}` } };
  if (json) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(json);
  } else if (method === 'POST') {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    init.body = body;
  }
  if (method !== 'POST' || json) for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new IGError(data.error, res.status);
  return data;
}

// Follow `paging.next` up to `max` rows.
export async function igAll(pathname, params, max = 100, acct) {
  let page = await ig(pathname, { params, acct });
  const rows = [...(page.data || [])];
  while (page.paging?.next && rows.length < max) {
    page = await ig(page.paging.next, { acct });
    rows.push(...(page.data || []));
  }
  return rows.slice(0, max);
}

const PROFILE = 'username,name,profile_picture_url,followers_count,follows_count,media_count,biography';
export const me = (acct) => isFacebookHost(acct)
  ? ig(`/${userId(acct)}`, { acct, params: { fields: `id,${PROFILE}` } })
  : ig('/me', { acct, params: { fields: `user_id,account_type,${PROFILE}` } });

// ---- tokens ----
// Work out what kind of token this is and which Instagram account it controls.
async function resolve(t, want) {
  const tries = [
    async () => { // Unified login: system-user token
      const r = await ig('/me/assigned_instagram_accounts', { tokenOverride: t, host: FB, params: { fields: 'id,username' } });
      const list = r.data || [];
      const hit = list.find((a) => !want || a.username === want) || list[0];
      if (!hit) throw new Error('No Instagram account is assigned to this token');
      return { host: FB, id: hit.id, username: hit.username || (await ig(`/${hit.id}`, { tokenOverride: t, host: FB, params: { fields: 'username' } })).username, expires: null };
    },
    async () => { // Facebook login: user or page token → the Page's Instagram account
      const r = await ig('/me/accounts', { tokenOverride: t, host: FB, params: { fields: 'instagram_business_account{id,username}' } });
      const acc = (r.data || []).map((p) => p.instagram_business_account).filter(Boolean);
      const hit = acc.find((a) => !want || a.username === want) || acc[0];
      if (!hit) throw new Error('No Instagram professional account linked to this login');
      return { host: FB, id: hit.id, username: hit.username, expires: null };
    },
    async () => { // Instagram login (older apps)
      const p = await ig('/me', { tokenOverride: t, host: IGH, params: { fields: 'user_id,username' } });
      return { host: IGH, id: p.user_id || p.id, username: p.username, expires: 60 * 86400 };
    },
  ];
  let last;
  for (const f of tries) { try { return await f(); } catch (e) { last = e; } }
  throw new IGError({ message: `That token didn't work: ${last?.message || 'unknown error'}` }, 400);
}

export async function saveToken(newToken, expiresInSec, acct = HOUSE, want) {
  const r = await resolve(newToken, want);
  const life = expiresInSec || r.expires;
  writeEnv({
    [key('IG_ACCESS_TOKEN', acct)]: newToken,
    [key('IG_API_HOST', acct)]: r.host,
    [key('IG_USER_ID', acct)]: r.id,
    [key('IG_USERNAME', acct)]: r.username,
    [key('IG_TOKEN_SAVED_AT', acct)]: new Date().toISOString(),
    [key('IG_TOKEN_EXPIRES_AT', acct)]: life ? new Date(Date.now() + life * 1000).toISOString() : 'never',
  });
  return { username: r.username, id: r.id, host: r.host };
}
export function forget(acct = HOUSE) {
  writeEnv(Object.fromEntries(['IG_ACCESS_TOKEN', 'IG_API_HOST', 'IG_USER_ID', 'IG_USERNAME', 'IG_TOKEN_SAVED_AT', 'IG_TOKEN_EXPIRES_AT'].map((b) => [key(b, acct), ''])));
}

// Long-lived tokens last 60 days. Refresh when older than 24h and inside the last 20 days.
export async function refreshTokenIfDue(force = false, acct = HOUSE) {
  const t = token(acct);
  if (!t || isFacebookHost(acct)) return null; // Unified-login tokens don't expire
  const saved = Date.parse(env(key('IG_TOKEN_SAVED_AT', acct), 0));
  const expires = Date.parse(env(key('IG_TOKEN_EXPIRES_AT', acct), 0));
  const due = force || !expires || expires - Date.now() < 20 * 86400e3;
  if (!due || Date.now() - saved < 24 * 3600e3) return null;
  const res = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(t)}`);
  const data = await res.json();
  if (!res.ok || data.error) throw new IGError(data.error, res.status);
  writeEnv({
    [key('IG_ACCESS_TOKEN', acct)]: data.access_token,
    [key('IG_TOKEN_SAVED_AT', acct)]: new Date().toISOString(),
    [key('IG_TOKEN_EXPIRES_AT', acct)]: new Date(Date.now() + data.expires_in * 1000).toISOString(),
  });
  return data.expires_in;
}

// OAuth (Business Login for Instagram). Only needed if the owner prefers "Connect" over pasting a dashboard token.
export function authorizeUrl(redirectUri, state) {
  const u = new URL('https://www.instagram.com/oauth/authorize');
  u.searchParams.set('client_id', env('IG_APP_ID'));
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', SCOPES.join(','));
  u.searchParams.set('state', state);
  u.searchParams.set('enable_fb_login', 'false');
  return u.toString();
}
export async function exchangeCode(code, redirectUri) {
  const body = new FormData();
  body.set('client_id', env('IG_APP_ID'));
  body.set('client_secret', env('IG_APP_SECRET'));
  body.set('grant_type', 'authorization_code');
  body.set('redirect_uri', redirectUri);
  body.set('code', code.replace(/#_$/, ''));
  const r1 = await fetch('https://api.instagram.com/oauth/access_token', { method: 'POST', body });
  const short = await r1.json();
  if (!r1.ok || short.error_message || short.error) throw new IGError(short.error || { message: short.error_message }, r1.status);
  const shortToken = short.access_token || short.data?.[0]?.access_token;
  const r2 = await fetch(`https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(env('IG_APP_SECRET'))}&access_token=${encodeURIComponent(shortToken)}`);
  const long = await r2.json();
  if (!r2.ok || long.error) throw new IGError(long.error, r2.status);
  return saveToken(long.access_token, long.expires_in);
}

// ---- publishing primitives ----
export const createContainer = (params, acct) => ig(`/${userId(acct)}/media`, { method: 'POST', params, acct });
export const containerStatus = (id, acct) => ig(`/${id}`, { params: { fields: 'status_code,status' }, acct });
export const publishContainer = (id, acct) => ig(`/${userId(acct)}/media_publish`, { method: 'POST', params: { creation_id: id }, acct });
export const publishingLimit = (acct) => ig(`/${userId(acct)}/content_publishing_limit`, { params: { fields: 'quota_usage,config' }, acct });

// ---- comments ----
export const replyToComment = (id, message, acct) => ig(`/${id}/replies`, { method: 'POST', params: { message }, acct });
export const hideComment = (id, hide, acct) => ig(`/${id}`, { method: 'POST', params: { hide }, acct });
export const deleteComment = (id, acct) => ig(`/${id}`, { method: 'DELETE', acct });

// ---- messages ----
export async function sendMessage(recipientId, text, acct) {
  const json = { recipient: { id: recipientId }, message: { text } };
  try { return await ig(`/${userId(acct)}/messages`, { method: 'POST', json, acct }); }
  catch (e) { if (!isFacebookHost(acct)) throw e; return ig('/me/messages', { method: 'POST', json, acct }); }
}
