# StreamHub

YouTube-style frontend that preserves the existing Google Drive video links and adds uploads to your Google Drive.

## Setup
1. Install Node.js.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and fill in your Google OAuth client ID and secret. Add `http://localhost:3001/oauth2/callback` as an authorized redirect URI in the Google OAuth client settings.
4. Start with `npm start` (the example config uses port 3001).
5. Open `http://localhost:3001/oauth2/start` to authorize the Google account that owns the Drive storage; this grants access to stream the existing videos as well as upload new ones. Copy the new refresh token returned into `.env`. If you already authorized uploads, authorize again to grant the additional read-only permission.
6. Restart the server and open `http://localhost:3001` (do not open `public/index.html` directly as a local file).

Videos get automatic Google Drive thumbnails and persistent view counts (stored in `data/views.json`). Selecting a video opens a centered, responsive 16:9 player popup. Video playback streams through the server with byte-range support; if streaming an existing Drive video fails, StreamHub falls back to its original Google Drive preview link.

For production, put the backend behind HTTPS and keep `.env` private. Do not put Google client secrets or refresh tokens in browser JavaScript.

## Uploads (large videos)
Uploads now go straight from the visitor's browser to your Google Drive folder (`GOOGLE_DRIVE_FOLDER_ID`) in 8 MB resumable chunks, so 300-500 MB videos work and are not held in server memory. Visitors never get Drive access or need to sign in; only this server holds the Drive authorization. The old server-side upload (`/api/upload`) is kept and used automatically as a fallback.

## Admin panel
Open `/admin` (e.g. http://localhost:3001/admin). Password = `ADMIN_PASSWORD` in `.env` (created automatically on first start if missing; it is printed in the terminal).
From there you can upload videos (the only place uploads exist), edit titles/descriptions, delete uploaded videos (the Drive file goes to your Drive trash), hide/show the old built-in videos, and change thumbnails (your own image, a frame at N seconds, or reset). "Next #" fills the next number, e.g. `Video 770`.

## Instant thumbnails (ffmpeg)
If `ffmpeg` is installed, thumbnails are made on the server in about a second, like YouTube, and all old videos get one on startup. Without ffmpeg the browser makes them (slower the first time). Windows: `winget install ffmpeg`. Check with `ffmpeg -version`.

## Telegram bot (Mini App)
1. In Telegram open @BotFather, send `/newbot`, copy the token into `.env` as `BOT_TOKEN=...`.
2. Telegram cannot open `localhost`. Give your site a public https address with a tunnel, for example Cloudflare (no account needed):
   `cloudflared tunnel --url http://localhost:3001` -> prints `https://something.trycloudflare.com`.
   Put that into `.env` as `WEBAPP_URL=https://something.trycloudflare.com` (it changes every time you restart the tunnel; update it and restart the server).
3. Run `npm start`. The terminal shows `Telegram bot: @yourbot` and `Mini App opens: ...`.
4. Open your bot in Telegram, press Start: the bot sends an "Open StreamHub" button (also the Open button next to the message box), and the website opens inside Telegram.
Optional in @BotFather: `/mybots` -> your bot -> Bot Settings -> Configure Mini App -> set the same URL, to get a big Open App button on the bot profile and a t.me/yourbot/app link. `/setdescription` sets the text shown before Start.
Keep the computer, the server and the tunnel running while people use it. For a permanent setup put the project on a server with a domain (https).
