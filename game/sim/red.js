// Lo que entra y sale por la red: controles, comandos y la instantánea del estado.

import { ANTI_LIST, F, GRIPS, ITEM_LIST, MODES, PHASES, SIZES, SPEEDS, TARGETS, r1, r2, r3 } from './base.js';
import { GEY_WARN, gameScore } from './juegos.js';
import { addBot, cycleColor, removePlayer, vip } from './jugadores.js';
import { endMatch, goLobby, peekNextMapName, pistasDe, startMatch } from './partida.js';

// ------------------------------------------------------------------ comandos
export function input(g, p, d) { p.input.l = !!d.l; p.input.r = !!d.r; p.input.b = !!d.b; }
export function fire(g, p) { p.input.fire = true; }
export function fireAnti(g, p) { p.input.fire2 = true; }
export function command(g, p, isTv, a, v) {
  if (a === 'color' && p) { cycleColor(g, p); return; }
  if (!isTv && vip(g) !== p) return;
  switch (a) {
    case 'mode': if (MODES[v] && g.phase === 'lobby') g.mode = v; break;
    case 'target': if (TARGETS.includes(Number(v)) && g.phase === 'lobby') g.target = Number(v); break;
    case 'speed': if (g.phase === 'lobby' && SPEEDS.some((x) => x.v === Number(v))) g.speed = Number(v); break;
    case 'grip': if (g.phase === 'lobby' && GRIPS.some((x) => x.v === Number(v))) g.grip = Number(v); break;
    case 'size': if (g.phase === 'lobby' && SIZES.some((x) => x.v === v)) { g.size = v; g.trackQueue = pistasDe(g); } break;
    case 'start': if (g.phase === 'lobby') startMatch(g); break;
    case 'again': if (g.phase === 'matchover') startMatch(g); break;
    case 'lobby': if (g.phase === 'matchover' || g.phase === 'roundover') goLobby(g); break;
    case 'next': if (g.phase === 'roundover' && g.phaseT > 1.5) g.phaseT = 99; break;
    case 'end': if (g.phase === 'intro' || g.phase === 'race' || g.phase === 'roundover') endMatch(g); break;
    case 'addbot': if (g.phase === 'lobby') addBot(g); break;
    case 'rmbot': if (g.phase === 'lobby') { const b = [...g.players].reverse().find((x) => x.kind === 'bot'); if (b) removePlayer(g, b); } break;
  }
}
export function setConnected(g, p, on, now) {
  p.connected = on;
  if (!on) { p.leftAt = now; p.input = { l: false, r: false, b: false, fire: false, fire2: false }; }
}

// ------------------------------------------------------------------ red
export function meta(g) {
  const W = g.world, v = vip(g);
  return {
    t: 'st', phase: g.phase, mode: g.mode, target: g.target, speed: g.speed, grip: g.grip, size: g.size, round: g.round, vip: v ? v.id : null,
    players: g.players.map((p) => ({ id: p.id, name: p.name, color: p.color, kind: p.kind, on: p.connected, score: p.score, gain: p.lastGain, place: p.lastPlace })),
    roundWinner: g.roundWinner ? g.roundWinner.id : null,
    champion: g.champion ? g.champion.id : null,
    nextMap: g.phase === 'roundover' && !g.champion ? peekNextMapName(g) : null,
    world: W ? {
      id: W.id, kind: W.kind, idx: W.idx, game: W.game,
      teams: W.game === 'futbol' ? W.cars.map((c) => c.team) : null,
      boxes: W.boxes.map((b) => [b.x, b.y]), abox: W.abox.map((b) => [b.x, b.y]),
      cars: W.cars.map((c) => c.p.id),
    } : null,
  };
}

// El estado de un minijuego para los clientes. tl: segundos que quedan
function gameSnap(W) {
  if (W.game === 'race' || W.game === 'battle') return null;
  const t = W.raceStart ? W.time - W.raceStart : 0;
  const s = { tl: W.dur ? Math.max(0, Math.ceil(W.dur - t)) : null };
  if (W.game === 'futbol') {
    s.b = [r1(W.ball.x), r1(W.ball.y)]; s.gl = W.goals;
  } else if (W.game === 'sumo') {
    s.r = r1(W.platR);
    s.gy = W.geys.map((q) => [q.x, q.y, q.r, r2(q.t / GEY_WARN)]);   // chorros avisando (1 → 0)
  } else if (W.game === 'papa') {
    s.h = W.potato ? W.potato.p.id : 0; s.ht = r1(Math.max(0, W.potT) * 10) / 10;
  } else if (W.game === 'pintura') {
    let str = '';
    for (let i = 0; i < W.paint.length; i++) str += String.fromCharCode(48 + W.paint[i]);
    s.pg = str; s.pw = W.pw;
  }
  if (W.game === 'refugio') {
    const R = W.ref;
    // estado, décimas que faltan, segundos que duró la cuenta, tanda y zonas
    s.rf = [R.est, Math.max(0, Math.ceil(R.t * 10)), R.T || 0, R.total, R.zonas.map((z) => [z.x, z.y, Math.round(z.r)]), R.lava ? 1 : 0];
  }
  if (W.game === 'corona') { s.ch = W.crown.holder ? W.crown.holder.p.id : 0; if (!W.crown.holder) s.cr = [r1(W.crown.x), r1(W.crown.y)]; }
  // puntaje de cada auto (goles, segundos con la corona)
  if (W.game !== 'sumo' && W.game !== 'papa' && W.game !== 'pintura' && W.game !== 'refugio') s.sc = W.cars.map((c) => [c.p.id, gameScore(W, c)]);
  return s;
}

export function snapshot(g) {
  const W = g.world;
  const hooked = new Set(W.hooks.map((h) => h.owner));
  const s = {
    t: 's', w: W.id, k: r3(g.clock), ph: PHASES.indexOf(g.phase), pt: r2(g.phaseT),
    rt: g.phase === 'intro' ? 0 : r2(W.time - W.raceStart),
    cam: W.arena ? null : [r1(W.cam.x), r1(W.cam.y)],
    sh: r3(W.shrink), sr: W.safeR === Infinity ? 0 : r1(W.safeR), sd: W.sdOn ? 1 : 0, ov: W.over ? 1 : 0,
    c: W.cars.map((c) => {
      let f = 0;
      if (c.alive) f |= F.ALIVE;
      if (c.spin > 0) f |= F.SPIN;
      if (c.shield > 0) f |= F.SHIELD;
      if (c.shield > 0 && c.shield < 1.5) f |= F.SHIELD_LOW;
      if (c.turbo > 0) f |= F.TURBO;
      if (c.offroad) f |= F.OFFROAD;
      if (c.skid) f |= F.SKID;
      if (c.warn && c.alive) f |= F.WARN;
      if (c.hitFlash > 0) f |= F.FLASH;
      if (c.brake) f |= F.BRAKE;
      if (c.inv > 0) f |= F.INV;
      if (c.mud > 0) f |= F.MUD;
      if (c.chk > 0) f |= F.CHOKE;
      if (hooked.has(c)) f |= F.HOOK;
      if (c.smk > 0) f |= F.SMOKE;
      if (c.frz > 0) f |= F.HIELO;
      if (c.fog > 0) f |= F.FOG;
      if (c.esp > 0) f |= F.ESPEJO;
      if (c.magnet > 0) f |= F.MAGNET;
      if (c.bumper > 0) f |= F.BUMPER;
      if (c.draft > 0) f |= F.DRAFT;
      if (c.air > 0) f |= F.AIR;
      if (c.cae > 0) f |= F.FALL;
      return [c.p.id, r1(c.x), r1(c.y), r3(c.a), r2(c.steer), f, c.hp,
        ITEM_LIST.indexOf(c.roll > 0 ? 'roll' : c.item || ''), ANTI_LIST.indexOf(c.anti || ''), r1(c.z)];
    }),
    m: W.missiles.map((m) => [m.id, r1(m.x), r1(m.y), r2(m.a), r1(m.z || 0)]),
    hi: W.hielos.map((m) => [m.id, r1(m.x), r1(m.y), r1(m.z || 0), r2(m.age)]),
    n: W.mines.map((m) => [m.id, r1(m.x), r1(m.y), m.life < 4 ? 1 : 0, r1(m.z)]),
    // (life puede ser infinita: en JSON eso sería null)
    o: W.oils.map((o) => [o.id, r1(o.x), r1(o.y), r2(Math.min(o.life, 99)), r1(o.z)]),
    cn: W.chains.map((ch) => [ch.id, ch.a.p.id, ch.b.p.id]),
    br: W.barriers.map((b) => [b.id, r1(b.x), r1(b.y), r2(b.a), r2(Math.min(b.life, 99)), r1(b.z)]),
    sm: W.smokes.map((s) => [s.id, r1(s.x), r1(s.y), r2(s.life), r1(s.z)]),
    vb: W.bombs.map((b) => [b.id, r1(b.x), r1(b.y), r2(b.t), b.r, r1(b.z || 0)]),
    gs: gameSnap(W),
    // el clima de la pista: lluvia (1/0), viento (ángulo o null), escarcha (0..1)
    tr: W.trait ? [r2(W.rain), W.wind ? r2(W.wind.a) : null, r2(W.frost), W.wind ? r2(W.wind.k) : 0] : null,
    b: W.boxes.map((b) => (b.active ? 1 : 0)).join(''),
    ab: W.abox.map((b) => (b.active ? 1 : 0)).join(''),
    h: W.hooks.map((h) => [h.id, h.owner.p.id, h.target.p.id]),
    e: g.events,
  };
  g.events = [];
  return s;
}
