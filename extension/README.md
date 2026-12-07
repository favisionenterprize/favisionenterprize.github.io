# FA Vision Autopilot (browser add-on)

Works with the admin's **Social autopilot** (Facebook and Instagram) and **Price sync** screens. Facebook and Instagram have no free API for Marketplace renewals, group posts or posting from a personal setup like this, so this add-on does the clicking in your own logged-in Chrome.

## Install (one time, in Microsoft Edge)

1. Download this `extension` folder (GitHub → Code → Download ZIP, then unzip) and keep it somewhere it won't be deleted.
2. Open `edge://extensions` and turn on **Developer mode** (left side of the page). Remove any older FA Vision add-on first.
3. Click **Load unpacked** and choose the folder.
4. Keep Developer mode on. If **Details** under FA Vision Autopilot shows **Allow user scripts**, turn it on. This lets the add-on update itself.
5. Show it in the toolbar (Extensions button → eye icon). Stay logged in to Facebook (personal profile) and to Instagram (@favisionent) in this Edge.

It also works the same way in Chrome (`chrome://extensions`).

## Updates happen by themselves (version 5+)

The scripts that do the work on Facebook and Instagram (`autopilot.js`, `facebook.js`, `instagram.js`, listed in `live.json`) are downloaded from the live website every hour and before every run, and run as browser "user scripts". Push a change to the website and every installed add-on picks it up, with no download or reload. The admin's Today tab shows whether self-updating is on.

If user scripts aren't allowed, or the site can't be reached, the add-on falls back to the copies in this folder.

Only changes to `background.js`, `admin.js` or `manifest.json` (the add-on's frame, which rarely changes) need the folder replaced and ↻ reload clicked in `edge://extensions`.

The admin's **Refresh extension scripts + model list** button forces a check for website-hosted automation scripts and refreshes the configured AI provider choices. It does not update the extension package itself or download/update a local AI model. Package updates still require the one-time folder replacement and Edge reload described above; this desktop extension workflow does not install or update mobile software.

## Runs when minimised or the screen is locked (version 5.2+)

- While a run is going, the add-on asks Windows to keep the screen and PC awake, so the PC doesn't fall asleep or lock itself by timeout mid-run. When the run ends this is released.
- You can minimise Edge or lock the screen yourself (Windows key + L): the run keeps going. The scripts wait through the add-on's background, because Edge slows timers in hidden tabs to once a minute.
- Run tabs are marked so Edge doesn't put them to sleep.
- It can't run while the PC is asleep, hibernating or shut down. On a laptop, keep it plugged in and set **Settings → System → Power → When plugged in, put my device to sleep after: Never** (and the lid action to **Do nothing** if you close the lid).
- In Edge, also add `facebook.com`, `instagram.com`, `x.com`, `tiktok.com`, `youtube.com` and `favisionenterprize.github.io` to **Settings → System and performance → Never put these sites to sleep**.

Updating from 5.1: replace the folder with the new `extension` folder and click **↻ Reload** in `edge://extensions` once (5.2 adds the "keep awake" permission).

## FA Vision Agent and scripts (version 5.3+)

Click the add-on's icon: a side panel opens and stays open while you browse.

- **🤖 Agent.** Type a task ("open my Marketplace selling page and list my sofa prices", "find furniture groups in Accra with 50K+ members", "summarise the comments on this post"). It reads the open tab, decides one step, does it (search the web, open a page, click, type, choose, scroll, go back) and repeats until done, showing its thinking. It uses the same AI as Muse through your backend, so open the admin and sign in once. It asks you before anything that posts, sends, pays, submits or deletes, never types passwords or card numbers, and stops after 30 steps or when you press Stop. The first time, press **Allow on all sites** so it can work on any website.
- **📚 Scripts.** Search a library of ready scripts (`scripts.json`, downloaded from the website so new ones appear by themselves): page scripts you run on the open tab with **▶ Run on this page**, and Python, Selenium, Playwright and Puppeteer scripts to download and run on your PC. **✨ Write a new script** has the AI write one for you; **Save to my scripts** keeps it in the search.
- The old "click the icon to open the autopilot" is now the **Autopilot ↗** button at the top of the panel.

Updating from 5.2: replace the folder with the new `extension` folder and click **↻ Reload** in `edge://extensions` once (5.3 adds the side panel).

## What it does

- **Badge and reminder.** Once an hour it reads your live site's `data/facebook-autopilot.json` and `data/products.json`. The red number on its icon shows Marketplace listings due for renewal, plus 1 if today's group posts haven't run. It sends one reminder a day. Click the icon to open the autopilot screen.
- **Renew.** Opens **Your listings** (marketplace/you/selling), reads every listing and its date, and for each one 7+ days old opens **More options → Renew listing**. Works in batches (20 by default) with a 2-minute pause. Facebook must be on your personal profile; Pages can't use Marketplace.
- **Test without posting.** Runs every step in one group (caption, photo, Post button ready) but never taps Post.
- **Group posts.** Posts today's listing into its next groups: types the caption, attaches the first photo, taps **Post**, then waits 1–3 minutes before the next group.
- **Import groups.** Reads your joined groups from facebook.com/groups/joins.
- **Instagram.** Checks Instagram is logged in as @favisionent and reads its follower, following and post counts. Then it posts each queued photo: Create → Post → photo → keeps the full 4:5 picture → caption → switches **Share to Facebook** off → Share, waiting 2–5 minutes between posts. Test mode does everything except Share.
- **One-button run.** The admin's **Run everything for today** hands the add-on a chain: renew → group posts → Instagram. Each step passes the rest back to the admin, which starts the next one and finally emails the day's report.
- **Daily run.** If switched on in the admin's Today tab, opens the admin at your chosen time and runs everything, report included.
- **Safety.** It stops straight away and reports back if Facebook or Instagram shows any warning ("temporarily blocked", "try again later", "action blocked" and so on). A warning on one site doesn't stop the next site in the one-button run. Every page it works on shows a **Stop** button.

It only acts in a tab the admin opened with a job (the admin hands the job to this add-on, which keeps it per tab, so Facebook's www → web.facebook.com redirect can't lose it). Normal Facebook browsing is untouched.

