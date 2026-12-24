// La partida: rondas, mapas, fin de ronda y de partida, el paso general.

import { ARENAS, GAMES, GAME_LIST, INTRO_TIME, MODES, TRACKS, ev, shuffle, vibrate } from './base.js';
import { LOBBY_DROP_MS, participants, removePlayer } from './jugadores.js';
import { makeWorld } from './mundo.js';
import { stepWorld } from './paso.js';

// ------------------------------------------------------------------ fases
export function startMatch(g) {
  if (g.phase !== 'lobby' && g.phase !== 'matchover') return false;
  if (participants(g).length < 2) return false;
  g.players = g.players.filter((p) => p.kind === 'bot' || p.connected);
  for (const p of g.players) { p.score = 0; p.lastGain = 0; p.lastPlace = 0; }
  g.round = 0; g.champion = null; g.roundWinner = null;
  g.restos = {};          // (lo que quedó tirado en cada mapa, para todo el torneo)
  g.trackQueue = pistasDe(g);
  g.arenaIdx = Math.floor(Math.random() * BATTLE_ARENAS.length);
  g.gameQueue = [];
  nextRound(g);
  return true;
}
// Las arenas de batalla son las que no son de un minijuego
const BATTLE_ARENAS = ARENAS.map((a, i) => (a.game === 'battle' ? i : -1)).filter((i) => i >= 0);
const gameArena = (game) => ARENAS.findIndex((a) => a.game === game);

// En el torneo cada ronda es otro juego: se baraja la lista y se va sacando
// (sin repetir el mismo juego dos veces seguidas).
function nextGame(g) {
  const M = MODES[g.mode];
  if (!M.torneo) return M.game;
  if (!g.gameQueue.length) {
    let q = shuffle([...GAME_LIST, 'race']);       // la carrera sale el doble: es el corazón del juego
    if (q[0] === g.lastGame) q.push(q.shift());
    g.gameQueue = q;
  }
  return g.gameQueue.shift();
}
// las pistas del tamaño que se eligió en el lobby, mezcladas
export function pistasDe(g) {
  const ok = [...TRACKS.keys()].filter((i) => !g.size || g.size === 'todos' || TRACKS[i].size === g.size);
  return shuffle(ok.length ? ok : [...TRACKS.keys()]);
}
function mapFor(g, game) {
  if (game === 'race') {
    if (!g.trackQueue.length) g.trackQueue = pistasDe(g);
    return ['track', g.trackQueue.shift()];
  }
  if (game === 'battle') { g.arenaIdx = (g.arenaIdx + 1) % BATTLE_ARENAS.length; return ['arena', BATTLE_ARENAS[g.arenaIdx]]; }
  return ['arena', gameArena(game)];
}
export function peekNextMapName(g) {
  const M = MODES[g.mode];
  if (M.torneo) {
    const gm = g.gameQueue.length ? g.gameQueue[0] : null;
    return gm ? `${GAMES[gm].icon} ${GAMES[gm].name}` : '¡Sorpresa!';
  }
  if (M.game === 'battle') return ARENAS[BATTLE_ARENAS[(g.arenaIdx + 1) % BATTLE_ARENAS.length]].name;
  if (M.game !== 'race') return ARENAS[gameArena(M.game)].name;
  return g.trackQueue.length ? TRACKS[g.trackQueue[0]].name : 'Pista sorpresa';
}
function nextRound(g) {
  // antes de cambiar de mundo: lo que quedó tirado se guarda para este mapa
  const V = g.world;
  if (V && V.restosKey && g.round > 0) {        // (al largar un torneo nuevo no se trae nada)
    g.restos = g.restos || {};
    const copia = (o) => Object.assign({}, o, { owner: null });
    g.restos[V.restosKey] = { mines: V.mines.map(copia), oils: V.oils.map(copia), barriers: V.barriers.map(copia) };
  }
  g.round++;
  const game = nextGame(g);
  g.lastGame = game;
  const [kind, idx] = mapFor(g, game);
  g.world = makeWorld(g, kind, idx, participants(g), game);
  g.phase = 'intro'; g.phaseT = 0; g.countShown = 4;
}
export function endRound(g) {
  const W = g.world;
  const podium = Math.min(3, W.cars.length - 1);
  // los juegos con puntaje traen su orden; los de eliminar, el último en pie primero
  let order = W.rank;
  if (!order) {
    order = [];
    if (W.winner) order.push(W.winner);
    for (let i = W.elimOrder.length - 1; i >= 0; i--) order.push(W.elimOrder[i]);
  }
  for (const p of g.players) { p.lastGain = 0; p.lastPlace = 0; }
  order.forEach((c, k) => {
    if (!g.players.includes(c.p)) return;
    const pts = W.points ? W.points.get(c) || 0 : Math.max(0, podium - k);
    c.p.score += pts; c.p.lastGain = pts; c.p.lastPlace = k + 1;
  });
  g.roundWinner = W.winner ? W.winner.p : null;
  if (W.winner) { ev(g, { e: 'sfx', s: 'win' }); vibrate(g, W.winner.p, [60, 60, 60, 60, 200]); }
  const top = Math.max(0, ...g.players.map((p) => p.score));
  const leaders = g.players.filter((p) => p.score === top);
  g.champion = top >= g.target && leaders.length === 1 ? leaders[0] : null;
  g.phase = 'roundover'; g.phaseT = 0;
}
// El anfitrión termina la copa antes de tiempo: la ronda en curso no cuenta y
// gana el que va primero (si hay empate arriba, no hay campeón).
export function endMatch(g) {
  for (const p of g.players) { p.lastGain = 0; p.lastPlace = 0; }
  const top = Math.max(0, ...g.players.map((p) => p.score));
  const leaders = g.players.filter((p) => p.score === top);
  g.champion = top > 0 && leaders.length === 1 ? leaders[0] : null;
  g.roundWinner = null;
  ev(g, { e: 'toast', text: '🏁 El anfitrión terminó la copa', c: '#ffd23f' });
  matchOver(g);
}
function matchOver(g) {
  g.phase = 'matchover'; g.phaseT = 0;
  ev(g, { e: 'sfx', s: 'fanfare' });
  ev(g, { e: 'confetti' });
  vibrate(g, g.champion, [100, 50, 100, 50, 400]);
}
export function goLobby(g) {
  g.phase = 'lobby'; g.phaseT = 0; g.champion = null; g.roundWinner = null; g.world = null;
  g.players = g.players.filter((p) => p.kind === 'bot' || p.connected);
  for (const p of g.players) { p.score = 0; p.lastGain = 0; p.lastPlace = 0; }
}

export function update(g, dt, now) {
  g.clock += dt;
  g.phaseT += dt;
  const W = g.world;
  if (g.phase === 'lobby') {
    // libera lugares de celulares que no volvieron
    for (const p of [...g.players]) {
      if (p.kind === 'human' && !p.connected && now - p.leftAt > LOBBY_DROP_MS) {
        removePlayer(g, p);
        ev(g, { e: 'toast', text: `${p.name} se fue`, c: '#aaaaaa' });
      }
    }
    return;
  }
  if (g.phase === 'intro') {
    const n = 3 - Math.floor((g.phaseT - 0.6) / 0.8);
    if (g.phaseT > 0.6 && n !== g.countShown && n >= 1) { g.countShown = n; ev(g, { e: 'count', n }); }
    if (g.phaseT >= INTRO_TIME) {
      g.phase = 'race'; W.raceStart = W.time;
      ev(g, { e: 'count', n: 0 });
      for (const p of g.players) { p.input.fire = false; p.input.fire2 = false; }
    }
  } else if (g.phase === 'roundover') {
    if (g.phaseT > 6) { if (g.champion) matchOver(g); else nextRound(g); }
  } else if (g.phase === 'matchover') {
    if (g.phaseT > 60) goLobby(g);
  }
  if (g.world) stepWorld(g, g.world, dt);
}
