# Swipe file

Top-performing Instagram posts in your field, collected every night and scored against each account's own usual
numbers, so a small account's hit ranks with a big account's. HQ → Swipe file shows them as posters with breakdowns,
formats and accounts, and turns any of them into a card for one client or all of them.

## Set it up (once)

1. **treg** (pays for reading public Instagram posts): sign up at https://treg.to, add a little credit, install the
   `treg` command and run `treg login`. Each watched account costs about half a cent a night.
2. **Watchlist:** fill in `swipe/watchlist.md` (the instructions are at the top of that file).
3. **Nightly refresh:** `bash scripts/swipe/install-nightly.sh` (runs `scripts/swipe/daily.sh` at 4:30 every
   morning; safe to run again; `--uninstall` turns it off). The log is `app/hq/data/swipe/daily.log`.
4. Optional: `yt-dlp` (`brew install yt-dlp`) lets reels play inside HQ; without it HQ uses Instagram's own player.

Press **Refresh now** in HQ → Swipe file to pull straight away.

## The two files

- **For my clients:** accounts listed under `# For my clients` in the watchlist.
- **For me:** accounts listed under `# For me`: what to post on your own account (`house` in `hq.config.json`).

Each `## Heading` in the watchlist is a group you can filter by.

## The outlier rule

A post is measured against the same account's 30 posts nearest in date (pinned posts and itself left out), reels
against reels when there are 8 or more. Views for reels, likes for photos and carousels.
- **5×** the usual = an outlier; **10×** = a big one. Comments count too when there are at least 25.
- Posts younger than 2 days are scored but not flagged yet.
- **Viral hits** = 20× or more and at least 3× the account's fifth-best post: a spike, kept in its own tab.

## Files

| File | What it is |
|---|---|
| `watchlist.md` | The accounts to watch (you edit this) |
| `formats.json` | Repeatable content ideas and the caption pattern that finds them (ships empty) |
| `looks.json` | Visual styles with their templates (ships empty) |
| `tags.json` | Optional: your own topic tags, `{"tags": [["name", "regex"]]}` |
| `fit.json` | Optional: which watched accounts fit which client, `{"<client slug>": ["handle"]}` |
| `breakdowns/*.json` | Optional: hand-made breakdowns (`swipe.py breakdown` loads them) |
| `accounts.md`, `outliers.md`, `library.csv`, `daily/` | Written by `swipe.py export` / `daily`; don't edit by hand |

The library itself is `app/hq/data/swipe.db` (never committed). Commands: `python3 scripts/swipe/swipe.py --help`.
