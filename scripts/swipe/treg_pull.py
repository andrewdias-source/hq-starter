#!/usr/bin/env python3
"""Watchlist collector through treg (https://treg.to: sign up, add credit, then `treg login` once on this Mac).

For each account: its newest posts of every format (anyapi.instagram.user.posts, 12 a page, about $0.0024 a page),
optionally deeper reel history (anyapi.instagram.user.reels), saved straight into the swipe library
(app/hq/data/swipe.db), optionally with the cover image of the strongest posts. Read only: nothing is liked, followed
or sent. The accounts are the ones in swipe/watchlist.md (`swipe.py watchlist` reads it) plus your own accounts.

    python3 scripts/swipe/treg_pull.py                      # nightly: every watched account, 1 page (weekly lanes on Mondays)
    python3 scripts/swipe/treg_pull.py --cadence all --pages 3
    python3 scripts/swipe/treg_pull.py --handles a b --reel-pages 8 --pages 3     # a deep first pull
    python3 scripts/swipe/treg_pull.py --fit swipe/fit.json                       # optional: which client each account fits

Then `swipe.py analyse` scores every post against its own account (daily.sh does this).
"""
import argparse, datetime as dt, json, os, re, shutil, subprocess, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import swipe as S  # noqa: E402

TREG = next((p for p in (os.path.expanduser("~/.local/bin/treg"), "/usr/local/bin/treg", "/opt/homebrew/bin/treg") if os.path.exists(p)), "treg")
THUMBS = os.path.join(S.DATA, "thumbs")
FMT = {"clips": "reel", "carousel_container": "carousel", "feed": "image"}
STATE = {"calls": 0, "broke": None}  # broke = why treg stopped answering (empty balance), so the run stops instead of pulling nothing


def call(endpoint, body):
    """One treg call -> the `data` dict, or None. treg's output can carry text after the JSON."""
    if STATE["broke"]:
        return None
    err = ""
    for attempt in range(2):
        try:
            r = subprocess.run([TREG, "call", endpoint, "--data", json.dumps(body)], capture_output=True, text=True, timeout=150)
            t = r.stdout
            if "{" not in t:
                raise ValueError((r.stderr or t).strip()[:200])
            d, _ = json.JSONDecoder().raw_decode(t[t.index("{"):])
            det = d.get("detail") if isinstance(d.get("detail"), dict) else {}
            if det.get("error") == "insufficient_balance":
                STATE["broke"] = "treg balance is empty ($%.4f left). Add credit at https://treg.to/app#billing" % (det.get("balance_micro", 0) / 1e6)
                return None
            STATE["calls"] += 1
            o = d.get("output", d)
            return o.get("data", o) if isinstance(o, dict) else None
        except Exception as e:  # noqa: BLE001
            err = str(e)
            time.sleep(3)
    print("  ! %s %s: %s" % (endpoint, body.get("handle"), err[:160]))
    return None


def code_of(p):
    if p.get("shortcode"):
        return p["shortcode"]
    m = re.search(r"/(?:p|reel|tv)/([^/?]+)", p.get("url") or "")
    return m.group(1) if m else None


def media_list(p):
    m = p.get("media") or []
    if isinstance(m, str):
        try:
            m = json.loads(m.replace("'", '"'))
        except Exception:  # noqa: BLE001
            m = []
    return m if isinstance(m, list) else []


def pull(handle, pages, reel_pages):
    """All posts seen for one account: {code: record}."""
    seen, prof = {}, {}
    for endpoint, n in (("anyapi.instagram.user.posts", pages), ("anyapi.instagram.user.reels", reel_pages)):
        cursor = None
        for _ in range(n):
            body = {"handle": handle}
            if cursor:
                body["cursor"] = cursor
            d = call(endpoint, body)
            if not d:
                break
            rows = d.get("posts") or d.get("reels") or []
            for p in rows:
                c = code_of(p)
                if not c:
                    continue
                if endpoint.endswith("reels"):
                    p.setdefault("productType", "clips")
                seen[c] = {**seen.get(c, {}), **{k: v for k, v in p.items() if v not in (None, "", [])}}
                prof = prof or {"full_name": p.get("displayName"), "verified": 1 if str(p.get("verified")) == "True" else 0}
            cursor = d.get("nextCursor")
            if not cursor or not rows:
                break
    return handle, seen, prof


def as_int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def save(con, handle, seen, prof):
    S.upsert_account(con, handle, source="treg", **{k: v for k, v in prof.items() if v is not None})
    con.execute("UPDATE accounts SET profile_read_at=? WHERE username=?", (S.today(), handle))
    covers = {}
    for c, p in seen.items():
        fmt = FMT.get(p.get("productType"), "reel" if p.get("views") else "image")
        m = media_list(p)
        if fmt == "image" and len(m) > 1:
            fmt = "carousel"
        t = as_int(p.get("createdUtc"))
        when = dt.datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M") if t else None
        song = " — ".join(x for x in (p.get("soundTitle"), p.get("soundAuthor")) if x and x != "Original audio") or None
        if p.get("soundTitle") == "Original audio":
            song = "Original audio"
        S.upsert_post(con, c, "treg", username=handle, format=fmt, posted_at=when, caption=p.get("caption"),
                      likes=None if str(p.get("countsHidden")) == "True" else as_int(p.get("likes")),  # hidden counts come back as 3
                      comments=as_int(p.get("comments")), views=as_int(p.get("views")),
                      shares=as_int(p.get("reshares")), duration=float(p["durationSeconds"]) if p.get("durationSeconds") else None,
                      slides=len(m) if fmt == "carousel" else None, music=song, location=p.get("locationName"),
                      url=p.get("url") or S.post_url(c, fmt),
                      likes_hidden=1 if str(p.get("countsHidden")) == "True" else 0)
        con.execute("UPDATE posts SET pinned=? WHERE code=?", (1 if str(p.get("isPinned")) == "True" else 0, c))
        if m and isinstance(m[0], dict) and m[0].get("url"):
            covers[c] = m[0]["url"]
    return covers


def fetch_covers(con, covers, top):
    """Cover images for the account's strongest posts (and any without one yet that rank in its top `top`)."""
    os.makedirs(THUMBS, exist_ok=True)
    got = 0
    by_user = {}
    for c in covers:
        r = con.execute("SELECT username, views, likes, thumb FROM posts WHERE code=?", (c,)).fetchone()
        if r:
            by_user.setdefault(r["username"], []).append((c, r))
    for u, rows in by_user.items():
        rows.sort(key=lambda x: -((x[1]["views"] or 0) * 1 + (x[1]["likes"] or 0) * 20))
        for c, r in rows[:top]:
            if r["thumb"] and os.path.exists(os.path.join(THUMBS, r["thumb"])):
                continue
            f = os.path.join(THUMBS, c + ".jpg")
            try:
                req = urllib.request.Request(covers[c], headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=30) as resp, open(f, "wb") as out:
                    out.write(resp.read())
                subprocess.run(["sips", "-Z", "540", f], capture_output=True, timeout=30)
                con.execute("UPDATE posts SET thumb=? WHERE code=?", (c + ".jpg", c))
                got += 1
            except Exception as e:  # noqa: BLE001
                print("  ! cover %s: %s" % (c, str(e)[:80]))
    return got


def load_fit(con, path):
    """swipe/fit.json: {"<client slug>": ["handle", {"handle": "x", "why": "..."}], ...} -> client_fit table (HQ reads it)."""
    con.execute("CREATE TABLE IF NOT EXISTS client_fit (username TEXT, client TEXT, why TEXT, PRIMARY KEY (username, client))")
    fit = json.load(open(path))
    con.execute("DELETE FROM client_fit")
    n = 0
    for client, rows in fit.items():
        for r in rows:
            h, why = (r, "") if isinstance(r, str) else (r["handle"], r.get("why", ""))
            con.execute("INSERT OR REPLACE INTO client_fit VALUES(?,?,?)", (h.lower(), client, why))
            n += 1
    con.commit()
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--handles", nargs="*")
    ap.add_argument("--cadence", default="daily", choices=["daily", "all"])
    ap.add_argument("--pages", type=int, default=1, help="pages of all-format posts (12 each)")
    ap.add_argument("--reel-pages", type=int, default=0, help="extra pages of reel history")
    ap.add_argument("--covers", type=int, default=15, help="cover images for each account's top N posts")
    ap.add_argument("--fit")
    a = ap.parse_args()
    con = S.db()
    if a.fit:
        print("fit: %d account-client pairs" % load_fit(con, a.fit))
    if a.handles is not None and not a.handles:
        return
    if a.handles:
        handles = [h.lstrip("@").lower() for h in a.handles]
    else:
        weekly_day = dt.date.today().weekday() == 0
        rows = con.execute("SELECT username, lane FROM accounts WHERE on_watchlist=1 AND grp IS NOT NULL AND grp != 'own'").fetchall()
        handles = [r["username"] for r in rows if a.cadence == "all" or weekly_day or "(weekly)" not in (r["lane"] or "").lower()]
        # Your own accounts (yours + every client's) every night too, so HQ shows each post's views, likes, comments
        # and shares on the calendars.
        handles += [r["username"] for r in con.execute("SELECT username FROM accounts WHERE grp = 'own'") if r["username"] not in handles]
    if not handles:
        print("treg pull: no accounts to pull (swipe/watchlist.md is empty and no own accounts are known yet)")
        con.execute("INSERT INTO runs VALUES(?,?,?)", (S.now(), "treg_pull", "0 accounts: watchlist empty"))
        con.commit()
        return
    if TREG == "treg" and not shutil.which("treg"):
        print("treg pull: STOP: treg isn't installed. Sign up at https://treg.to, install it, run `treg login`, then refresh.")
        con.execute("INSERT INTO runs VALUES(?,?,?)", (S.now(), "treg_pull", "STOP: treg isn't installed on this Mac (https://treg.to)"))
        con.commit()
        sys.exit(2)
    print("treg pull: %d accounts, %d post page(s) + %d reel page(s) each" % (len(handles), a.pages, a.reel_pages))
    calls = posts = covers = 0
    with ThreadPoolExecutor(6) as ex:
        for handle, seen, prof in ex.map(lambda h: pull(h, a.pages, a.reel_pages), handles):
            if not seen:
                if not STATE["broke"]:
                    print("  - @%s: nothing (private, renamed or not found)" % handle)
                continue
            cv = save(con, handle, seen, prof)
            covers += fetch_covers(con, cv, a.covers)
            posts += len(seen)
            con.commit()
    calls = STATE["calls"]
    note = "%d accounts, %d posts, %d new covers, %d calls (~$%.2f)" % (len(handles), posts, covers, calls, calls * 0.0024)
    if STATE["broke"]:
        note = "STOP: %s. Got %s" % (STATE["broke"], note)
    con.execute("INSERT INTO runs VALUES(?,?,?)", (S.now(), "treg_pull", note))
    con.commit()
    print("treg pull: " + note)
    if STATE["broke"]:
        sys.exit(2)


if __name__ == "__main__":
    main()
