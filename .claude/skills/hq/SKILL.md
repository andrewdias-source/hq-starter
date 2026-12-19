---
name: hq
description: Report work into HQ (the Dock app) so the owner sees it in Review and on the client calendars, check it, and hand it over. Use after making any reel, carousel, caption set or script for the owner or a client, or when they say "put it in HQ", "log that", "show me".
---

# Report into HQ

HQ (`app/hq`) is the owner's command center. Anything you make that they haven't seen yet goes in **Review**.

## The hq command
```bash
hq status                                   # quick health line
hq list --stage review                      # what's waiting on the owner
hq add "3 tips carousel" --kind carousel --stage review --day 2026-01-14 --files 1.jpg 2.jpg 3.jpg --caption-file caption.txt
hq attach <id> 4.jpg 5.jpg                  # add files to a post
hq update <id> --stage review --caption-file caption.txt
hq log "Cut the intro reel to the beat" --item <id>
hq check <id>                               # pre-flight checks: ✗ blocks Schedule, ! is a warning
hq review                                   # bring HQ forward on Review mode, one post after another
hq restart                                  # after any change to HQ's code
```

- **Every post needs a day** (`--day YYYY-MM-DD`, optional `--time HH:MM`). A day is a plan, not scheduling.
- **Stages you may set:** idea, script, produce, review. Never approved, scheduled or published: only the owner, in the app.
- **Captions:** one per platform the client posts on (their profile's Platforms line). Write them with the `captions` skill.
- **Client posts:** finished files in `<contentRoot>/Clients/<Client name>/01 Weekly/` and captions in `clients/<slug>/weeks/YYYY-Www.md` are picked up by HQ within 10 minutes.
- **Own posts:** one folder per post in `<contentRoot>/My Posts/`, with `caption.txt` inside, is enough.

## Talking-video scripts: the Scripts tab
A script is an item with `kind reel`, `stage script`, no calendar day, `meta.talking = true` and `meta.scriptDay = YYYY-MM-DD`. The text goes in `script`, one line per beat:
- `SAY: …` is spoken, shown big;
- `TEXT: …` is on-screen words;
- anything else is a small note.

The owner taps **Filmed it** when it's done.

## Posting
In the post viewer, the owner has **Schedule** (date and time) and **Post now**.
- **Through Cook** (Cook connected in Claude): a scheduled post shows as waiting for Cook.
  1. `hq queue` lists them.
  2. Check Cook's scheduled posts first, so nothing goes out twice.
  3. Send each one with `social_schedule` (or `social_publish` for Post now), using each platform's caption from the card and the cover from `hq cover <id>`.
  4. Then `hq sent <id> <cook-post-id> --platforms instagram,facebook,…`, and after it's live `hq posted <id> instagram=<url> …`.
  Never send a post they haven't scheduled.
- **Straight to Instagram** (their Meta app connected, plus the Cloudflare media host): HQ posts it itself at the time, including trial reels.

## Rules
- A caption changed on a post the owner already approved needs their yes again: move it back to `review` and tell them what changed.
- Log one line per meaningful step, in plain words. It shows in HQ's Activity under Claude.
