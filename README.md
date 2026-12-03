# 🧊 CubeVoice — voice-controlled Rubik's cube timer

Say **"start"**, solve, say **"done"**. Your times, PBs and averages are saved to your account.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. There's nothing to install (no npm packages).

```bash
node server.js
```

Then open **http://localhost:3000** in **Chrome or Edge**.

> Voice only works in Chrome/Edge, on `localhost` or an `https://` site.
> Chrome sends the audio to Google to turn it into words, so you need internet.

## Features

- 🎤 **Voice control**: "start" / "go" starts it, "done" / "stop" stops it
- ⚡ **Latency fix**: speech recognition is ~0.5 s late, so the timer watches your mic volume and
  stops at the moment you *started* saying "done" (you can turn this off)
- ⌨️ Spacebar works too (hold, release to start, any key to stop, `Esc` cancels). Tap the timer on a phone.
- 🔀 Random 20-move scrambles with a picture of the scrambled cube
- 📊 Stats: PB single, Ao5, Ao12, Ao100, best Ao5/Ao12, mean, progress graph
- 🏆 PB detection with confetti
- ➕ +2 / DNF / delete on any solve
- 🔐 Username + password accounts, "remember me" keeps you logged in for 30 days

## How it's built

| File | What it does |
|---|---|
| `server.js` | Tiny Node web server: accounts (passwords hashed with scrypt), login cookies, saving solves |
| `public/app.js` | Timer, voice recognition, stats, graph, effects |
| `public/cube.js` | Scramble generator + 3x3 simulator for the preview |
| `public/style.css` | The neon look |
| `data/db.json` | Created on first run. Holds all the data. Back it up if you care about your times! |

Change the port with `PORT=8080 node server.js`.
