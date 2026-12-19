#!/usr/bin/env python3
"""Swipe file engine.

One library (SQLite, git-ignored) fed by three sources:
  watchlist  accounts in swipe/watchlist.md, pulled through treg (scripts/swipe/treg_pull.py)
  own        your own account and your clients' accounts, mirrored from HQ's database
  inbox      JSON files dropped in app/hq/data/swipe/inbox/ (optional: a saved-posts reader, Apify, Meta)

    python3 scripts/swipe/swipe.py <command>

    init        make the database
    watchlist   read swipe/watchlist.md into the accounts table
    seed        load scripts/swipe/seed.json, if there is one
    ingest      load every file waiting in the inbox
    own         mirror your own accounts from HQ (read-only)
    thumbs F    copy saved screenshots into the thumbs folder (F = map JSON)
    breakdown   load the hand-made breakdowns in swipe/breakdowns/*.json
    analyse     account numbers, outliers, light breakdowns for new posts
    export      write the plain-text files in swipe/
    daily       write swipe/daily/YYYY-MM-DD.md (+ a picture page with thumbnails, on the Mac only)
    known       print the shortcodes already saved (a collector skips these)
    status      one-screen summary

Settings come from hq.config.json at the top of the HQ folder (hq.config.example.json shows the shape).
Python 3.9, standard library only (Pillow is used for thumbnails if present).
"""
import argparse, base64, csv, datetime as dt, glob, json, os, re, shutil, sqlite3, statistics, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "app", "hq", "data", "swipe")      # git-ignored
DB = os.path.join(ROOT, "app", "hq", "data", "swipe.db")      # git-ignored
HQ_DB = os.path.join(ROOT, "app", "hq", "data", "hq.db")
INBOX = os.path.join(DATA, "inbox")
THUMBS = os.path.join(DATA, "thumbs")
OUT = os.path.join(ROOT, "swipe")
HERE = os.path.dirname(os.path.abspath(__file__))


def load_config():
    """hq.config.json at the top of the HQ folder, over the same defaults as app/hq/server/config.js."""
    c = {"appName": "My HQ", "appId": "myhq", "niche": "", "clientsLabel": "Clients",
         "house": {"slug": "my-brand", "name": "My Brand", "handle": ""}}
    try:
        with open(os.path.join(ROOT, "hq.config.json"), encoding="utf-8") as f:
            mine = json.load(f)
    except (OSError, ValueError):
        mine = {}
    house = dict(c["house"], **(mine.get("house") or {}))
    c.update({k: v for k, v in mine.items() if v not in (None, "")})
    c["house"] = house
    return c


CONFIG = load_config()
HOUSE = CONFIG["house"]
# The two swipe files. "clients" = what your clients' kind of accounts post; "house" = what you post for your own business.
FILES = [("clients", "For my clients"), ("house", "For %s" % (HOUSE.get("name") or "me"))]
FILE_KEYS = {k for k, _ in FILES}

# ---- the outlier rule (also written in swipe/README.md) ---------------------
BASELINE_POSTS = 30      # non-pinned posts nearest in time to the one scored set its "usual" (the newest 30 = the account's usual today)
MIN_BASELINE = 8         # fewer than this: no verdict
OUTLIER_X = 5.0          # 5x the account's own median = outlier
BIG_OUTLIER_X = 10.0     # 10x = big outlier
MIN_AGE_DAYS = 2         # younger posts are still growing: scored, not flagged
MIN_COMMENTS = 25        # a comment outlier also needs at least this many comments

# Groups come from the headings in swipe/watchlist.md: a group id is "<file>:<slug>" (e.g. "clients:competitors"), so
# the part before the colon says which swipe file it feeds. "own" = your own account and your clients' accounts.
OWN = ("own", "Our own accounts")

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
  username TEXT PRIMARY KEY, full_name TEXT, grp TEXT, lane TEXT, niche TEXT, city TEXT, bio TEXT,
  followers INTEGER, following INTEGER, post_count INTEGER, verified INTEGER DEFAULT 0,
  posts_per_week REAL, median_likes REAL, median_comments REAL, median_views REAL, baseline_n INTEGER,
  outliers_share TEXT, outliers_share_auto TEXT, why_watch TEXT,
  on_watchlist INTEGER DEFAULT 0, source TEXT, first_seen TEXT, profile_read_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS account_stats (
  username TEXT, day TEXT, followers INTEGER, post_count INTEGER, PRIMARY KEY (username, day)
);
CREATE TABLE IF NOT EXISTS posts (
  code TEXT PRIMARY KEY, url TEXT, username TEXT, format TEXT, posted_at TEXT, caption TEXT,
  likes INTEGER, comments INTEGER, views INTEGER, shares INTEGER, reach INTEGER, saves INTEGER,
  keyword_people INTEGER, likes_hidden INTEGER DEFAULT 0,
  slides INTEGER, duration REAL, music TEXT, location TEXT, coauthors TEXT, pinned INTEGER DEFAULT 0,
  thumb TEXT, sheet TEXT,
  saved INTEGER DEFAULT 0, saved_rank INTEGER, saved_seen TEXT, saved_by TEXT, sources TEXT DEFAULT '',
  metric TEXT, score REAL, comment_score REAL, is_outlier INTEGER DEFAULT 0, outlier_since TEXT,
  first_seen TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS post_metrics (
  code TEXT, day TEXT, likes INTEGER, comments INTEGER, views INTEGER, shares INTEGER,
  PRIMARY KEY (code, day)
);
CREATE TABLE IF NOT EXISTS breakdowns (
  code TEXT PRIMARY KEY, hook TEXT, structure TEXT, text_pattern TEXT, layout TEXT, fonts TEXT,
  pacing TEXT, song TEXT, cta TEXT, why TEXT, tags TEXT, style TEXT,
  level TEXT, analysed_by TEXT, analysed_at TEXT
);
CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY, area TEXT, rule TEXT, evidence TEXT, confidence TEXT, source_doc TEXT, added TEXT
);
CREATE TABLE IF NOT EXISTS runs (at TEXT, command TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS watch_groups (id TEXT PRIMARY KEY, file TEXT, label TEXT, sort INTEGER);
CREATE INDEX IF NOT EXISTS posts_user ON posts(username, posted_at);
"""

ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"


def now():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M")


def today():
    return dt.date.today().isoformat()


def db():
    os.makedirs(DATA, exist_ok=True)
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    cols = [r[1] for r in con.execute("PRAGMA table_info(posts)")]
    for c in ("outlier_since", "saved_by"):
        if c not in cols:
            con.execute("ALTER TABLE posts ADD COLUMN %s TEXT" % c)
    return con


def code_time(code):
    """Instagram shortcodes carry the post time. Returns local ISO time or None."""
    try:
        n = 0
        for ch in code[:11]:
            n = n * 64 + ALPHABET.index(ch)
        ms = (n >> 23) + 1314220021721
        t = dt.datetime.fromtimestamp(ms / 1000)
        if 2010 < t.year < 2100:
            return t.strftime("%Y-%m-%d %H:%M")
    except Exception:
        pass
    return None


def num(s):
    """'1,188' -> 1188, '25.3K' -> 25300, '1.2M' -> 1200000."""
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return int(s)
    s = str(s).strip().replace(",", "")
    m = re.match(r"^([\d.]+)\s*([KkMmBb]?)$", s)
    if not m:
        return None
    v = float(m.group(1)) * {"": 1, "k": 1e3, "m": 1e6, "b": 1e9}[m.group(2).lower()]
    return int(round(v))


def short(n):
    if n is None:
        return "–"
    n = float(n)
    if n >= 1e6:
        return ("%.1fM" % (n / 1e6)).replace(".0M", "M")
    if n >= 1e4:
        return "%.0fK" % (n / 1e3)
    if n >= 1e3:
        return ("%.1fK" % (n / 1e3)).replace(".0K", "K")
    return "%d" % n


def post_url(code, fmt=None):
    return "https://www.instagram.com/%s/%s/" % ("reel" if fmt == "reel" else "p", code)


def add_source(old, new):
    parts = [p for p in (old or "").split(",") if p]
    if new and new not in parts:
        parts.append(new)
    return ",".join(parts)


def upsert_account(con, username, source=None, **f):
    username = username.strip().lstrip("@").lower()
    row = con.execute("SELECT * FROM accounts WHERE username=?", (username,)).fetchone()
    if not row:
        con.execute("INSERT INTO accounts(username, source, first_seen, updated_at) VALUES(?,?,?,?)",
                    (username, source, today(), now()))
    sets, vals = [], []
    for k, v in f.items():
        if v is None or v == "":
            continue
        sets.append("%s=?" % k)
        vals.append(v)
    if sets:
        con.execute("UPDATE accounts SET %s, updated_at=? WHERE username=?" % ", ".join(sets),
                    vals + [now(), username])
    return username


def upsert_post(con, code, source, **f):
    """Add or update a post. Empty values never overwrite what is already there."""
    row = con.execute("SELECT * FROM posts WHERE code=?", (code,)).fetchone()
    if not row:
        con.execute("INSERT INTO posts(code, first_seen, updated_at, sources) VALUES(?,?,?,'')",
                    (code, today(), now()))
        row = con.execute("SELECT * FROM posts WHERE code=?", (code,)).fetchone()
    f.setdefault("posted_at", None)
    if not row["posted_at"] and not f["posted_at"]:
        f["posted_at"] = code_time(code)
    f["sources"] = add_source(row["sources"], source)
    if f.get("username"):
        f["username"] = f["username"].lstrip("@").lower()
    fmt = f.get("format") or row["format"]
    if not row["url"] and not f.get("url"):
        f["url"] = post_url(code, fmt)
    sets, vals = [], []
    for k, v in f.items():
        if v is None or v == "":
            continue
        if k == "caption" and row["caption"] and len(row["caption"]) > len(v):
            continue  # keep the fuller caption
        sets.append("%s=?" % k)
        vals.append(v)
    con.execute("UPDATE posts SET %s, updated_at=? WHERE code=?" % ", ".join(sets), vals + [now(), code])
    if any(f.get(k) is not None for k in ("likes", "comments", "views", "shares")):
        con.execute("""INSERT INTO post_metrics(code, day, likes, comments, views, shares) VALUES(?,?,?,?,?,?)
            ON CONFLICT(code, day) DO UPDATE SET likes=COALESCE(excluded.likes, likes),
            comments=COALESCE(excluded.comments, comments), views=COALESCE(excluded.views, views),
            shares=COALESCE(excluded.shares, shares)""",
                    (code, today(), f.get("likes"), f.get("comments"), f.get("views"), f.get("shares")))


# ---- watchlist ---------------------------------------------------------------

def slugify(t):
    return re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-") or "general"


def file_of_heading(t):
    """'# For my clients' -> clients, '# For me' (or 'For <your business>') -> house."""
    t = t.lower()
    if "client" in t:
        return "clients"
    if re.search(r"\bfor me\b|\bmine\b|\bmy own\b|\bhouse\b", t) or (HOUSE.get("name") and HOUSE["name"].lower() in t):
        return "house"
    return None


def read_watchlist():
    """swipe/watchlist.md -> (groups, rows).

    `# For my clients` / `# For me` pick the file, every `## Heading` under it is a group, a `### Heading` is a lane
    inside the group ("(weekly)" in either heading = pulled on Mondays only). Rows are table lines that start with
    `| @handle |`. Anything inside <!-- --> is ignored, so the commented examples never count.
    groups = [(id, file, label)], rows = [(username, group id, lane, niche, why)]."""
    path = os.path.join(OUT, "watchlist.md")
    groups, out = [], []
    if not os.path.exists(path):
        return groups, out
    text = re.sub(r"<!--.*?-->", "", open(path, encoding="utf-8").read(), flags=re.S)
    file, label, lane, weekly = "clients", None, None, False

    def add_group(label):
        gid = "%s:%s" % (file, slugify(re.sub(r"\(weekly\)", "", label, flags=re.I)))
        if gid not in [g[0] for g in groups]:
            groups.append((gid, file, re.sub(r"\s*\(weekly\)", "", label, flags=re.I).strip()))
        return gid

    for line in text.splitlines():
        s = line.strip()
        if re.match(r"^# ", s):
            f = file_of_heading(s[2:])
            if f:
                file, label, lane, weekly = f, None, None, False
        elif s.startswith("## "):
            # A group only counts once a row lands in it, so headings like "How to fill it in" never become groups.
            label, lane, weekly = s[3:].strip(), None, "(weekly)" in s.lower()
        elif s.startswith("### "):
            lane = s[4:].strip()
        elif s.startswith("|") and "@" in s:
            cells = [c.strip() for c in s.strip("|").split("|")]
            m = re.match(r"@([A-Za-z0-9_.]+)", cells[0])
            if not m:
                continue
            g = add_group(label or "General")
            ln = lane or ""
            if weekly and "(weekly)" not in ln.lower():
                ln = (ln + " (weekly)").strip()
            out.append((m.group(1).lower(), g, ln or None, cells[1] if len(cells) > 1 else "",
                        cells[2] if len(cells) > 2 else ""))
    return groups, out


def group_list(con):
    """[(id, label, file)] in watchlist order: every group that has accounts or is on the watchlist. 'own' is left out."""
    seen, out = set(), []
    for r in con.execute("SELECT id, label, file FROM watch_groups ORDER BY sort"):
        seen.add(r["id"])
        out.append((r["id"], r["label"], r["file"]))
    for r in con.execute("SELECT DISTINCT grp FROM accounts WHERE grp IS NOT NULL AND grp != 'own'"):
        if r["grp"] not in seen and ":" in r["grp"]:
            out.append((r["grp"], r["grp"].split(":", 1)[1].replace("-", " ").capitalize(), r["grp"].split(":", 1)[0]))
    return out


def cmd_watchlist(con, args):
    groups, rows = read_watchlist()
    con.execute("DELETE FROM watch_groups")
    for i, (gid, f, label) in enumerate(groups):
        con.execute("INSERT OR REPLACE INTO watch_groups(id, file, label, sort) VALUES(?,?,?,?)", (gid, f, label, i))
    con.execute("UPDATE accounts SET on_watchlist=0 WHERE grp != 'own' OR grp IS NULL")
    for u, grp, lane, niche, why in rows:
        upsert_account(con, u, source="watchlist", grp=grp, lane=lane, niche=niche, why_watch=why)
        con.execute("UPDATE accounts SET on_watchlist=1, lane=? WHERE username=?", (lane, u))
    con.commit()
    by = {}
    for _, g, *_ in rows:
        by[g] = by.get(g, 0) + 1
    print("watchlist: %d accounts in %d groups%s" % (len(rows), len(groups),
          "".join("\n  %-32s %d" % (g, n) for g, n in by.items())))
    if not rows:
        print("  (swipe/watchlist.md has no accounts yet: add a row like `| @handle | what they post | why you watch |`)")


# ---- ingest ------------------------------------------------------------------

def parse_header(h, exact):
    """Profile header text from the page -> dict. Never keeps 'Followed by ...' (the reader's own graph)."""
    out = {}
    if not h:
        return out
    h = re.split(r"\s\|\s(?:Followed by|Follow|Following|Message)\b", h)[0]
    segs = [s.strip() for s in h.split(" | ") if s.strip()]
    for i, s in enumerate(segs):
        m = re.match(r"^([\d.,KMkm]+) posts?$", s)
        if m:
            out["post_count"] = num(m.group(1))
            if i >= 2:
                out["full_name"] = segs[1]
                if i >= 3:
                    out["category"] = " · ".join(segs[2:i])
        m = re.match(r"^([\d.,KMkm]+) followers?$", s)
        if m:
            out["followers"] = num(m.group(1))
        m = re.match(r"^([\d.,KMkm]+) following$", s)
        if m:
            out["following"] = num(m.group(1))
            bio = [b for b in segs[i + 1:] if b not in ("more", "...") and not re.search(r"\band \d+ more$", b)]
            out["bio"] = " / ".join(bio)[:500]
    if exact:
        e = num(exact[0])
        if e:
            out["followers"] = e
    return out


def ingest_chrome(con, d):
    n_posts = n_prof = 0
    acct = d.get("saved_account")
    order = d.get("saved_order") or []
    for u, r in (d.get("profiles") or {}).items():
        h = parse_header(r.get("header"), r.get("exact"))
        read_at = dt.datetime.fromtimestamp(r["read_at"] / 1000).strftime("%Y-%m-%d %H:%M") if r.get("read_at") else now()
        upsert_account(con, u, source="chrome", full_name=h.get("full_name"), bio=h.get("bio"),
                       followers=h.get("followers"), following=h.get("following"),
                       post_count=h.get("post_count"), profile_read_at=read_at)
        if h.get("followers"):
            con.execute("INSERT OR REPLACE INTO account_stats(username, day, followers, post_count) VALUES(?,?,?,?)",
                        (u.lower(), read_at[:10], h.get("followers"), h.get("post_count")))
        views = {c: num(x.get("shown")) for c, x in (r.get("reels") or {}).items()}
        allp = dict(r.get("reels") or {})
        allp.update(r.get("posts") or {})
        for code, x in allp.items():
            icons = x.get("icons") or ""
            is_reel = x.get("kind") == "reel" or "Clip" in icons or code in views
            fmt = "reel" if is_reel else "carousel" if "Carousel" in icons else "image"
            likes = comments = None
            if code in (r.get("posts") or {}):
                nums = [num(t) for t in (x.get("hover") or "").split() if num(t) is not None]
                if len(nums) >= 2:
                    likes, comments = nums[0], nums[1]
                elif len(nums) == 1:
                    comments = nums[0]          # like count hidden by the owner
            alt = x.get("alt") or ""
            caption = None if re.match(r"^Photo (shared )?by ", alt) or not alt else alt
            upsert_post(con, code, "watchlist", username=u, format=fmt, caption=caption, likes=likes,
                        comments=comments, views=views.get(code),
                        pinned=1 if "Pinned" in icons else None)
            n_posts += 1
        n_prof += 1
    for code, r in (d.get("posts") or {}).items():
        fmt = "carousel" if r.get("media_type") == 8 else "reel" if r.get("media_type") == 2 else "image"
        posted = dt.datetime.fromtimestamp(r["taken_at"]).strftime("%Y-%m-%d %H:%M") if r.get("taken_at") else None
        hidden = 1 if r.get("hide_counts") else 0
        is_save = code in set(order)
        upsert_post(con, code, "saves" if is_save else "watchlist", username=r.get("user"), format=fmt, posted_at=posted,
                    caption=r.get("caption"), likes=None if hidden else r.get("likes"),
                    comments=r.get("comments"), views=r.get("views"), shares=r.get("reshares"),
                    likes_hidden=hidden or None, slides=r.get("slides") if fmt == "carousel" else None,
                    duration=r.get("duration"), music=r.get("music"), location=r.get("location"),
                    coauthors=",".join(r.get("coauthors") or []) or None)
        if is_save:
            con.execute("UPDATE posts SET saved=1, saved_seen=COALESCE(saved_seen, ?) WHERE code=?", (today(), code))
        if r.get("user"):
            upsert_account(con, r["user"], source="saves" if is_save else "chrome", full_name=r.get("name"),
                           verified=1 if r.get("verified") else None)
        n_posts += 1
    for i, code in enumerate(order):
        row = con.execute("SELECT saved_by, saved_rank FROM posts WHERE code=?", (code,)).fetchone()
        if not row:
            continue
        by = add_source(row["saved_by"], acct) if acct else row["saved_by"]
        rank = i if row["saved_rank"] is None else min(i, row["saved_rank"])
        con.execute("UPDATE posts SET saved=1, saved_rank=?, saved_by=?, saved_seen=COALESCE(saved_seen, ?) WHERE code=?",
                    (rank, by, today(), code))
    return "chrome: %d post rows, %d profiles%s" % (n_posts, n_prof, " (saves of @%s)" % acct if acct else "")


def ingest_apify(con, d):
    """Items from apify/instagram-profile-scraper (one per account, with latestPosts)."""
    n = 0
    for it in d.get("items") or []:
        u = it.get("username")
        if not u:
            continue
        upsert_account(con, u, source="apify", full_name=it.get("fullName"), bio=(it.get("biography") or "")[:500],
                       followers=it.get("followersCount"), following=it.get("followsCount"),
                       post_count=it.get("postsCount"), verified=1 if it.get("verified") else None,
                       profile_read_at=now())
        if it.get("followersCount") is not None:
            con.execute("INSERT OR REPLACE INTO account_stats(username, day, followers, post_count) VALUES(?,?,?,?)",
                        (u.lower(), today(), it.get("followersCount"), it.get("postsCount")))
        for p in (it.get("latestPosts") or []) + (it.get("posts") or []):
            code = p.get("shortCode")
            if not code:
                continue
            t = (p.get("type") or "").lower()
            fmt = "reel" if t == "video" or p.get("productType") == "clips" else "carousel" if t == "sidecar" else "image"
            posted = None
            if p.get("timestamp"):
                try:
                    posted = dt.datetime.fromisoformat(p["timestamp"].replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:%M")
                except Exception:
                    pass
            likes = p.get("likesCount")
            upsert_post(con, code, "watchlist", username=u, format=fmt, posted_at=posted, caption=p.get("caption"),
                        likes=likes if likes is not None and likes >= 0 else None, comments=p.get("commentsCount"),
                        views=p.get("videoPlayCount") or p.get("videoViewCount"),
                        slides=len(p.get("childPosts") or []) or None, duration=p.get("videoDuration"),
                        music=(p.get("musicInfo") or {}).get("song_name"), location=p.get("locationName"),
                        pinned=1 if p.get("isPinned") else None)
            n += 1
    return "apify: %d post rows" % n


def ingest_meta(con, d):
    """Business Discovery results (scripts/swipe/meta_pull.py)."""
    n = 0
    for it in d.get("items") or []:
        u = (it.get("username") or "").lower()
        if not u:
            continue
        upsert_account(con, u, source="meta", full_name=it.get("name"), bio=(it.get("biography") or "")[:500],
                       followers=it.get("followers_count"), following=it.get("follows_count"),
                       post_count=it.get("media_count"), profile_read_at=now())
        if it.get("followers_count") is not None:
            con.execute("INSERT OR REPLACE INTO account_stats(username, day, followers, post_count) VALUES(?,?,?,?)",
                        (u, today(), it.get("followers_count"), it.get("media_count")))
        for m in (it.get("media") or {}).get("data") or []:
            code = m.get("shortcode")
            if not code:
                import re as _re
                mm = _re.search(r"/(?:p|reel)/([^/]+)/", m.get("permalink") or "")
                code = mm.group(1) if mm else None
            if not code:
                continue
            fmt = "carousel" if m.get("media_type") == "CAROUSEL_ALBUM" else "reel" if m.get("media_product_type") == "REELS" or m.get("media_type") == "VIDEO" else "image"
            posted = None
            try:
                posted = dt.datetime.strptime(m["timestamp"], "%Y-%m-%dT%H:%M:%S%z").astimezone().strftime("%Y-%m-%d %H:%M")
            except Exception:
                pass
            upsert_post(con, code, "watchlist", username=u, format=fmt, posted_at=posted, caption=m.get("caption"),
                        url=m.get("permalink"), likes=m.get("like_count"), comments=m.get("comments_count"),
                        views=m.get("view_count"), slides=len((m.get("children") or {}).get("data") or []) or None,
                        thumb=(code + ".jpg") if os.path.exists(os.path.join(THUMBS, code + ".jpg")) else None)
            n += 1
    return "meta: %d post rows, %d accounts, %d not readable" % (n, len(d.get("items") or []), len(d.get("failed") or {}))


def cmd_ingest(con, args):
    os.makedirs(os.path.join(INBOX, "done"), exist_ok=True)
    files = sorted(glob.glob(os.path.join(INBOX, "*.json")))
    for f in files:
        d = json.load(open(f, encoding="utf-8"))
        kind = d.get("kind")
        msg = ingest_apify(con, d) if kind == "apify-profiles" else ingest_meta(con, d) if kind == "meta-discovery" else ingest_chrome(con, d)
        con.execute("INSERT INTO runs VALUES(?,?,?)", (now(), "ingest", "%s: %s" % (os.path.basename(f), msg)))
        con.commit()
        shutil.move(f, os.path.join(INBOX, "done", os.path.basename(f)))
        print(msg)
    if not files:
        print("ingest: inbox empty")


# ---- our own accounts (mirror of what HQ already has; no second collection) --

def client_handles():
    """{client slug: instagram handle} from clients/<slug>/profile.md ("- **Instagram:** <link or @handle>")."""
    out = {}
    for p in glob.glob(os.path.join(ROOT, "clients", "*", "profile.md")):
        slug = os.path.basename(os.path.dirname(p))
        if slug.startswith(("_", ".")):
            continue
        md = open(p, encoding="utf-8").read()
        m = re.search(r"instagram\.com/([A-Za-z0-9_.]+)", md) or re.search(r"\*\*Instagram:\*\*\s*@([A-Za-z0-9_.]+)", md)
        if m:
            out[slug] = m.group(1).lower()
    return out


def hq_rows(hq, q):
    """Rows from HQ's own database, or [] when that table isn't there (a fresh HQ)."""
    try:
        return hq.execute(q).fetchall()
    except sqlite3.Error:
        return []


def cmd_own(con, args):
    n = 0
    handles = client_handles()
    house_slug = HOUSE.get("slug")
    me = (HOUSE.get("handle") or "").lstrip("@").lower() or None
    for slug, h in handles.items():
        if slug == house_slug:
            me = me or h
            continue
        upsert_account(con, h, source="own", grp="own", niche="client: " + slug)
    if os.path.exists(HQ_DB):
        hq = sqlite3.connect("file:%s?mode=ro" % HQ_DB, uri=True)
        hq.row_factory = sqlite3.Row
        prof = hq_rows(hq, "SELECT value FROM settings WHERE key='profile'")
        p = {}
        if prof:
            try:
                p = json.loads(prof[0]["value"]) or {}
            except ValueError:
                p = {}
            me = (p.get("username") or me or "").lower() or None
        if me:
            upsert_account(con, me, source="own", grp="own", niche=HOUSE.get("name"), followers=p.get("followers_count"),
                           following=p.get("follows_count"), post_count=p.get("media_count"))
            for s in hq_rows(hq, "SELECT day, followers, media_count FROM snapshots WHERE followers IS NOT NULL"):
                con.execute("INSERT OR REPLACE INTO account_stats VALUES(?,?,?,?)", (me, s["day"], s["followers"], s["media_count"]))
        for s in hq_rows(hq, "SELECT client, day, followers FROM client_stats WHERE followers IS NOT NULL"):
            if s["client"] in handles:
                con.execute("INSERT OR REPLACE INTO account_stats VALUES(?,?,?,NULL)", (handles[s["client"]], s["day"], s["followers"]))
        for m in hq_rows(hq, "SELECT * FROM ig_media") if me else []:
            mm = re.search(r"instagram\.com/(?:p|reel)/([^/]+)/", m["permalink"] or "")
            if not mm:
                continue
            try:
                ins = json.loads(m["insights"] or "{}") or {}
            except ValueError:
                ins = {}
            fmt = "carousel" if m["media_type"] == "CAROUSEL_ALBUM" else "reel" if m["media_type"] == "VIDEO" else "image"
            posted = None
            try:
                posted = dt.datetime.strptime(m["timestamp"], "%Y-%m-%dT%H:%M:%S%z").astimezone().strftime("%Y-%m-%d %H:%M")
            except Exception:
                pass
            upsert_post(con, mm.group(1), "own", username=me, format=fmt, posted_at=posted, caption=m["caption"],
                        url=m["permalink"], likes=m["like_count"], comments=m["comments_count"],
                        views=ins.get("views"), reach=ins.get("reach"), saves=ins.get("saved"),
                        shares=ins.get("shares"), slides=len(json.loads(m["children"] or "[]")) or None)
            n += 1
        hq.close()
    elif me:
        upsert_account(con, me, source="own", grp="own", niche=HOUSE.get("name"))
    con.execute("INSERT INTO runs VALUES(?,?,?)", (now(), "own", "%d own post rows" % n))
    con.commit()
    print("own: %d post rows from HQ, %d client handles%s" % (n, len(handles), ", your account @%s" % me if me else
          " (no account of your own yet: set house.handle in hq.config.json)"))


# ---- seed + breakdowns -------------------------------------------------------

def load_breakdowns(con, items, by, level="full"):
    cols = ["hook", "structure", "text_pattern", "layout", "fonts", "pacing", "song", "cta", "why", "tags", "style"]
    for b in items:
        code = b["code"]
        vals = {c: (json.dumps(b[c], ensure_ascii=False) if isinstance(b.get(c), (list, dict)) else b.get(c)) for c in cols}
        old = con.execute("SELECT * FROM breakdowns WHERE code=?", (code,)).fetchone()
        if old:
            for c in cols:
                if not vals[c]:
                    vals[c] = old[c]
        con.execute("""INSERT OR REPLACE INTO breakdowns(code, hook, structure, text_pattern, layout, fonts, pacing,
            song, cta, why, tags, style, level, analysed_by, analysed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    [code] + [vals[c] for c in cols] + [b.get("level", level), by, today()])


def cmd_seed(con, args):
    f = os.path.join(HERE, "seed.json")
    if not os.path.exists(f):
        print("seed: no scripts/swipe/seed.json, nothing to load")
        return
    d = json.load(open(f, encoding="utf-8"))
    for a in d.get("accounts", []):
        u = a.pop("username")
        upsert_account(con, u, source="seed", **a)
    for p in d.get("posts", []):
        p = dict(p)
        code = p.pop("code")
        src = p.pop("source", "seed")
        upsert_post(con, code, src, **p)
    looked_at = {r[0] for r in con.execute("SELECT code FROM breakdowns WHERE level='full'")}
    load_breakdowns(con, [b for b in d.get("breakdowns", []) if b["code"] not in looked_at],
                    "seed.json", level="from-doc")
    for l in d.get("lessons", []):
        con.execute("INSERT OR REPLACE INTO lessons(id, area, rule, evidence, confidence, source_doc, added) VALUES(?,?,?,?,?,?,?)",
                    (l["id"], l.get("area"), l["rule"], l.get("evidence"), l.get("confidence"), l.get("source_doc"), today()))
    con.execute("INSERT INTO runs VALUES(?,?,?)", (now(), "seed", "%d posts, %d lessons" % (len(d.get("posts", [])), len(d.get("lessons", [])))))
    con.commit()
    print("seed: %d accounts, %d posts, %d breakdowns, %d lessons" % (
        len(d.get("accounts", [])), len(d.get("posts", [])), len(d.get("breakdowns", [])), len(d.get("lessons", []))))


def cmd_breakdown(con, args):
    files = [args.file] if args.file else sorted(glob.glob(os.path.join(OUT, "breakdowns", "*.json")))
    for f in files:
        d = json.load(open(f, encoding="utf-8"))
        load_breakdowns(con, d.get("breakdowns", []), d.get("by", "Claude (looked at the post)"))
        for a in d.get("accounts", []):
            a = dict(a)
            u = a.pop("username")
            upsert_account(con, u, **a)
        print("breakdown: %s: %d posts, %d account notes" % (os.path.basename(f), len(d.get("breakdowns", [])), len(d.get("accounts", []))))
    con.commit()


def cmd_thumbs(con, args):
    """Map JSON: {"vw":1920,"vh":907,"items":{code: screenshot_path}}. Copies the sheet and crops a cover."""
    d = json.load(open(args.file, encoding="utf-8"))
    os.makedirs(THUMBS, exist_ok=True)
    try:
        from PIL import Image
    except Exception:
        Image = None
    n = 0
    for code, src in d["items"].items():
        if not os.path.exists(src):
            print("missing", src)
            continue
        sheet = os.path.join(THUMBS, code + "-sheet.jpg")
        shutil.copyfile(src, sheet)
        thumb = None
        if Image:
            im = Image.open(sheet)
            p = con.execute("SELECT format, slides FROM posts WHERE code=?", (code,)).fetchone()
            ratio = d.get("ratios", {}).get(code, 0.5625 if p and p["format"] == "reel" else 0.8)
            full = p and p["format"] != "reel" and (p["slides"] or 1) <= 4
            cell_h = im.height if full else int((im.height - 3) / 2)
            cell_w = min(im.width, int(round(cell_h * ratio)))
            im.crop((0, 0, cell_w, cell_h)).save(os.path.join(THUMBS, code + ".jpg"), quality=88)
            thumb = code + ".jpg"
        con.execute("UPDATE posts SET sheet=?, thumb=COALESCE(?, thumb) WHERE code=?", (code + "-sheet.jpg", thumb, code))
        n += 1
    con.commit()
    print("thumbs: %d sheets in %s" % (n, THUMBS))


# ---- analysis ----------------------------------------------------------------

KEYWORD_RX = r"[Cc]omment\s+(?:the word\s+)?(?:[\"“”«'‘’]\s*([^\"“”»'‘’\n]{2,24}?)\s*[\"“”»'‘’]|([A-Z0-9]{3,})\b)"
CTA_RULES = [
    ("comment keyword", KEYWORD_RX),
    ("comment prompt", r"(tell me|let me know|drop|share).{0,40}(comment|below)|in the comments|👇"),
    ("save", r"\bsave (this|these|for|it)\b|save for later"),
    ("DM", r"\bdm (me|us)\b|send (me|us) a (dm|message)|message (me|us)"),
    ("link in bio", r"link in (my |the |our )?bio"),
    ("follow", r"\bfollow (me|us|@|for)\b"),
    ("call or text", r"\b(call|text)\b.{0,30}\d{3}[\s.-]\d{3}[\s.-]\d{4}"),
    ("share", r"\b(send|share) this (to|with)\b"),
]
# Topic tags read from the caption. Generic on purpose; add your own niche's in swipe/tags.json:
#   {"tags": [["before-after", "before (and|&) after"], ["pricing", "how much (does|do|is)|cost"]]}
TAG_RULES = [
    ("how-to", r"how to|here'?s how|step[s]? to|\d+ (steps|ways|tips|things)"),
    ("guide", r"\bguide\b|checklist|template|blueprint"),
    ("list", r"\b(top )?\d+ (things|reasons|mistakes|signs|ideas)\b"),
    ("mistakes", r"mistakes?|wrong about|myths?|stop doing"),
    ("opinion", r"unpopular opinion|hot take|boring|nobody tells"),
    ("story", r"\bwhen i\b|\bi was\b|years ago|true story|storytime"),
    ("before-after", r"before (and|&) after|transformation|\bbefore\b.{0,20}\bafter\b"),
    ("behind-the-scenes", r"behind the scenes|\bbts\b|day in (the|my) life|a day as"),
    ("results", r"results?|testimonial|review|client said|case study"),
    ("offer", r"\b(book|limited|spots?|discount|% off|free (quote|consult|estimate))\b"),
    ("local", r"neighbou?rhood|things to do|moving to|living in|\blocals?\b"),
    ("event", r"\b(event|tonight|this weekend|tickets?|line[- ]?up)\b"),
    ("mindset", r"leverage|mindset|discipline|success|freedom|purpose"),
    ("ai", r"\bai\b|chatgpt|claude|automation"),
    ("sales", r"\bsell(ing)?\b.{0,20}(product|offer|anything)|\bsales\b"),
    ("video-tips", r"iphone|film|shoot|videograph|0\.5x|tripod"),
]


def tag_rules():
    rules = list(TAG_RULES)
    f = os.path.join(OUT, "tags.json")
    if os.path.exists(f):
        try:
            for name, rx in json.load(open(f, encoding="utf-8")).get("tags", []):
                re.compile(rx)
                rules.append((name, rx))
        except (ValueError, re.error) as e:
            print("tags: swipe/tags.json skipped (%s)" % e)
    return rules


RULES = TAG_RULES


def light_breakdown(p):
    cap = (p["caption"] or "").strip()
    low = cap.lower()
    hook = ""
    if cap:
        hook = re.split(r"(?<=[.!?])\s|\n", cap, 1)[0].strip()[:140]
    cta = []
    for name, rx in CTA_RULES:
        if re.search(rx, cap if name == "comment keyword" else low) and name not in cta:
            cta.append(name)
    kw = re.search(KEYWORD_RX, cap)
    cta_txt = ", ".join(cta)
    if kw and "comment keyword" in cta:
        cta_txt = cta_txt.replace("comment keyword", 'comment keyword "%s"' % (kw.group(1) or kw.group(2)).strip())
    tags = [p["format"] or "post"] + [t for t, rx in RULES if re.search(rx, low)]
    for c in cta:
        tags.append("cta-" + c.replace(" ", "-"))
    return hook, cta_txt, ",".join(dict.fromkeys(tags))


def cmd_analyse(con, args):
    global RULES
    RULES = tag_rules()
    # 1. light breakdowns for posts that have none
    made = 0
    for p in con.execute("SELECT p.*, b.code AS has FROM posts p LEFT JOIN breakdowns b ON b.code=p.code WHERE b.code IS NULL OR b.level='auto'").fetchall():
        hook, cta, tags = light_breakdown(p)
        if p["has"]:
            con.execute("UPDATE breakdowns SET hook=?, cta=?, song=?, tags=? WHERE code=?", (hook, cta, p["music"], tags, p["code"]))
            continue
        con.execute("INSERT INTO breakdowns(code, hook, cta, song, tags, level, analysed_by, analysed_at) VALUES(?,?,?,?,?,?,?,?)",
                    (p["code"], hook, cta, p["music"], tags, "auto", "swipe.py (caption only)", today()))
        made += 1
    # fill gaps in doc/own-level breakdowns from the caption
    for b in con.execute("SELECT b.*, p.caption, p.format, p.music FROM breakdowns b JOIN posts p ON p.code=b.code WHERE b.level != 'auto'").fetchall():
        hook, cta, tags = light_breakdown(b)
        merged = ",".join(dict.fromkeys([t for t in ((b["tags"] or "") + "," + tags).split(",") if t]))
        con.execute("UPDATE breakdowns SET hook=COALESCE(NULLIF(hook,''), ?), cta=COALESCE(NULLIF(cta,''), ?), song=COALESCE(NULLIF(song,''), ?), tags=? WHERE code=?",
                    (hook, cta, b["music"], merged, b["code"]))
    # 2. per-account usual numbers + outliers
    cutoff = (dt.datetime.now() - dt.timedelta(days=MIN_AGE_DAYS)).strftime("%Y-%m-%d %H:%M")
    n_out = 0
    # An account that hides its like counts shows 3 likes on every post (Instagram's placeholder).
    # Those are unknown, not 3: counting them made the usual tiny and blew the × up (218× on a carousel with 654 likes).
    val = lambda r, k: None if k == "likes" and r["likes_hidden"] else r[k]
    for a in con.execute("SELECT username, grp FROM accounts").fetchall():
        u = a["username"]
        posts = con.execute("SELECT * FROM posts WHERE username=? ORDER BY posted_at DESC", (u,)).fetchall()
        base = [p for p in posts if not p["pinned"] and p["posted_at"]][:BASELINE_POSTS]
        own = a["grp"] == "own"

        def med(key, rows):
            v = [val(r, key) for r in rows if val(r, key) is not None]
            return statistics.median(v) if len(v) >= 3 else None

        ppw = None
        dated = [p["posted_at"] for p in base]
        if len(dated) >= 4:
            span = (dt.datetime.strptime(dated[0], "%Y-%m-%d %H:%M") - dt.datetime.strptime(dated[-1], "%Y-%m-%d %H:%M")).total_seconds() / 86400
            if span > 0:
                ppw = round((len(dated) - 1) / span * 7, 1)
        enough = len(base) >= MIN_BASELINE
        con.execute("UPDATE accounts SET posts_per_week=?, median_likes=?, median_comments=?, median_views=?, baseline_n=? WHERE username=?",
                    (ppw if enough else None, med("likes", base) if enough else None, med("comments", base) if enough else None,
                     med("reach" if own else "views", base) if enough else None, len(base), u))
        outs = []
        pool = [p for p in posts if not p["pinned"] and p["posted_at"]]
        when = lambda r: dt.datetime.strptime(r["posted_at"][:16], "%Y-%m-%d %H:%M")
        reelish = lambda r: (r["format"] or "").startswith(("reel", "video"))
        for p in posts:
            # A post is measured against the account's own posts from around the same time: the 30 nearest in date, pinned
            # ones and itself left out. Measuring an old hit against today's posts overstated it (a March reel read 318×
            # against the account's November posts, 143× against its March ones).
            if p["posted_at"]:
                t = when(p)
                others = sorted((b for b in pool if b["code"] != p["code"]), key=lambda b: abs((when(b) - t).total_seconds()))[:BASELINE_POSTS]
            else:
                others = [b for b in base if b["code"] != p["code"]]
            # Like with like: reels against reels, carousels and photos against each other, when 8 or more are there to compare.
            same = [b for b in others if reelish(b) == reelish(p)]
            score = metric = None
            for key in (["reach", "likes"] if own else ["views", "likes"]):
                vals = [val(b, key) for b in same if val(b, key) is not None]
                if len(vals) < MIN_BASELINE:
                    vals = [val(b, key) for b in others if val(b, key) is not None]
                if val(p, key) is not None and len(vals) >= MIN_BASELINE:
                    m = statistics.median(vals)
                    if m > 0:
                        score, metric = round(val(p, key) / m, 1), key
                        break
            cvals = [b["comments"] for b in others if b["comments"] is not None]
            cscore = None
            if p["comments"] is not None and len(cvals) >= MIN_BASELINE:
                cm = statistics.median(cvals)
                cscore = round(p["comments"] / max(cm, 1), 1)
            old_enough = not p["posted_at"] or p["posted_at"] <= cutoff
            flag = 1 if old_enough and ((score or 0) >= OUTLIER_X or ((cscore or 0) >= OUTLIER_X and (p["comments"] or 0) >= MIN_COMMENTS)) else 0
            con.execute("UPDATE posts SET metric=?, score=?, comment_score=?, is_outlier=?, outlier_since=? WHERE code=?",
                        (metric, score, cscore, flag, (p["outlier_since"] or today()) if flag else None, p["code"]))
            if flag:
                outs.append(p["code"])
                n_out += 1
        # 3. what this account's outliers share (plain counts; a hand-written note can sit beside it)
        if outs:
            q = "SELECT p.format, b.tags, b.cta FROM posts p LEFT JOIN breakdowns b ON b.code=p.code WHERE p.code IN (%s)" % ",".join("?" * len(outs))
            rows = con.execute(q, outs).fetchall()
            fm, tg, ct = {}, {}, {}
            for r in rows:
                fm[r["format"]] = fm.get(r["format"], 0) + 1
                for t in (r["tags"] or "").split(","):
                    if t and t not in ("reel", "carousel", "image", "post") and not t.startswith("cta-"):
                        tg[t] = tg.get(t, 0) + 1
                for c in (r["cta"] or "").split(", "):
                    c = re.sub(r' ".*"', "", c)
                    if c:
                        ct[c] = ct.get(c, 0) + 1
            top = lambda d, k=3: ", ".join("%s ×%d" % (x, n) for x, n in sorted(d.items(), key=lambda z: -z[1])[:k])
            txt = "%d outliers: %s" % (len(outs), top(fm))
            if tg:
                txt += " · topics: " + top(tg)
            if ct:
                txt += " · asks: " + top(ct, 2)
            con.execute("UPDATE accounts SET outliers_share_auto=? WHERE username=?", (txt, u))
        else:
            con.execute("UPDATE accounts SET outliers_share_auto=NULL WHERE username=?", (u,))
    con.execute("INSERT INTO runs VALUES(?,?,?)", (now(), "analyse", "%d light breakdowns, %d outliers" % (made, n_out)))
    con.commit()
    print("analyse: %d new light breakdowns, %d outliers flagged" % (made, n_out))


# ---- exports -----------------------------------------------------------------

def numbers(p):
    bits = []
    if p["views"] is not None:
        bits.append("▶ " + short(p["views"]))
    if p["reach"] is not None:
        bits.append("reach " + short(p["reach"]))
    bits.append("♥ " + ("hidden" if p["likes_hidden"] else short(p["likes"])))
    bits.append("💬 " + short(p["comments"]))
    if p["shares"] is not None:
        bits.append("↗ " + short(p["shares"]))
    if p["saves"] is not None:
        bits.append("🔖 " + short(p["saves"]))
    if p["keyword_people"] is not None:
        bits.append("keyword " + short(p["keyword_people"]))
    return " · ".join(bits)


def score_txt(p):
    """Only the numbers that make it an outlier; else the main one."""
    out = []
    if p["score"] and p["score"] >= OUTLIER_X:
        out.append("%g× usual %s" % (round(p["score"]) if p["score"] >= 10 else p["score"], p["metric"]))
    if p["comment_score"] and p["comment_score"] >= OUTLIER_X and (p["comments"] or 0) >= MIN_COMMENTS:
        out.append("%g× usual comments" % (round(p["comment_score"]) if p["comment_score"] >= 10 else p["comment_score"]))
    if not out and p["score"]:
        out.append("%g× usual %s" % (p["score"], p["metric"]))
    return ", ".join(out)


def one_line(b, n=110):
    """First sentence of 'why it works' (or the hook), cut on a word."""
    t = ((b["why"] if b else "") or (b["hook"] if b else "") or "").strip()
    parts = [x for x in re.split(r"(?<=[.!?])\s", t) if x]
    # skip a sentence that is only numbers ("30K likes, 10,413 comments."): the numbers are already shown
    while len(parts) > 1 and re.match(r"^[\d$]", parts[0]) and len(re.sub(r"[\d,.$K×x%:; ]|likes|comments|views|shares|on|a|and|usual|account|her|his|their", "", parts[0])) < 25:
        parts.pop(0)
    t = parts[0] if parts else ""
    if len(t) > n:
        t = t[:n].rsplit(" ", 1)[0] + "…"
    return t.replace("|", "/")


def jlist(s):
    if not s:
        return []
    try:
        v = json.loads(s)
        return v if isinstance(v, list) else [str(v)]
    except Exception:
        return [s]


def post_block(p, b, a=None):
    L = []
    who = "@" + (p["username"] or "?")
    size = " (%s followers)" % short(a["followers"]) if a is not None and a["followers"] else ""
    extra = "%d slides" % p["slides"] if p["slides"] else ("%ds" % round(p["duration"]) if p["duration"] else "")
    L.append("### %s%s · %s%s · %s" % (who, size, p["format"] or "post", " · " + extra if extra else "", (p["posted_at"] or "")[:10]))
    st = score_txt(p)
    L.append("%s%s  " % (numbers(p), "  **← %s**" % st if p["is_outlier"] and st else ""))
    L.append(p["url"] or "")
    if not b:
        return "\n".join(L) + "\n"
    rows = [("Hook", b["hook"]), ("Text on screen", b["text_pattern"]), ("Layout", b["layout"]), ("Fonts", b["fonts"]),
            ("Pacing", b["pacing"]), ("Song", b["song"]), ("Ask", b["cta"]), ("Why it works", b["why"]), ("Style", b["style"])]
    L.append("")
    for k, v in rows:
        if v:
            L.append("- **%s:** %s" % (k, v))
    st = jlist(b["structure"])
    if st:
        L.append("- **Structure:**")
        for i, s in enumerate(st, 1):
            L.append("  %d. %s" % (i, s))
    if b["tags"]:
        L.append("- **Tags:** " + " ".join("`%s`" % t for t in b["tags"].split(",") if t))
    if b["level"] != "full":
        L.append("- *Breakdown level: %s.*" % {"auto": "caption only, not looked at yet", "from-doc": "carried over from a seed file or our own data"}.get(b["level"], b["level"]))
    return "\n".join(L) + "\n"


def titled_groups(con):
    """[(group id, "For my clients · Competitors")] for every watchlist group, then your own accounts."""
    names = dict(FILES)
    return [(g, "%s · %s" % (names.get(f, f), l)) for g, l, f in group_list(con)] + [OWN]


def top_outliers(con, grp, limit=5, days=None, where=""):
    q = """SELECT p.*, a.followers AS a_followers FROM posts p JOIN accounts a ON a.username=p.username
           WHERE a.grp=? AND p.is_outlier=1 %s %s ORDER BY MAX(COALESCE(p.score,0), COALESCE(p.comment_score,0)) DESC LIMIT ?"""
    d = "AND p.posted_at >= '%s'" % (dt.date.today() - dt.timedelta(days=days)).isoformat() if days else ""
    return con.execute(q % (d, where), (grp, limit)).fetchall()


HEAD = "<!-- Written by scripts/swipe/swipe.py export. Do not edit by hand: change the library, then export. -->\n"


def cmd_export(con, args):
    os.makedirs(OUT, exist_ok=True)
    B = {b["code"]: b for b in con.execute("SELECT * FROM breakdowns")}
    A = {a["username"]: a for a in con.execute("SELECT * FROM accounts")}
    # library.csv: every post, one line
    with open(os.path.join(OUT, "library.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["code", "url", "account", "group", "format", "posted", "views", "likes", "comments", "shares", "reach",
                    "saves", "saved", "outlier", "x_usual", "x_usual_comments", "hook", "ask", "song", "tags", "sources"])
        for p in con.execute("SELECT * FROM posts ORDER BY posted_at DESC"):
            b = B.get(p["code"])
            a = A.get(p["username"])
            w.writerow([p["code"], p["url"], p["username"], a["grp"] if a else "", p["format"], (p["posted_at"] or "")[:10],
                        p["views"], p["likes"], p["comments"], p["shares"], p["reach"], p["saves"], p["saved"], p["is_outlier"],
                        p["score"], p["comment_score"], (b["hook"] if b else "") or "", (b["cta"] if b else "") or "",
                        (b["song"] if b else "") or "", (b["tags"] if b else "") or "", p["sources"]])
    # saves.md (only when something was saved: the saved-posts reader is optional)
    L = [HEAD, "# Saved posts\n", "Newest save first, by the account it was saved on. Thumbnails stay on the Mac (`app/hq/data/swipe/thumbs/`).\n"]
    accts = [r[0] for r in con.execute("SELECT DISTINCT saved_by FROM posts WHERE saved=1")]
    seen_acct = []
    for a in accts:
        for x in (a or "").split(","):
            if x and x not in seen_acct:
                seen_acct.append(x)
    for a in seen_acct:
        rows = con.execute("SELECT * FROM posts WHERE saved=1 AND (',' || saved_by || ',') LIKE ? ORDER BY saved_rank, posted_at DESC", ("%," + a + ",%",)).fetchall()
        L.append("## Saved on @%s (%d)\n" % (a, len(rows)))
        for p in rows:
            L.append(post_block(p, B.get(p["code"]), A.get(p["username"])))
    if seen_acct:
        open(os.path.join(OUT, "saves.md"), "w", encoding="utf-8").write("\n".join(L))
    # references.md (only when scripts/swipe/seed.json loaded some)
    L = [HEAD, "# References from the seed file\n", "Posts loaded from `scripts/swipe/seed.json`, by style.\n"]
    styles = {}
    for p in con.execute("SELECT * FROM posts WHERE sources LIKE '%seed%' ORDER BY username, posted_at DESC"):
        b = B.get(p["code"])
        styles.setdefault((b["style"] if b and b["style"] else "Other references"), []).append(p)
    for style in sorted(styles):
        L.append("## %s\n" % style)
        for p in styles[style]:
            L.append(post_block(p, B.get(p["code"]), A.get(p["username"])))
    if styles:
        open(os.path.join(OUT, "references.md"), "w", encoding="utf-8").write("\n".join(L))
    GROUPS = titled_groups(con)
    # accounts.md
    L = [HEAD, "# Accounts\n", "Usual = the median of the account's newest %d posts (pinned posts left out). ▶ = reel views.\n" % BASELINE_POSTS]
    for g, title in GROUPS:
        rows = con.execute("SELECT * FROM accounts WHERE grp=? ORDER BY followers IS NULL, followers DESC", (g,)).fetchall()
        if not rows:
            continue
        L.append("## %s\n" % title)
        L.append("| Account | Niche | Followers | Posts / week | Usual ▶ | Usual ♥ | Usual 💬 | Read | What the outliers share |")
        L.append("|---|---|---|---|---|---|---|---|---|")
        for a in rows:
            share = a["outliers_share"] or a["outliers_share_auto"] or ("no outliers in %d posts" % a["baseline_n"] if (a["baseline_n"] or 0) >= MIN_BASELINE else "not pulled yet")
            L.append("| [@%s](https://www.instagram.com/%s/) | %s | %s | %s | %s | %s | %s | %s | %s |" % (
                a["username"], a["username"], (a["niche"] or "").replace("|", "/"), short(a["followers"]),
                "%g" % a["posts_per_week"] if a["posts_per_week"] else "–", short(a["median_views"]), short(a["median_likes"]),
                short(a["median_comments"]), (a["profile_read_at"] or "–")[:10], share.replace("|", "/")))
        L.append("")
    other = con.execute("SELECT COUNT(*) FROM accounts WHERE grp IS NULL").fetchone()[0]
    if other:
        L.append("%d more accounts are in the library (from saves or a seed file) but not on the watchlist." % other)
    open(os.path.join(OUT, "accounts.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")
    # outliers.md
    L = [HEAD, "# Outliers\n", "A post at %g× or more of its own account's usual number (10× = big). Rule: `swipe/README.md`.\n" % OUTLIER_X]
    for g, title in GROUPS:
        rows = top_outliers(con, g, limit=15)
        if not rows:
            continue
        L.append("## %s\n" % title)
        L.append("| × usual | Account | Format | Posted | Numbers | Hook | Ask | Link |")
        L.append("|---|---|---|---|---|---|---|---|")
        for p in rows:
            b = B.get(p["code"])
            L.append("| **%s** | @%s | %s | %s | %s | %s | %s | [open](%s) |" % (
                score_txt(p).replace(" usual", ""), p["username"], p["format"], (p["posted_at"] or "")[:10], numbers(p),
                ((b["hook"] if b else "") or "").replace("|", "/")[:90], ((b["cta"] if b else "") or "").replace("|", "/"), p["url"]))
        L.append("")
    open(os.path.join(OUT, "outliers.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")
    # lessons.md
    L = [HEAD, "# Lessons so far\n", "Rules carried over from our own numbers and research. The source file wins if they ever differ.\n",
         "| Area | Rule | Evidence | Confidence | From |", "|---|---|---|---|---|"]
    for l in con.execute("SELECT * FROM lessons ORDER BY area, id"):
        L.append("| %s | %s | %s | %s | `%s` |" % (l["area"], l["rule"], l["evidence"] or "", l["confidence"] or "", l["source_doc"] or ""))
    wrote = ["library.csv", "accounts.md", "outliers.md"] + (["saves.md"] if seen_acct else []) + (["references.md"] if styles else [])
    if con.execute("SELECT COUNT(*) FROM lessons").fetchone()[0]:
        open(os.path.join(OUT, "lessons.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")
        wrote.append("lessons.md")
    print("export: swipe/" + ", ".join(wrote))


def cmd_daily(con, args):
    day = args.date or today()
    os.makedirs(os.path.join(OUT, "daily"), exist_ok=True)
    B = {b["code"]: b for b in con.execute("SELECT * FROM breakdowns")}
    c = lambda q, *a: con.execute(q, a).fetchone()[0]
    first_run = c("SELECT COUNT(*) FROM posts WHERE first_seen < ?", day) == 0
    L = ["# Swipe file · %s\n" % day]
    L.append("**%d** posts · **%d** accounts · **%d** saves · **%d** outliers\n" % (
        c("SELECT COUNT(*) FROM posts"), c("SELECT COUNT(*) FROM accounts"),
        c("SELECT COUNT(*) FROM posts WHERE saved=1"), c("SELECT COUNT(*) FROM posts WHERE is_outlier=1")))
    new = con.execute("SELECT * FROM posts WHERE saved=1 AND saved_seen=? ORDER BY saved_rank", (day,)).fetchall()
    any_saves = c("SELECT COUNT(*) FROM posts WHERE saved=1") > 0
    if any_saves:
        L.append("## New saves (%d)\n" % len(new))
    shown = new
    if len(new) > 12:
        shown = sorted(new, key=lambda p: -((p["comment_score"] or 0) + (p["score"] or 0) + (p["comments"] or 0) / 1000.0))[:12]
        L.append("The 12 furthest above their own account's usual. All %d: [saves](../saves.md).\n" % len(new))
    if shown:
        L.append("| Account | Format | Numbers | × usual | Why | |")
        L.append("|---|---|---|---|---|---|")
        for p in shown:
            st = score_txt(p).replace(" usual", "") if p["is_outlier"] else ""
            L.append("| @%s | %s | %s | %s | %s | [open](%s) |" % (p["username"], p["format"], numbers(p),
                     "**%s**" % st if st else "", one_line(B.get(p["code"])), p["url"]))
    elif any_saves:
        L.append("None today.")
    if any_saves:
        L.append("")

    def line(p):
        t = one_line(B.get(p["code"]), 90)
        return "- **%s** · @%s · %s · %s · [open](%s)%s" % (score_txt(p).replace(" usual", ""), p["username"], p["format"],
               numbers(p), p["url"], " · %s" % t if t else "")

    if not first_run:
        fresh = con.execute("""SELECT p.* FROM posts p JOIN accounts a ON a.username=p.username WHERE p.outlier_since=? AND a.grp IS NOT NULL
            ORDER BY MAX(COALESCE(p.score,0), COALESCE(p.comment_score,0)) DESC LIMIT 8""", (day,)).fetchall()
        L.append("## New outliers today (%d)\n" % len(fresh))
        L += [line(p) for p in fresh] or ["None today."]
        L.append("")
    L.append("## Top outliers, last %d days\n" % args.days)
    for g, title in titled_groups(con):
        rows = top_outliers(con, g, limit=3, days=args.days)
        L.append("**%s**\n" % title)
        L += [line(p) for p in rows] or ["- None yet."]
        L.append("")
    L.append("## Three things to try this week\n")
    tfile = os.path.join(DATA, "try-%s.md" % day)
    if os.path.exists(tfile):
        L.append(open(tfile, encoding="utf-8").read().strip())
    else:
        seen, n = set(), 0
        rows = con.execute("""SELECT p.*, a.grp FROM posts p JOIN accounts a ON a.username=p.username
            WHERE p.is_outlier=1 AND a.grp LIKE '%:%' AND p.posted_at >= ?
            ORDER BY (a.grp LIKE 'clients:%') DESC, MAX(COALESCE(p.score,0), COALESCE(p.comment_score,0)) DESC""",
            ((dt.date.today() - dt.timedelta(days=args.days)).isoformat(),)).fetchall()
        for p in rows:
            b = B.get(p["code"])
            if p["username"] in seen or not one_line(b):
                continue
            seen.add(p["username"])
            n += 1
            L.append("%d. %s like @%s: %s ([open](%s))" % (n, (p["format"] or "post").capitalize(), p["username"], one_line(b, 140), p["url"]))
            if n == 3:
                break
        if n == 0:
            L.append("Not enough outliers yet.")
        else:
            L.append("\n*Picked by the script from the top outliers. A Claude run that looks at the posts replaces these.*")
    L.append("")
    last = con.execute("SELECT at FROM runs WHERE command='ingest' ORDER BY rowid DESC LIMIT 1").fetchone()
    pulled = con.execute("SELECT at FROM runs WHERE command='treg_pull' ORDER BY rowid DESC LIMIT 1").fetchone() or last
    L.append("---\n%swatchlist %s · own accounts from HQ · %s[outliers](../outliers.md) · [accounts](../accounts.md)" % (
        ("Saves: %s · " % ("✅ %d new" % len(new) if new else "no new saves")) if any_saves else "",
        ("pulled " + pulled["at"]) if pulled else "not pulled yet", "[saves](../saves.md) · " if any_saves else ""))
    path = os.path.join(OUT, "daily", "%s.md" % day)
    open(path, "w", encoding="utf-8").write("\n".join(L) + "\n")
    cmd_page(con, args, day)
    con.execute("INSERT INTO runs VALUES(?,?,?)", (now(), "daily", day))
    con.commit()
    print("daily: swipe/daily/%s.md" % day)


def cmd_page(con, args, day=None):
    """The same day as a picture page with thumbnails. Stays on the Mac (git-ignored)."""
    import html
    day = day or getattr(args, "date", None) or today()
    B = {b["code"]: b for b in con.execute("SELECT * FROM breakdowns")}
    e = html.escape

    def card(p):
        st = score_txt(p).replace(" usual", "") if p["is_outlier"] else ""
        img = '<div class="noimg">%s</div>' % e(p["format"] or "")
        tp = os.path.join(THUMBS, p["thumb"]) if p["thumb"] else None
        if tp and os.path.exists(tp):   # inlined, so the page is one file that opens anywhere on the Mac
            img = '<img src="data:image/jpeg;base64,%s">' % base64.b64encode(open(tp, "rb").read()).decode()
        return ('<a class="card" href="%s" target="_blank">%s%s<div class="meta"><b>@%s</b><span>%s</span><p>%s</p></div></a>' % (
            e(p["url"] or "#"), img, '<i class="x">%s</i>' % e(st) if st else "", e(p["username"] or ""), e(numbers(p)), e(one_line(B.get(p["code"]), 90))))

    sec = []
    new = con.execute("SELECT * FROM posts WHERE saved=1 AND saved_seen=? ORDER BY saved_rank", (day,)).fetchall()
    show = sorted(new, key=lambda p: -((p["comment_score"] or 0) + (p["score"] or 0) + (p["comments"] or 0) / 1000.0))[:24] if len(new) > 24 else new
    if con.execute("SELECT COUNT(*) FROM posts WHERE saved=1").fetchone()[0]:
        sec.append("<h2>New saves <em>%d%s</em></h2><div class=grid>%s</div>" % (len(new), ", top 24 shown" if len(new) > 24 else "",
                   "".join(card(p) for p in show) or "<p>None today.</p>"))
    for g, title in titled_groups(con):
        rows = top_outliers(con, g, limit=6, days=args.days if hasattr(args, "days") else 90)
        if rows:
            sec.append("<h2>%s <em>top outliers</em></h2><div class=grid>%s</div>" % (e(title), "".join(card(p) for p in rows)))
    tfile = os.path.join(DATA, "try-%s.md" % day)
    if os.path.exists(tfile):
        items = [re.sub(r"\[open\]\((.*?)\)", r'<a href="\1" target="_blank">open</a>', re.sub(r"\*\*(.*?)\*\*", r"<b>\1</b>", e(l[3:], quote=False)))
                 for l in open(tfile, encoding="utf-8").read().strip().split("\n") if l.strip()]
        sec.append("<h2>Try this week</h2><ol>%s</ol>" % "".join("<li>%s</li>" % i for i in items))
    css = """body{font:15px/1.4 -apple-system,system-ui,sans-serif;margin:32px;background:#f6f4f0;color:#1c1c1e}h1{font-size:28px;margin:0 0 4px}
h2{font-size:18px;margin:36px 0 12px}h2 em{font-style:normal;color:#8a8a8e;font-weight:400;margin-left:6px}.sub{color:#6b6b70}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:14px}.card{position:relative;display:block;background:#fff;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.card img,.noimg{width:100%;aspect-ratio:4/5;object-fit:cover;display:block;background:#1c1c1e;color:#fff}.noimg{display:flex;align-items:center;justify-content:center;text-transform:uppercase;letter-spacing:.1em;font-size:12px}
.x{position:absolute;top:8px;left:8px;max-width:calc(100% - 32px);background:#0a7d3c;color:#fff;font-style:normal;font-weight:700;font-size:11px;line-height:1.25;padding:4px 8px;border-radius:8px}
.meta{padding:10px 12px 12px}.meta b{display:block;font-size:13px}.meta span{display:block;font-size:12px;color:#6b6b70;margin:2px 0 6px}.meta p{margin:0;font-size:12px;color:#3a3a3c}
ol{background:#fff;border-radius:12px;padding:16px 16px 16px 36px;max-width:900px}li{margin:8px 0}"""
    c = lambda q: con.execute(q).fetchone()[0]
    doc = "<!doctype html><meta charset=utf-8><title>Swipe %s</title><style>%s</style><h1>Swipe file · %s</h1><div class=sub>%d posts · %d accounts · %d saves · %d outliers</div>%s" % (
        day, css, day, c("SELECT COUNT(*) FROM posts"), c("SELECT COUNT(*) FROM accounts"), c("SELECT COUNT(*) FROM posts WHERE saved=1"),
        c("SELECT COUNT(*) FROM posts WHERE is_outlier=1"), "".join(sec))
    os.makedirs(os.path.join(DATA, "daily"), exist_ok=True)
    out = os.path.join(DATA, "daily", "%s.html" % day)
    open(out, "w", encoding="utf-8").write(doc)
    print("page: %s" % os.path.relpath(out, ROOT))


def cmd_known(con, args):
    print(" ".join(r[0] for r in con.execute("SELECT code FROM posts WHERE saved=1")))


def cmd_status(con, args):
    c = lambda q: con.execute(q).fetchone()[0]
    print("library: %s" % DB)
    print("posts %d · accounts %d · saves %d · outliers %d · looked-at breakdowns %d · lessons %d" % (
        c("SELECT COUNT(*) FROM posts"), c("SELECT COUNT(*) FROM accounts"), c("SELECT COUNT(*) FROM posts WHERE saved=1"),
        c("SELECT COUNT(*) FROM posts WHERE is_outlier=1"), c("SELECT COUNT(*) FROM breakdowns WHERE level='full'"),
        c("SELECT COUNT(*) FROM lessons")))
    labels = {g: "%s · %s" % (dict(FILES).get(f, f), l) for g, l, f in group_list(con)}
    labels["own"] = OWN[1]
    for r in con.execute("SELECT COALESCE(grp,'(not on watchlist)') g, COUNT(*) n FROM accounts GROUP BY 1"):
        print("  %-40s %d accounts" % (labels.get(r["g"], r["g"]), r["n"]))
    if not c("SELECT COUNT(*) FROM accounts WHERE on_watchlist=1"):
        print("  watchlist is empty: add accounts to swipe/watchlist.md, then run `swipe.py watchlist`")
    for r in con.execute("SELECT at, command, note FROM runs ORDER BY rowid DESC LIMIT 6"):
        print("  %s  %-8s %s" % (r["at"], r["command"], r["note"]))


def main():
    ap = argparse.ArgumentParser(description="Swipe file engine")
    sub = ap.add_subparsers(dest="cmd")
    for name in ("init", "watchlist", "seed", "ingest", "own", "analyse", "export", "known", "status"):
        sub.add_parser(name)
    sub.add_parser("thumbs").add_argument("file")
    sub.add_parser("breakdown").add_argument("file", nargs="?", help="default: every file in swipe/breakdowns/")
    sp = sub.add_parser("daily")
    sp.add_argument("--date")
    sp.add_argument("--days", type=int, default=90, help="top outliers come from posts of the last N days")
    args = ap.parse_args()
    if not args.cmd:
        ap.print_help()
        return
    con = db()
    if args.cmd == "init":
        print("library ready: %s" % DB)
        return
    globals()["cmd_" + args.cmd](con, args)


if __name__ == "__main__":
    main()
