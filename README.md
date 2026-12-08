# Battleship: Pacific 1942

A browser Battleship game set in the 1942 Pacific: the US Navy against the Imperial Japanese Navy, with 3D ships, dive bombers, bomb drops, water splashes, explosions and dramatic synthesized music.

- **Play vs Computer** or **online with a friend**.
- **Free multiplayer:** players connect directly to each other (WebRTC via [PeerJS](https://peerjs.com/)). The free public PeerJS server only introduces the two browsers. There is no game server to run or pay for.
- **Free hosting:** it's a static site with no build step, so GitHub Pages can host it.

## Play online with a friend
1. Open the game and click **Create Online Game**.
2. Send your friend the 4-letter code (or click **Copy Invite Link**).
3. Your friend clicks **Join Online Game** and enters the code.

## Run locally
```
python3 -m http.server 8080
```
Then open http://localhost:8080.

## Browser playtest
With the local server running, start Chrome with a separate test profile and run the smoke test with Node.js 22 or later:
```sh
google-chrome --user-data-dir="$HOME/.battleship-test" --remote-debugging-port=9222
node tests/playtest.mjs
```
The test resets the local US Navy campaign in that test profile. Set `SCREENSHOTS` to a directory to save the tested views.

## Tech
- [three.js](https://threejs.org/) r160 (vendored in `vendor/`)
- PeerJS 1.5.4 (vendored in `vendor/`)
- Web Audio API for all music and sound effects (no audio files)
