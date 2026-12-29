# Crazy jungle

A VR climbing and battle game for headsets such as Quest, also playable with keyboard, mouse or touch.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jakeylynch7-png/crazy-jungle)

## Run it on a computer

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm start
```

Then open http://localhost:3000. Headsets only allow VR on an `https://` address, so use the deployed game for that.

## What is in here

| Path | What it is |
|---|---|
| `public/index.html` | The whole game |
| `public/platform.js` | Connects the game to the server (multiplayer, who you are, saving videos) |
| `server.js` | Serves the game and passes player movement around |
| `render.yaml` | Settings for hosting on Render |
| `STORE.md` | What is left to do for the Meta store |

## Staff tools

The server's `OWNER_KEY` setting is the owner's password (at least 12 characters). On Render it is made for you: see the service's **Environment** page. Open the game once as `https://YOUR-ADDRESS/#owner=YOUR_KEY` on each device you use. Never share that link.

The staff and ban list is saved in `DATA_DIR` (default `data/`). **Free Render services lose saved files whenever they restart**, which clears that list. To keep it, use a paid service with a disk and point `DATA_DIR` at the disk.

## Good to know

- Run only one copy of the server. Players on different copies cannot meet.
- Free Render services go to sleep when nobody plays, so the first visit can take about a minute.
- Coins and outfits are kept on each player's device, so players can cheat them.

## Tests

```bash
npm test
```
