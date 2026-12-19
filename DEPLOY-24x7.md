# StreamHub + IDP Hub bot — 24/7 setup

PC band hone par bhi bot aur website chalte rahen, iske liye dono ko ek server
par dalna hoga. Is package me sab ready hai: `Dockerfile` (ffmpeg ke saath),
`docker-compose.yml` + `Caddyfile` (VPS ke liye, HTTPS automatic), aur
`render.yaml` (Render ke liye). Data (videos list, views, thumbnails, bot
users) `DATA_DIR=/data` me save hota hai, jo persistent disk/volume par rehta
hai — restart ya redeploy par delete nahi hoga.

Secrets kabhi code/zip me mat dalo. Ye values sirf server ke environment
variables / `.env` me jayengi:

```
BOT_TOKEN=            # @BotFather se, IDP Hub bot ka
WEBAPP_URL=           # final https link, jaise https://streamhub.duckdns.org
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=  # https://APKA-DOMAIN/oauth2/callback
GOOGLE_REFRESH_TOKEN=
GOOGLE_DRIVE_FOLDER_ID=
ADMIN_PASSWORD=       # khud ka strong password rakho
```

Google Cloud Console me OAuth client ke Authorized redirect URIs me
`https://APKA-DOMAIN/oauth2/callback` add karna mat bhoolna.

---

## Option A (recommended, free): Oracle Cloud Always Free VPS

Hamesha free ARM server (ab 2 OCPU / 12 GB RAM, 200 GB disk, 10 TB/month
outbound). Video streaming ke liye bandwidth sabse important hai, isliye ye
best hai. Dhyan do: signup par card verification hota hai, kabhi-kabhi ARM
capacity full milti hai (dusre time/region me try karo), aur bilkul idle
server Oracle reclaim kar sakta hai.

1. cloud.oracle.com par account banao, Always Free ARM instance
   (VM.Standard.A1.Flex, Ubuntu) banao. Public IP note karo.
2. Instance ke security list / firewall me port 80 aur 443 open karo.
3. Free domain: duckdns.org par subdomain banao (jaise
   `streamhub.duckdns.org`) aur uska IP server ke public IP par set karo.
   Apna kharida domain bhi chalega.
4. Server me SSH karke Docker install karo, phir is folder ko server par
   copy karke:
   - `Caddyfile` me `YOUR-DOMAIN.example.com` ki jagah apna domain likho.
   - `.env.example` ki copy `.env` banao aur upar wali saari values bharo.
     `WEBAPP_URL=https://APKA-DOMAIN` rakho.
   - Chalao: `docker compose up -d --build`
5. Logs dekho: `docker compose logs -f streamhub`
   `Telegram bot: @...` aur `Mini App opens: https://...` dikhna chahiye.
6. Telegram me IDP Hub bot ko Start karo — Open StreamHub button se website
   Telegram ke andar khulegi. PC band kar do, sab chalta rahega.
   `restart: unless-stopped` hai, server reboot par bhi khud start ho jayega.

## Option B (sabse easy, paid): Render

1. Is folder ko GitHub repo me dalo (`.env` mat dalna).
2. render.com → New → Blueprint → repo select karo. `render.yaml` se service,
   persistent disk aur env var slots ban jayenge.
3. Existing environment variables ko bilkul mat chhedo — wo jaise hain
   waise hi rahenge. Sirf `BOT_TOKEN` ka khali slot milega, usme IDP Hub
   bot ka token dalo (agar pehle se dala hai to use bhi mat chhedo).
   `WEBAPP_URL` khali chhod do — code Render ka apna
   `https://streamhub-xxxx.onrender.com` link khud detect kar lega.
4. Free plan 24/7 nahi hai: 15 minute idle ke baad so jata hai aur disk bhi
   nahi milti. Starter plan (lagbhag $7/month + disk) hamesha on rehta hai.
   Lekin video streaming me bandwidth zyada lagti hai — included bandwidth
   ke baad per-GB charge lagta hai, isliye zyada viewers aaye to bill badh
   sakta hai. Isi liye Option A better hai.

---

## Last step (dono options me)

@BotFather → `/mybots` → IDP Hub → Bot Settings → Configure Mini App →
Enable Mini App → wahi final HTTPS link dalo. Isse bot profile par bada
Open App button aayega aur `https://t.me/BOT-USERNAME?startapp` link share
kar sakte ho.

Ek hi BOT_TOKEN se bot sirf ek jagah chalao (PC wala server band rakho),
warna Telegram polling conflict (409) dega.
