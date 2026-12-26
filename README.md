# Palmbound

An original browser VR game, set in a dark room with a round wooden table and eight chairs. You move by pushing, pulling and climbing with your hands. Up to 8 players
connect peer to peer, with 3D voice chat.

## Play

| Command | What it does |
|---|---|
| `npm install` | Once, to get the libraries |
| `npm run dev` | Opens on this PC at http://localhost:5173 (mouse and keyboard, or a PC headset) |
| `npm run headset` | Serves your network over HTTPS. Open the `https://...:5443` "Network" address in the headset browser |

The headset will warn about the certificate because it is self-made: choose Advanced, then Proceed.
If the page does not load, allow Node.js through Windows Firewall on private networks.
Add `?lan` to the address to introduce players through your own PC instead of the public relays.

To play with friends elsewhere, open https://nottrashgames-hue.github.io/palmbound/ and share the invite link.
That page is the `gh-pages` branch, which holds the contents of `dist` after `npm run build`.

## Controls

| | VR | Mouse and keyboard |
|---|---|---|
| Move | Push off the ground and walls with your hands | WASD, Space to jump |
| Turn | Right stick (snap or smooth) | Mouse |
| Fingers | Thumb rest, trigger, grip | |
| Pick up the revolver | Squeeze a grip, let go to put it down | Automatic on your turn |
| Shoot | Point it at a head, or your own, and pull the trigger | Look at a player and click. F turns it on yourself |
| Mute yourself | X (left controller) | M |

In VR, look at your left forearm for the turn, room code and microphone.

## Rules

1. When two or more players are in the room, a 20 second timer starts. Until it ends, move around freely.
2. Everyone is put in a chair, floating just above it. You can lean about 30 cm, but your arms no longer move you.
3. The revolver has six chambers and one round. On your turn, shoot someone else or yourself.
4. If you shoot someone else and it is a blank, you must then shoot yourself. After a blank at yourself, the turn passes on.
5. After a live round, the revolver is reloaded with one round and spun. The last player alive wins, and the timer starts again.

Take longer than 30 seconds and the gun goes off at you. The dead fall as ragdolls, and look on as ghosts until the next match.

During a match the room goes dark and fog closes in around the table. Players still in the match can't see anyone who is out or only watching.

## Textures and sounds

Concrete, floor planks and wood are photographed materials from ambientCG. The gun and the hits are recordings from Freesound.
All are CC0, and `public/licenses.txt` lists each one. The fog and the lamp are in `src/mood.js`; the sound file and its cut points are in `src/sound.js`.

## How it works

- `src/locomotion.js` is a port of the official GorillaLocomotion `Player.cs`, with the values from its prefab
  (arm length 1.5 m, jump cap 6.5 m/s, multiplier 1.1). As in the original, the body holds your head 0.49 m above
  the ground whatever your real height, so the ground is always in reach. The source and MIT license are in `third_party`.
- `src/net.js` connects players. Public relays only introduce them, encrypted with the room code. Poses, game state
  and voice then go directly between browsers. The longest-present player runs the match, and the next takes over if they leave.
- Some strict networks block direct connections. Those players need a TURN server, set in `src/config.js`.
- Players in a room can see each other's IP address, as with any direct connection.

## Tests

`npm test` checks movement, collision and rules. `npm run build` then `npm run test:browser` runs real Chrome pages:
an emulated Quest 3, a VR player against a desktop player, three players with voice, and a meeting through the public relays.
