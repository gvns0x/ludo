# Ludo — with real physics dice 🎲

A browser Ludo game built for playing anywhere — especially on an iPad. The
dice are the star of the show: a real 3D die simulated with rigid-body physics
(Three.js + cannon-es) that tumbles, bounces off the tray walls, and settles
naturally. The result is read from the physics body's orientation, so every
roll is genuinely physical.

## Features

- **2–4 player Ludo** with the classic rules: enter on a 6, captures send
  tokens home, safe star squares, exact roll into the home column, extra turns
  on sixes/captures/finishes, three sixes forfeit.
- **Physics dice tray**: swipe or tap the tray to fling the die.
- **Throw from your phone**: tap *Connect phones*, scan the QR code with each
  player's phone, pick your color, and shake (or swipe) your phone to throw
  the dice on the game screen. Connections are peer-to-peer WebRTC (PeerJS) —
  no accounts, no server.

## Playing

1. Open the game on the iPad (or any browser), pick the number of players.
2. Either pass-and-play on the same device (swipe the dice tray in the middle
   of the board), or tap **Connect phones** and let each player scan the QR
   code with their own phone.
3. On the phone: pick your color, then **shake your phone** (grant motion
   access when asked) or swipe up to throw. Watch the die tumble on the iPad.

> iOS note: shake detection needs motion-sensor permission, which Safari only
> offers on HTTPS. The Netlify deployment has HTTPS out of the box. Swiping
> always works, even without motion access.

## Development

```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (game rules + dice face math)
npm run build      # type-check + production build to dist/
```

To try the phone remote locally, both devices must reach the dev server; run
`npx vite --host` and open the LAN URL on the phone (HTTPS is only needed for
shake, swipe works over HTTP).

## Deployment (Netlify)

The GitHub Actions workflow in `.github/workflows/netlify.yml`:

- deploys **production** on every push to `main`;
- deploys a **preview** for every pull request and comments the preview link
  on the PR.

### One-time setup

1. Create a site on [Netlify](https://app.netlify.com) (Add new site → Deploy
   manually → drag any folder, or `netlify sites:create` with the CLI).
2. In the GitHub repository settings → *Secrets and variables* → *Actions*,
   add:
   - `NETLIFY_AUTH_TOKEN` — from Netlify: User settings → Applications →
     Personal access tokens.
   - `NETLIFY_SITE_ID` — from Netlify: Site configuration → Site details →
     Site ID.

That's it — the next push/PR will deploy. Preview URLs look like
`https://pr-12--your-site.netlify.app`.

## How the dice physics work

The tray is a cannon-es world: a ground plane, four invisible walls, and a
ceiling so wild throws stay in. A throw applies a velocity + random angular
velocity to the die body from the edge of the tray opposite your swipe. When
the body's linear and angular speeds stay near zero for ~18 frames, the die
has settled; the top face is found by rotating each face normal by the body's
quaternion and picking the one pointing up. If the die lands leaning against
a wall (alignment < 0.98), it gets nudged back into play and re-settles.

## Project layout

```
src/game/    pure Ludo rules engine (unit tested)
src/dice/    physics dice tray + face-readout math (unit tested)
src/ui/      SVG board, token animation, geometry
src/remote/  PeerJS protocol + host hub
src/main.ts        game screen (index.html)
src/remote-main.ts phone dice controller (remote.html)
```
