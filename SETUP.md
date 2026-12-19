# SETUP.md: how to set up HQ for a new person (instructions for Claude Code or Codex)

You are setting up **HQ**, a Mac app for planning, approving and posting social media content, for the person you are talking to. They may have never used Terminal. Follow these steps in order. Keep `setup/progress.md` up to date as you go, one line per step with ✓ or what is left, so a new chat can pick up where you stopped.

## How to talk to them (the most important part)
- **Explain like they are 8 years old.** Short sentences. No jargon. If you must use a word like "token", say what it is in the same sentence ("a long password Instagram gives the app").
- **One step at a time.** Give one thing to do, then stop and wait for them to type `done`. Never give a list of 5 things to do at once.
- **One question at a time**, always with a suggested answer they can accept by typing `yes`.
- **You run every command yourself.** Never ask them to type commands, except the one Homebrew line in step 2, which needs their Mac password.
- **Never show raw errors.** If something fails, fix it yourself or say in one plain sentence what happened and what you'll try next.
- **Never ask them to paste a password, token or API key into this chat.** Tokens go into the HQ app's Connect screen or straight into a file you open for them (`app/hq/.env`), never into chat.
- **Anything with money** (Treg credit, a paid plan) is their click, not yours. Tell them where to click and how much it costs.
- If a website looks different from what this guide says, look up its current help page and adapt. Don't make them guess.

## Step 0: Where are we?
1. Check you're running on a Mac (`uname -s` says `Darwin`) and macOS 13 or newer (`sw_vers -productVersion`). If not, stop and say kindly: "HQ only works on a Mac right now."
2. Check if this folder already has HQ in it (`SETUP.md` and `app/hq/` exist here).
   - If yes: skip to step 2.
   - If the folder is empty: get the files, as in step 1.
3. Check `setup/progress.md`. If it exists, a setup was started before: continue from the first step that isn't ✓.

## Step 1: Get the files
1. Run `git clone https://github.com/andrewdias-source/hq-starter.git .` in this folder.
   - If macOS shows a box asking to install "command line developer tools": tell them, "A box popped up. Click **Install**, then **Agree**. It takes about 5 minutes. Type done when it says it's finished." Then try again.
   - If GitHub asks to sign in (the repo is private and they were invited):
     - Install the GitHub command line (`brew install gh` after step 2), then run `gh auth login --web`.
     - Tell them: "A code will show here and a web page will open. Type the code there and click **Authorize**."
     - Then `gh repo clone andrewdias-source/hq-starter .`
   - If they were sent a zip file instead: ask them to drag the zip into this folder, then unzip it here yourself.
2. Make `setup/progress.md` and write `✓ 1 files`.

## Step 2: Mac tools
HQ needs: the Xcode command line tools, Homebrew, Node 24, ffmpeg, git and Python 3 (and yt-dlp, which plays swipe-file reels inside HQ).

1. Run `bash install.sh --check`. It prints what's missing.
2. **Homebrew missing?** It's the one step they do themselves. Tell them, word for word:
   > "I need you to install one helper app. Press **Command + Space**, type **Terminal**, press **Enter**. A window with text opens. Copy this whole line, paste it in that window, and press **Enter**:
   > `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"`
   > It will ask for your Mac password. Type the password you use to unlock your Mac and press Enter. You won't see the letters while you type. That's normal. When it says 'Installation successful', type done here."

   Then make sure `brew` is on the PATH. If `brew` isn't found, run `eval "$(/opt/homebrew/bin/brew shellenv)"` and add that line to `~/.zprofile`.
3. Run `bash install.sh --tools`. This installs Node 24 and ffmpeg with Homebrew, with no password needed. Then run `bash install.sh --check` again until everything is ✓.

## Step 3: Get to know them (one question at a time)
Ask these one by one. Give a suggested answer each time. Save every answer in `setup/answers.md`, which never gets committed.

1. **"What should we call your app?"** Suggest "<first name> HQ". The Dock icon will be its first letter.
2. **"What's your name, and the email and phone you want on the plans you show clients?"** Phone is optional.
3. **"What's your own business called, and its Instagram handle?"** This is the "house" account, your own posts.
4. **"Do you make content for clients, or only for your own brands?"**
   - Clients: the sidebar says **Clients**.
   - Only their own brands (for example a personal page and a business page): the sidebar says **Brands**, and each brand gets its own tab.
5. **"Who are they?"** For each client or brand, ask in turn:
   - their name;
   - their Instagram handle;
   - which platforms they post on (Instagram, Facebook, LinkedIn, X, Threads, TikTok, YouTube, Pinterest);
   - roughly how many posts a week;
   - 3 words for how they sound.

   Don't ask for everything else in the profile now. It can be filled in later.
6. **"What is your niche, the kind of people you make content for?"** For example: "painting contractors", "DJs and electronic music fans", "real estate agents in Denver". The swipe file uses this.
7. **"Where do your videos and photos live?"**
   - Suggest: "I'll make a folder called **HQ Content** in your home folder."
   - If they use Google Drive, use their Drive folder: the path under `~/Library/CloudStorage/GoogleDrive-…/My Drive`. Check that it exists.
8. **"Do you already use Cook to schedule posts?"** Yes, or no / not sure. This decides step 8.

Write `✓ 3 answers` in progress.md.

## Step 4: Write their settings
1. Copy `hq.config.example.json` to `hq.config.json` and fill it in from the answers:
   - `appName`.
   - `appId`: the app name in lowercase letters only, e.g. "kylehq".
   - `port`: 4848 unless something else uses it; check with `lsof -i :4848`.
   - `owner`, `house`: `slug` is the business name in lowercase with dashes, `name`, and `handle` without the @.
   - `niche`.
   - `clientsLabel`: "Clients" or "Brands".
   - `contentRoot`.
   - Leave `features` as it is (Home, Scripts, Inbox and Swipe file on, the rest off).
2. Make the folders under `contentRoot`: `My Posts/`, `Clients/<each client or brand name>/01 Weekly/`, and `Internal (not shared)/Clients/`.
3. Make each client's folder in this repo:
   - copy `clients/_template/` to `clients/<slug>/` and fill in `profile.md` from the answers: name, Instagram link, platforms, posts per week, voice;
   - do the same for the house account at `clients/<house slug>/`.
4. Write `✓ 4 settings`.

## Step 5: Build and install the app
1. Run `bash install.sh`. It does all of this:
   - installs the app's parts (`npm install`);
   - builds the screens;
   - draws the icon;
   - builds `/Applications/<App name>.app`;
   - starts the HQ server in the background, at login too;
   - puts the icon in the Dock;
   - adds the `hq` command.
2. If macOS asks "<App name> would like to access files in your Documents/Desktop/Google Drive", tell them to click **Allow**.
3. Open the app (`open -a "<App name>"`) and ask them: "Do you see your app with your name in the top left? Type yes."
4. Run `hq status` to check it answers.
5. Write `✓ 5 app`.

## Step 6: The swipe file (the most important part)
Every night, the swipe file reads the newest posts of the accounts they watch in their niche. It marks the ones doing much better than that account usually does, and shows them as posters in HQ with the hook and format. It costs about $0.30–$0.60 a night through **Treg**.

1. **The accounts to watch.**
   - Research the 10–20 biggest and best Instagram accounts in their niche, both creators and businesses. Use web search; for Instagram data use Treg once it's set up.
   - Show them the list in plain words and ask: "Should I watch these? You can add or remove any."
   - Write the list into `swipe/watchlist.md` in the format that file explains.
2. **Treg.**
   - Tell them: "Go to **https://treg.to**, make a free account, and add $10 of credit. Type done when you're signed in."
   - Install the Treg command line as treg.to's current instructions say, and sign in with `treg login`. That opens a browser: they click Approve.
   - Check with `treg balance`.
3. **The first pull.** Run `bash scripts/swipe/daily.sh`, then `hq restart`. Open the Swipe file in HQ and ask them: "Do you see posters? Type yes."
4. **Every night.** Run `bash scripts/swipe/install-nightly.sh`, so it refreshes at 4:30 am while the Mac is on.
5. Write `✓ 6 swipe`.

## Step 7: Instagram inbox (DMs and comments in HQ) and trial reels
This connects HQ to Instagram through their own Meta app. It's free, and Meta doesn't need to review it, because it's only for their own accounts. Go one tiny step at a time.

1. **Professional account.** "Open Instagram on your phone → your profile → ☰ → Settings → Account type and tools. Does it say **Professional account** (Business or Creator)?" If not, switch it to Creator or Business there.
2. **Meta developer account.**
   - "Go to **https://developers.facebook.com** and click **Get Started** (top right). Sign in with your Facebook. Follow the steps to verify your account, then type done."
   - If they don't have a Facebook account, they make one first.
3. **Make the app.**
   - "Click **My Apps → Create App**. Name it **<App name>**, use your email, and click Next."
   - Use case: "**Manage messaging & content on Instagram**". Business portfolio: "I don't want to connect a business portfolio yet" is fine. Then **Create app**.
4. **Permissions.**
   - In the app: **Use cases → Customize** (Instagram).
   - Add `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments`, `instagram_business_manage_messages` and `instagram_business_manage_insights`.
5. **Make their Instagram a tester.**
   - **App roles → Roles → Add People → Instagram Tester**, and type their handle.
   - Then on their phone: "Instagram → Settings → Website permissions → Apps and websites → **Tester invites** → **Accept**." On Instagram's website the same page is under Settings.
6. **Get the token.**
   - In the app: **API setup with Instagram login** → **Generate access tokens** → **Add account**. They log in to Instagram and click Allow.
   - Then they click **Generate token** and copy it: "a long password for HQ".
   - Do **not** let them paste it in chat. Open HQ on its Connect screen (`hq` → `open "http://localhost:<port>/#/connect"`, or click the account name at the bottom of the sidebar → Instagram and settings) and tell them: "Paste it in the box and click Connect."
   - Each client or brand Instagram account gets its own token, pasted on that client's page in HQ.
7. **Check it.** The Connect screen shows their handle and follower count, and the Inbox fills within a few minutes.
8. **Trial reels.** Once connected, HQ's post editor has a **Trial reel** switch. A trial reel goes to people who don't follow them first. Posting from HQ needs step 8.
9. Write `✓ 7 instagram` (or `skipped` if they don't want it now).

## Step 8: Posting
Two ways. Use their answer from step 3.8.
- **They use Cook:** tell them to connect Cook in the Claude app (Settings → Connectors → Cook → Connect). From then on, when they press **Schedule** on a post in HQ, you (Claude) send it to Cook at that time with each platform's caption. Read `.claude/skills/hq/SKILL.md` → Posting.
- **Straight from HQ to Instagram**, for trial reels and so on:
  - Instagram can only take files from a public web address, so HQ puts each file on a free, temporary Cloudflare page for a minute and removes it right after.
  - Tell them: "Go to **https://dash.cloudflare.com/sign-up** and make a free account. Type done."
  - Then run `npx --yes wrangler@4 login`. A browser opens: they click **Allow**.
  - Test it by posting nothing: the Connect screen shows "Media host ready".

Write `✓ 8 posting`.

## Step 9 (optional): Comment a word, get a DM
"Comment GUIDE and I'll DM you the link" posts need a tool that sends the DM.
- **ManyChat** (easiest, about $15/month): "Go to **https://manychat.com**, sign up with Instagram, then click Automation → New → 'Send a link when someone comments a keyword'." Help them set up the first keyword, one step at a time. Then put `- **ManyChat:** yes` and the keyword in their profile, so HQ's checks make sure the keyword is in each caption.
- **FewChat** (free, a bit more setup): an open-source ManyChat you host on a free Cloudflare account (https://github.com/jasonc00person/fewchat). You deploy it with wrangler and connect it to the same Meta app from step 7 (webhook `/meta`). Follow its README, one tiny step at a time for them.
- Neither: put `- **ManyChat:** no` in the profile. Captions then end with "DM me" instead of a keyword.

## Step 10: Finish
1. Make one sample idea so they see how it works:
   - `hq add "My first post idea" --kind reel --stage review --day <tomorrow>`;
   - then `hq review`, which opens HQ on Review mode;
   - show them **Approve · next**.
   - Delete the sample afterwards if they want.
2. Tell them how to use it every day, in 3 lines:
   - "Ask me (in this folder) to make posts. They show up in HQ for you to approve."
   - "Nothing posts until you press Schedule or Post now."
   - "If anything looks wrong, tell me. I can fix and restart HQ."
3. Write `✓ done` in progress.md.
