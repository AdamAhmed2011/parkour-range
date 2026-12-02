// ============================================================================
// main.ts — the starting point. Creates the game and starts the loop.
// Open the page with ?selftest at the end of the address to run the
// automatic tests instead (see selftest.ts).
// ============================================================================

import './style.css';
import { Game } from './game';
import { PLAYER, WALL, BAZOOKA, CAMERA } from './config';

const game = new Game(document.getElementById('app')!);

// In development, `game` and `config` are available in the browser console (F12) for experimenting.
if (import.meta.env.DEV) Object.assign(window, { game, config: { PLAYER, WALL, BAZOOKA, CAMERA } });   // e.g. config.PLAYER.jumpSpeed = 12

if (new URLSearchParams(location.search).has('selftest')) {
  void import('./selftest').then((m) => m.runSelfTest(game));
} else {
  game.start();
}
