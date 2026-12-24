// Los jugadores de la sala: crear la partida, sumar personas y bots, colores.

import { COLORS, MAX_PLAYERS, ev } from './base.js';

export const LOBBY_DROP_MS = 15000;
const BOT_NAMES = ['Turbina', 'Chispa', 'Bujía', 'Pistón', 'Rayo', 'Tuerca', 'Llanta', 'Escape'];

// ------------------------------------------------------------------ partida
export function createGame() {
  return {
    phase: 'lobby', mode: 'knockout', target: 10, speed: 1, grip: 1, size: 'todos',
    players: [], world: null, phaseT: 0, round: 0,
    trackQueue: [], arenaIdx: 0, champion: null, roundWinner: null,
    events: [], nextId: 1, joinSeq: 0, clock: 0, countShown: 4, wid: 0, oid: 0,
  };
}

function freeColor(g) {
  for (let i = 0; i < COLORS.length; i++) if (!g.players.some((p) => p.color === i)) return i;
  return 0;
}
function newPlayer(g, kind, name) {
  return { id: g.nextId++, kind, name, color: freeColor(g), score: 0, lastGain: 0, lastPlace: 0, input: { l: false, r: false, b: false, fire: false, fire2: false }, connected: true, join: g.joinSeq++, leftAt: 0 };
}
function cleanName(n) {
  const s = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return s || 'Piloto';
}
export function humans(g) { return g.players.filter((p) => p.kind === 'human'); }
export function addHuman(g, name) {
  if (humans(g).length >= MAX_PLAYERS) return null;
  const p = newPlayer(g, 'human', cleanName(name));
  g.players.push(p);
  enforceCap(g, p);
  ev(g, { e: 'toast', text: `${p.name} se unió`, c: COLORS[p.color].hex });
  return p;
}
export function addBot(g) {
  if (g.players.length >= MAX_PLAYERS) return;
  const used = new Set(g.players.map((p) => p.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
  g.players.push(newPlayer(g, 'bot', name));
}
export function removePlayer(g, p) { g.players = g.players.filter((x) => x !== p); }
function enforceCap(g, keep) {
  while (g.players.length > MAX_PLAYERS) {
    const victim = [...g.players].reverse().find((p) => p.kind === 'bot' && p !== keep);
    if (!victim) break;
    removePlayer(g, victim);
  }
}
export function vip(g) {
  let best = null;
  for (const p of g.players) if (p.kind === 'human' && p.connected && (!best || p.join < best.join)) best = p;
  return best;
}
export function participants(g) { return g.players.filter((p) => p.kind === 'bot' || p.connected); }
export function cycleColor(g, p) {
  if (g.phase !== 'lobby') return;
  for (let k = 1; k <= COLORS.length; k++) {
    const c = (p.color + k) % COLORS.length;
    if (!g.players.some((x) => x !== p && x.color === c)) { p.color = c; break; }
  }
}
