# Watchlist

The Instagram accounts your swipe file watches. Every night (and whenever you press **Refresh now** in HQ → Swipe file)
HQ pulls each account's newest posts through treg, compares every post with that account's own usual numbers, and shows
the ones that did far better than usual.

## How to fill it in

1. Under **For my clients**, list accounts like your clients, posting for the people your clients want to reach.
   These feed the "For my clients" swipe file.
2. Under **For me**, list accounts that win the kind of clients you want: people selling what you sell.
   These feed the "For me" swipe file (your own posts).
3. Make a `## Heading` for each group you want to filter by (for example "Competitors" or "Big accounts in my
   field"). Groups are just names; make as many as you like.
4. One account per row: `| @handle | what they post | why you watch them |`. The table header lines are optional.
5. Add `(weekly)` to a heading to pull those accounts on Mondays only (cheaper for long lists).
6. Save the file, then press **Refresh now** in HQ, or run `python3 scripts/swipe/swipe.py watchlist`.

Deleting a row stops the pulls; the posts already collected stay. Anything between `<!--` and `-->` is ignored, so the
examples below don't count until you copy them out of the comment. About half a cent of treg credit per account per night.

# For my clients

## Accounts like my clients

| Account | What they post | Why we watch |
|---|---|---|
<!-- Examples (copy a line above this comment, without the comment marks, and put a real handle in):
| @example.account | Before-and-after reels of their work | Their reels get 10x their usual views |
| @another.example | Tips carousels for their customers | Lots of saves and comments |
-->

## Big accounts in their field (weekly)

| Account | What they post | Why we watch |
|---|---|---|
<!--
| @big.example | Daily short videos | A large account in the same field, for hooks that travel
-->

# For me

## People who sell what I sell

| Account | What they post | Why we watch |
|---|---|---|
<!--
| @coach.example | Case studies of the clients they helped | The kind of post that wins clients like mine
-->

## Creators I learn from (weekly)

| Account | What they post | Why we watch |
|---|---|---|
<!--
| @creator.example | Business and content tips | Strong hooks to borrow (never copy the words)
-->
