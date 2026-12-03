# 🧊 CubeVoice — voice-controlled Rubik's cube timer

Say **"start"**, solve, say **"done"**. PBs, averages, a progress graph and confetti when you beat a record.

**It's a plain static website: just 5 files, no Node.js, no server, no database.**

## Put it on your domain

Upload these files to your website's main folder (the one where `index.html` goes):

```
index.html   style.css   app.js   cube.js   store.js
```

That's it. Open your domain and it works.

Ways to upload:
- **Your host's file manager / FTP** (cPanel, Hostinger, GoDaddy, etc.): drag the 5 files into `public_html`.
- **Netlify** (free): go to app.netlify.com/drop, drag the folder in, then connect your domain in *Domain settings*.
- **Cloudflare Pages** or **GitHub Pages** (free): point it at this repo, no build command needed, then add your custom domain.

> ⚠️ Your site **must use `https://`** or the browser won't let it use the microphone.
> Most hosts give you free HTTPS. Turn on "SSL" / "Let's Encrypt" if it's off.

## Using it

- 🎤 Click **Turn on mic** (Chrome or Edge). Say **"start"** or "go" to start, **"done"** or "stop" to stop.
- ⚡ **Latency fix**: speech recognition is ~0.5 s late, so the timer watches your mic volume and stops at
  the moment you *started* saying "done". Turn it off with the checkbox if it acts weird.
- ⌨️ No mic? Hold and release **Space** to start, any key to stop, **Esc** cancels. On a phone, tap the timer.
- ➕ Mark solves **+2**, **DNF**, or delete them.

## Where's my data?

There's no server, so your **account and times are saved in your browser** (localStorage) on that device.

- **Remember me** on: you stay logged in for 30 days. Off: you're logged out when you close the browser.
- Passwords are hashed (PBKDF2), never saved as plain text. But anyone with access to your computer's
  browser files could still see your *times*, so it isn't bank-level security. It doesn't need to be.
- Different computer or browser = separate accounts. Use **Backup** to download your times as a file, then
  **Restore** on the other device to load them.
- Clearing your browser data deletes your times, so hit **Backup** now and then.

## Files

| File | What it does |
|---|---|
| `index.html` | The page |
| `style.css` | The neon look and animations |
| `app.js` | Timer, voice control, stats, graph, confetti |
| `cube.js` | Scramble generator + 3x3 simulator for the scramble preview |
| `store.js` | Accounts and saving (in the browser) |

Voice note: Chrome sends the mic audio to Google to turn it into words, so voice needs internet.
