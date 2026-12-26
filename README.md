# Prahlad Singh — Portfolio Website

A single-page, dark-sidebar developer portfolio built as one self-contained HTML file. Features a Three.js particle-network background, an animated terminal "cat about.md" intro, live GitHub repo data pulled from the GitHub REST API, scroll/hover micro-interactions, and a fully responsive mobile nav.

## ✨ Features

- **Single-file build** — all HTML, CSS, and JS live in one `index.html`, no build step required.
- **Sections**: About, Skills, Experience, Projects, Web Store, GitHub, Education, Contact — client-side tab routing (no page reloads).
- **Web Store** — Microsoft-Store-style download hub for APK/EXE builds (Gathalok, Foldd). Edit the `STORE_APPS` array in `index.html`; set `url` to enable a download, `null` shows "Coming soon". Icons live in `store/`.
- **Live GitHub integration** — fetches profile + all public repos from `api.github.com` at runtime (stats, languages, stars, forks, links).
- **Three.js visuals** — animated particle-network canvas behind the whole page, plus a rotating wireframe icosahedron/octahedron in the sidebar.
- **Terminal typewriter intro** on the About section.
- **Animated skill bars, counters, and scroll-reveal** effects (`IntersectionObserver`).
- **3D tilt-on-hover** for cards (projects, skills, experience, repos, etc.).
- **Fully responsive** — collapses to a horizontal mobile nav bar under 900px, sidebar/Three.js sidebar scene hidden on mobile.
- **Custom cursor glow** effect (desktop only).

## 🗂 File Structure

```
index.html      → everything (markup, styles, scripts) in a single file
Prahlad.jpg     → profile avatar (falls back to "PS" initials if missing)
store/          → Web Store app icons (webp)
prahlad_resume.pdf → resume, linked from sidebar + contact section
```

## 🚀 Running Locally

No build tools needed — it's static HTML.

```bash
# Option 1: just open it
open index.html

# Option 2: serve it (recommended, avoids some browser file:// restrictions)
python3 -m http.server 8000
# then visit http://localhost:8000
```

> Serving over `http://` (rather than `file://`) is recommended since the page makes live `fetch()` calls to the GitHub API.

## ⚙️ Configuration / Personalizing

To reuse this template for someone else, update:

| What | Where |
|---|---|
| Name, role, location | `.s-name`, `.s-role`, `.s-location` in the sidebar, and the `<title>` tag |
| Avatar image | Replace `Prahlad.jpg`, or edit the `<img src="...">` in `.avatar` |
| GitHub username | Change `PrahladWebDev` in the two `fetch()` calls inside `fetchFullGitHub()` |
| Social links | `mailto:`, LinkedIn, WhatsApp, Portfolio, GitHub `href`s in `.socials` and the Contact section |
| Resume file | Replace `prahlad_resume.pdf` and keep filenames matching the `href="...“ download` links |
| About / What I Do text | `.info-block .ib-text` in the About section |
| Skills & proficiency bars | `.skill-block` blocks — tags in `.skill-tags`, bar percentages via `data-w` attributes |
| Experience timeline | `.exp-item` blocks under `#section-experience` |
| Projects | `.proj-card` blocks under `#section-projects` (name, description, feature list, stack tags, links) |
| Education | `.edu-card` blocks under `#section-education` |
| Color theme | Default **Cloud** (cartoon, soothing) palette lives in `html:not([data-theme])`; other themes (Midnight, Light, Dracula, Forest, Nord, Synthwave) are `html[data-theme="…"]` blocks. Change `--accent`, `--butter`, `--mint`, etc. to re-tint. |

## 🧰 Tech Used

- Vanilla HTML/CSS/JS (no framework, no bundler)
- [Three.js r128](https://threejs.org/) (loaded via CDN) for the background/sidebar 3D scenes
- [GitHub REST API](https://docs.github.com/en/rest) for live repo/profile data
- Google Fonts: Syne, Space Grotesk, Space Mono

## 📱 Browser Support

Modern evergreen browsers (Chrome, Firefox, Safari, Edge). Relies on `IntersectionObserver`, CSS custom properties, `fetch`, and WebGL (for the Three.js scenes) — these are all standard in current browsers but the 3D backgrounds will silently no-op if WebGL isn't available.

## 📄 License

Personal portfolio — feel free to fork the structure/animations for your own site, but please swap out the content (name, projects, resume, links) before publishing.

---

## Cartoon edition — extras

| Feature | Where |
|---|---|
| Waving cartoon mascot (blinks, eyes follow cursor, talks on click) | `#heroMascot` in the About section · JS `initHeroMascot` |
| Cursor sparkle trail (desktop only) | JS `initTrail` |
| Auto day/night theme by local time (click = toggle, double-click = back to Auto) | `#modeBtn` · JS `initThemeSwitcher` · key `prahlad-portfolio-theme-v3` |
| Comic-panel page transitions | `#panel-wipe` · JS `panelWipe()` |
| Drifting clouds + rain/snow toggle | `.drift` clouds · `#weatherBtn` · JS `initWeather` |
| Chunky cartoon icons | `svg.toon` (nav, stats, skills, education, contact) |
| Fun 404 page | `404.html` — add `error_page 404 /404.html;` to the nginx server block, then `sudo nginx -t && sudo systemctl reload nginx` |

---

## Live visitors, wave counter, guestbook & Gmail contact form

These need a tiny backend, so they live in `server/` (Node + Express, no database — data is a JSON file in `server/data/`).

| Feature | Where |
|---|---|
| "N visitors online" pill (Server-Sent Events, tabs of one browser count once) | About → NOW card · JS `initLive` |
| 👋 Wave button + global counter (others see a floating 👋 live) | About hero buttons |
| Guestbook (name + 280-char note, no links, honeypot, rate-limited, emailed to you) | Contact section |
| Contact form sends real email through your Gmail (falls back to `mailto:` if the API is down) | Contact section · `POST /api/contact` |

### One-time setup on the VPS

```bash
cd /var/www/prahladsingh.in/server
cp .env.example .env && nano .env        # set GMAIL_APP_PASSWORD + ADMIN_TOKEN
npm install --omit=dev
npm i -g pm2 && pm2 startOrReload ecosystem.config.js && pm2 save && pm2 startup
```

1. **Gmail app password**: Google Account → Security → turn on 2-Step Verification → *App passwords* → create one → paste the 16 characters into `GMAIL_APP_PASSWORD`. Your normal Gmail password will not work, and it must never go into `index.html` or git.
2. Paste `nginx-api.conf.example` into the site's nginx `server { }` block, then `sudo nginx -t && sudo systemctl reload nginx`.
3. After that, every push to `main` redeploys the API too (see `.github/workflows/deploy.yml`).

Delete a guestbook entry: `curl -X DELETE -H "Authorization: Bearer $ADMIN_TOKEN" https://prahladsingh.in/api/guestbook/<id>` (the id is in the notification email).
Local testing: `cd server && npm i && node server.js`, then serve the site with a proxy for `/api`, or set `window.PORTFOLIO_API = 'http://127.0.0.1:4000/api'` before the main script and `ALLOWED_ORIGIN=http://localhost:8000` in `.env`.


## ✍️ Articles (publishing)

- **Write at `/write`** — sign in with an emailed 6-digit code (sent to `ADMIN_EMAIL`, valid 10 min, single use). Rich-text editor (Quill), cover image, inline images, tags, drafts, preview, publish/unpublish.
- **Shown on the site** in the *Articles* section (`/articles`; each article has its own link `/articles/<slug>`), and 3 random titles appear above the live card on About.
- **Storage:** `server/data/articles.json` + `server/data/uploads/` (images served from `/api/media/…`). Back these up; they are git-ignored.
- **Deploy:** `cd server && npm install` (adds `sanitize-html`), add `ADMIN_EMAIL` to `.env`, add `client_max_body_size 8m;` to the `/api/` block (see `nginx-api.conf.example`), `pm2 reload`.
- **Share links & previews:** `/articles/<slug>` is rendered by the Node server (`server.js` → "share pages"), which puts that article's title, excerpt and cover image into the page head so WhatsApp / LinkedIn / X show a proper preview. Old `/articles#<slug>` links keep working and are upgraded in the browser. **Requires the extra `location ^~ /articles/` block in nginx** (see `nginx-api.conf.example`). Set `SITE_URL` in `.env` if the domain ever changes. For best previews use a cover image under ~300 KB (WhatsApp skips big ones) — the editor already shrinks them.
- After changing nginx: `sudo nginx -t && sudo systemctl reload nginx`. Test a link with LinkedIn's Post Inspector or `curl -s https://prahladsingh.in/articles/<slug> | grep og:`; WhatsApp caches previews, so a link shared before the fix may keep the old preview.

## 3D assistant (`agent-bot/`)

The floating robot drone that opens a chat with [aiagent.prahladsingh.in](https://aiagent.prahladsingh.in/).

| File | What it is |
|---|---|
| `agent-bot.js` | Small loader: flying, speech bubble and chat window |
| `agent-bot.css` | Styles, using the site's theme colours |
| `bot-3d.js` | Built file with the 3D model, loaded after the page has finished |
| `voice/` | Recorded lines: the hello and the hologram show |
| `src/make-voice.py` | Makes those recordings with Kokoro-82M. Change a line there and run it again |
| `bot.webp` | Still picture for reduced motion, data saver or no WebGL |
| `src/bot-3d.js` | The model itself. After a change, run `npm install` and `npm run build` in `agent-bot/src` |

Moves are listed in `TRICKS` (`src/bot-3d.js`) and `SHOWS` (`agent-bot.js`). To try one, open the browser console and run `prahladBot.trick('loop')`: roll, spin, loop, dance, wave, scan, eight, hop or shake.

After changing any of these files, raise the `?v=` number on both `agent-bot` lines in `index.html` so browsers fetch the new version.
The agent must allow this site in its `CHAT_EMBED_ORIGINS` setting, which it does by default.

**Recorded voice.** The hello (once per visit, when the chat is first opened) and the three lines of the hologram show
are spoken by [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), an open text-to-speech model. They are recorded
beforehand, so visitors download about 100 KB of MP3 and never the 325 MB model. The speaker button in the chat turns
them off, and the Sound button in the show mutes them.

**Voice.** The bot reads its answers aloud, sentence by sentence as they arrive, and its mouth moves while it talks. The
speaker button in the chat header turns this off and is remembered. The mic button next to the message box takes a
spoken question and sends it when the visitor stops talking. Both use the browser's own speech features, so there is no
key or cost. The voice depends on the visitor's device. The mic is hidden in browsers without speech recognition, such
as Firefox, and needs HTTPS (or localhost).

**Hologram show.** The Hologram button under the drone (also in the chat header) opens a full-screen show. While its
scan light glows the drone also offers it. It ends with Close, Escape or a click on the drone. The code is in
`agent-bot/src/hologram.js` and loads only when the show starts. Projects come from the `PROJECTS` list in
`index.html`. To see it right away, run `prahladBot.show()` in the browser console. three.js is in
`agent-bot/shared-*.js`, which both 3D files use, so commit that file together with them after a build.

The show's music and effects are made in the browser with the Web Audio API (`agent-bot/src/hologram-sound.js`). The
Sound on/off button in the show is remembered for the next visit.
