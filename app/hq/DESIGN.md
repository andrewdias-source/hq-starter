# HQ: design

The owner spends whole days in here, and so will editors. It should feel like Netflix: you browse with your eyes, the work is the artwork, and the next thing is always one move away. Redesigned 2026-11-20 with the unslop method (Damir Sokolovsky, @heydamir, CC BY 4.0).

## Direction
- **Product:** where the owner and their editors turn ideas into posts for their own account and each client, approve them and post them
- **Character:** cinematic, unhurried, decisive
- **World:** a screening room at night. Graphite room, the real estate photos and reels are the only thing lit
- **Moments:** the billboard (the post that needs you most, crisp on the right, its own light filling the room) and the poster rows with the hover preview
- **Signature:** the progress line under every post, Idea → Live. Blue while in progress, green when live, red when failed. It appears on posters, calendar days, board cards and the editor's stage bar, nowhere else

## What we took from Netflix, and why
| Netflix | In the HQ | Why it works |
|---|---|---|
| Artwork is the interface | Posts are big 4:5 posters, the chrome is grey | You decide by looking, not reading |
| Billboard with Play / More info | One post with Review / Approve | Two choices, never a menu |
| Rows, not menus | Needs you · Pick up where you left off · Up next · one row per client · Ideas · Live | Everything is one scroll away; the half card at the edge invites the next scroll |
| Hover to preview | Poster grows, flips through its slides, Open / Approve / client month | Exploring costs nothing |
| Watch progress + Continue Watching | Progress line + "Pick up where you left off" (posts you opened, on this Mac) | Unfinished things pull you back |
| Autoplay next episode | Approve and next: the next post that needs you slides in | No decision point between reviews |
| Trailer plays in the billboard | A reel plays muted in the billboard frame after 1.6s | Motion where the content is |
| Top 10 row | Insights: Top 10 this month with big outlined numerals | Real ranking from Instagram data |

The one place we keep friction on purpose: **posting**. Nothing ever posts by itself (CLAUDE.md rule 2), and Post now asks for a second tap.

## Tokens
- **Ramp (graphite):** page `#141415`, deepest `#0f0f10`, card `#19191b`, raised `#232325`, hover `#2a2a2d`, hairline text at 8% / 14%. Text `#ededed` / `#a1a1a6` / `#85858b`. Light theme mirrors it
- **Accent:** Blue `#2563eb` (ink `#5b8ff7` on dark). Primary action, selection, "needs you", the progress line. Nothing else is blue
- **Primary button:** off-white `#ededed` with dark text, like Netflix's Play. Secondary: raised grey
- **Semantic:** live `#4cc38a`, failed `#e5484d`, warning `#d9a23a`. Only for those meanings
- **No colour per post type, stage, client, platform or person.** Icons and words tell them apart. Platform brand colours live only inside the platform previews
- **Type:** General Sans 400 / 500; Geist Mono for counts, dates and meta. Sizes 12 · 13 · 14 · 16 · 20 · 28 · 32 · 52. Sentence case, no uppercase labels, tabular numbers
- **Spacing:** 4px grid. Page edge 48 (32 under 1280, 16 on phones). Rows 40 apart, posters 8 apart
- **Radius:** 4 tags · 6 chips · 8 buttons, inputs, posters · 12 frames and menus · 16 cards and panels
- **Motion:** one curve `cubic-bezier(0.22, 1, 0.36, 1)`; 160ms hover, 200ms menus, 360ms entrances. Hover is a surface or colour change, never a lift. No pulsing, no shimmer. Allowed moments: the hover preview (220ms), the "+1 day" tag on client calendars, confetti only when a client's month is fully booked

## Rules for new screens
1. The post's image first; a number second; a sentence only if nothing else works
2. Grey chrome. If you reach for a colour, it must mean needs you, live or failed
3. One primary action per view
4. Every post shows the progress line
5. Works at 375px (bottom tab bar) and in the Dock app (min 980px)

## Later
- "Who's working?" profile picker (Netflix profiles) when editors join
- The Dock icon still has glowing rings; redraw it flat to match
