---
name: captions
description: Write a post's captions for every platform a client posts on (Instagram, Facebook, LinkedIn, X, Threads, TikTok, YouTube, Pinterest), in that client's voice, from their profile. Use for "write the captions", "caption this", or HQ's Write with Claude button.
---

# Captions for every platform

What differs per client (voice, words to avoid, sign-off, call to action, keyword, required lines) lives in `clients/<slug>/profile.md`. The profile wins over this file.

## Step 0: Read
- `clients/<slug>/profile.md`: Voice, Captions, Posting rules.
- `clients/<slug>/examples.md` if it exists: captions they liked.
- The last 2 weeks in `clients/<slug>/weeks/`, so you don't repeat an opener, angle or call to action.

## Step 1: Facts
Use only what the post, the profile or a page you fetched says. Never invent numbers, results or claims. If you can't check something, leave it out.

## Step 2: One angle
One idea per post, the same on every platform. Lead with the most interesting thing the video or slides show, in about 8–12 words.

## Step 3: Each platform
- **Instagram:**
  - the hook line;
  - 2–4 short lines or a short list;
  - the call to action (if the profile uses a comment keyword: "Comment WORD and I'll DM you …" in the first lines);
  - 3–5 hashtags at most.
- **Facebook:** like Instagram, but a link can go in the text, and no comment keyword unless they use one there.
- **LinkedIn:** the Facebook caption, a little more professional, no hashtag pile.
- **X:** its own short version, 280 characters at most. Count them.
- **Threads:** like Instagram, without the keyword unless the profile says so.
- **TikTok:** one or two short lines and 3–5 hashtags.
- **YouTube:** a title of at most 100 characters plus 1–2 lines.
- **Pinterest:** a plain description with the main keyword words.

## Step 4: Check
- Read it out loud. It should sound like the client's 3 voice words.
- No words from their "Words to never use".
- Every line their profile says must appear (a business name, a phone).
- Then `hq check <id>`.
