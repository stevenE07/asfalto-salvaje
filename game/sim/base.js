// Lo básico de la simulación: las medidas que vienen de la pista y de las
// constantes compartidas, las pistas armadas, el paso de tiempo y utilidades.

import Tracks from '../../shared/tracks.js';
import Common from '../../shared/common.js';

export const { ROAD, CURB, WALL, JUMP_H, RAMP_LEN, RAMP_H, BRIDGE_FUNNEL, project, projectGlobal, pointAt,
  spanAt, forkHalf, holeGap, hazardAt, narrowHalf, smooth01, zoneK, zoneRoad, zoneWall, elevAt, trackWalls, onRamp,
  trenAt, pistonAt, barreraAt, rocaAt, gruaAt, hieloAt, levadizoAt, LEV_ANG, LEV_RAMPA, desvioAt, traficoAt, bolaAt } = Tracks;
export const { GAMES, GAME_LIST, TEAMS, PAINT_CELL } = Common;
export const { COLORS, MODES, TARGETS, MAX_PLAYERS, VIEW_R, CAR_R, ITEM_LIST, ANTIS, ANTI_LIST, SPEEDS, GRIPS, SIZES,
  WAVE_R, WAVE_HIT, PHASES, F, INTRO_TIME } = Common;

export const TRACKS = Tracks.TRACK_DEFS.map(Tracks.buildTrack);
export const ARENAS = Tracks.ARENA_DEFS.map(Tracks.buildArena);

export const TAU = Math.PI * 2;
export const DT = 1 / 60;
export const MAX_SPEED = Tracks.VEL_TOPE, ACCEL = 390, ACCEL_CAIDA = 0.6;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const rand = (a, b) => a + Math.random() * (b - a);
export const angNorm = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
export const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const r1 = (v) => Math.round(v);
export const r2 = (v) => Math.round(v * 100) / 100;
export const r3 = (v) => Math.round(v * 1000) / 1000;
export function ev(g, o) { g.events.push(o); }

// ------------------------------------------------------------------ combate
export function vibrate(g, p, pattern) { if (p && p.kind === 'human') ev(g, { e: 'vib', id: p.id, p: pattern }); }
