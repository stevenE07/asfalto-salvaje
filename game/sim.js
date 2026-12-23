// Simulación autoritativa de una sala (corre en el servidor).
'use strict';
const Tracks = require('../shared/tracks.js');
const Common = require('../shared/common.js');

const { ROAD, CURB, WALL, JUMP_H, RAMP_LEN, RAMP_H, BRIDGE_FUNNEL, project, projectGlobal, pointAt,
  spanAt, forkHalf, holeGap, hazardAt, narrowHalf, smooth01, zoneK, zoneRoad, zoneWall, elevAt, trackWalls, onRamp,
  trenAt, pistonAt, barreraAt, rocaAt, gruaAt, hieloAt, levadizoAt, LEV_ANG, LEV_RAMPA, desvioAt, traficoAt, bolaAt } = Tracks;
const { GAMES, GAME_LIST, TEAMS, PAINT_CELL } = Common;
const { COLORS, MODES, TARGETS, MAX_PLAYERS, VIEW_R, CAR_R, ITEM_LIST, ANTIS, ANTI_LIST, SPEEDS, GRIPS, SIZES,
  WAVE_R, WAVE_HIT, PHASES, F, INTRO_TIME } = Common;

const TRACKS = Tracks.TRACK_DEFS.map(Tracks.buildTrack);
const ARENAS = Tracks.ARENA_DEFS.map(Tracks.buildArena);

const TAU = Math.PI * 2;
const DT = 1 / 60;
const MAX_SPEED = 470, ACCEL = 390, ACCEL_CAIDA = 0.6;
// rubber banding: el que viene atrás del primero anda hasta un 20% más rápido
// (a RUBBER_D de distancia ya tiene todo el envión); el que puntea con mucha
// ventaja, un poco menos. Así el pelotón se mantiene junto y nadie queda perdido.
const RUBBER = 0.2, RUBBER_LEAD = 0.07, RUBBER_D = 900;
const KO_SD_START = 40, KO_SD_LEN = 35, KO_SD_MIN = 0.18;
const AR_SD_START = 45, AR_SD_LEN = 30;
const LOBBY_DROP_MS = 15000;
const BOT_NAMES = ['Turbina', 'Chispa', 'Bujía', 'Pistón', 'Rayo', 'Tuerca', 'Llanta', 'Escape'];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);
const angNorm = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const r1 = (v) => Math.round(v);
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ partida
function createGame() {
  return {
    phase: 'lobby', mode: 'knockout', target: 10, speed: 1, grip: 1, size: 'todos',
    players: [], world: null, phaseT: 0, round: 0,
    trackQueue: [], arenaIdx: 0, champion: null, roundWinner: null,
    events: [], nextId: 1, joinSeq: 0, clock: 0, countShown: 4, wid: 0, oid: 0,
  };
}
function ev(g, o) { g.events.push(o); }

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
function humans(g) { return g.players.filter((p) => p.kind === 'human'); }
function addHuman(g, name) {
  if (humans(g).length >= MAX_PLAYERS) return null;
  const p = newPlayer(g, 'human', cleanName(name));
  g.players.push(p);
  enforceCap(g, p);
  ev(g, { e: 'toast', text: `${p.name} se unió`, c: COLORS[p.color].hex });
  return p;
}
function addBot(g) {
  if (g.players.length >= MAX_PLAYERS) return;
  const used = new Set(g.players.map((p) => p.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
  g.players.push(newPlayer(g, 'bot', name));
}
function removePlayer(g, p) { g.players = g.players.filter((x) => x !== p); }
function enforceCap(g, keep) {
  while (g.players.length > MAX_PLAYERS) {
    const victim = [...g.players].reverse().find((p) => p.kind === 'bot' && p !== keep);
    if (!victim) break;
    removePlayer(g, victim);
  }
}
function vip(g) {
  let best = null;
  for (const p of g.players) if (p.kind === 'human' && p.connected && (!best || p.join < best.join)) best = p;
  return best;
}
function participants(g) { return g.players.filter((p) => p.kind === 'bot' || p.connected); }
function cycleColor(g, p) {
  if (g.phase !== 'lobby') return;
  for (let k = 1; k <= COLORS.length; k++) {
    const c = (p.color + k) % COLORS.length;
    if (!g.players.some((x) => x !== p && x.color === c)) { p.color = c; break; }
  }
}

// ------------------------------------------------------------------ mundo
function makeCar(W, p, x, y, a) {
  const c = {
    p, color: COLORS[p.color].hex, name: p.name, x, y, a, vx: 0, vy: 0, steer: 0, alive: true,
    hold: 0, steerDir: 0, drift: 0,     // cuánto hace que mantiene el volante y cuánto se soltó la cola
    surf: 1, surfMax: 1,                // agarre y tope del piso que está pisando
    item: null, roll: 0, rollItem: null, turbo: 0, shield: 0, spin: 0, oilT: 0, frz: 0, av: 0, invuln: 0, oilImm: 0,
    anti: null, inv: 0, mud: 0, chk: 0, fog: 0, smk: 0, esp: 0,
    magnet: 0, bumper: 0, draft: 0,    // imán y rebote activos; rebufo (pegado atrás de otro)
    air: 0, airTot: 0, z: 0, cae: 0,            // salto: segundos en el aire y altura
    hp: 3, hitFlash: 0, sdT: 0, seg: 0, s: 0, prog: 0, offroad: false, warn: 0, heldT: 0, skid: false, brake: false,
    speedMul: (p.kind === 'bot' ? 0.95 : 1) * (W.speed || 1), fxT: 0,
    bot: p.kind === 'bot' ? { mag: 1, lane: rand(-60, 60), laneT: rand(1, 3), itemT: 1, antiT: rand(4, 8), skill: rand(0.8, 1), stuckT: 0, forkSide: Math.random() < 0.5 ? -1 : 1 } : null,
  };
  if (!W.arena) {
    const pr = projectGlobal(W.map, x, y);
    c.seg = pr.seg; c.s = pr.s;
    let d = pr.s - W.s0; if (d > W.map.L / 2) d -= W.map.L; if (d < -W.map.L / 2) d += W.map.L;
    c.prog = d;
  }
  return c;
}

function makeWorld(g, kind, idx, parts, game) {
  const map = kind === 'arena' ? ARENAS[idx] : TRACKS[idx];
  const arena = kind === 'arena';
  game = game || (arena ? 'battle' : 'race');
  const M = MODES[g.mode];
  // los power-ups: la carrera respeta el modo, la batalla siempre, cada minijuego los suyos
  const items = game === 'race' ? (M.torneo ? true : M.items) : game === 'battle' ? true : !!GAMES[game].items;
  const W = {
    id: ++g.wid, kind, idx, map, arena, items, speed: g.speed, game, dur: GAMES[game].dur || 0,
    cars: [], mines: [], oils: [], missiles: [], boxes: [], abox: [], hooks: [], waves: [],
    barriers: [], smokes: [], bombs: [], chains: [], hielos: [],
    // lo propio de la pista: lluvia, viento, escarcha, franjas turbo, volcán, patinaje
    trait: arena ? null : map.trait, rain: 0, wind: null, frost: 0, nextEv: 0,
    windA: Math.random() * TAU, windF: 0, racha: false,
    time: 0, raceStart: 0, elimOrder: [], ending: 0, over: false, winner: null,
    cam: { x: 0, y: 0 }, shrink: 1, safeR: Infinity, sdOn: false, leader: null,
    grip: map.theme.grip * (g.grip || 1),
  };
  const order = [...parts].sort((a, b) => a.score - b.score || Math.random() - 0.5);
  if (!arena) {
    W.s0 = map.cum[map.startIdx];
    // (en los mapas mega cada ronda larga en otra parte de la vuelta: si no, las
    // rondas terminan antes de llegar a la mitad y lo de arriba no se ve nunca)
    if (map.largadas && map.largadas.length) {
      g.largada = g.largada || {};
      const k = g.largada[idx] || 0;
      W.s0 = map.cum[map.largadas[k % map.largadas.length]];
      g.largada[idx] = k + 1;
    }
    const lanes = [-84, -28, 28, 84];
    order.forEach((p, k) => {
      const row = Math.floor(k / 4), col = k % 4;
      const pt = pointAt(map, W.s0 - 70 - row * 95 - (col % 2) * 30);
      W.cars.push(makeCar(W, p, pt.x + pt.nx * lanes[col], pt.y + pt.ny * lanes[col], Math.atan2(pt.uy, pt.ux)));
    });
    if (W.items) {
      // (pocas: un poder tiene que ser un premio, no algo que se tira sin pensar)
      for (let s = W.s0 + 900; s < W.s0 + map.L - 600; s += 2600) {
        for (const lane of [-80, 0, 80]) {
          if (hazardAt(map, s, lane)) continue;   // nada de cajas en el agua o en un pozo
          const pt = pointAt(map, s);
          W.boxes.push({ x: r1(pt.x + pt.nx * lane), y: r1(pt.y + pt.ny * lane), active: true, t: 0 });
        }
      }
      // el premio por ir por el camino largo de un desvío: una fila de cajas por
      // el medio del rodeo (el directo es más corto, pero tiene con qué chocarse)
      for (const f of map.feats) {
        if (f.t !== 'desvio') continue;
        for (const u of [0.42, 0.58]) {
          const d = f.len * u, dv = desvioAt(f, d), pt = pointAt(map, f.s0 + d);
          for (const dl of [-38, 38]) {
            const lat = f.sg * (dv.c + dl);
            W.boxes.push({ x: r1(pt.x + pt.nx * lat), y: r1(pt.y + pt.ny * lat), active: true, t: 0 });
          }
        }
      }
      // las cajas negras van salteadas entre las amarillas, más cerca del medio
      // (siempre a mitad de camino entre dos filas amarillas, nunca al lado de una;
      // dos de cada tres mitades: una cada ~3900 en promedio)
      let lado = 1;
      for (let k = 0, s = W.s0 + 900 + 1300; s < W.s0 + map.L - 600; k++, s += 2600) {
        if (k % 3 === 2) continue;
        lado = -lado;
        for (const lane of [lado * 52]) {
          if (hazardAt(map, s, lane)) continue;
          const pt = pointAt(map, s);
          W.abox.push({ x: r1(pt.x + pt.nx * lane), y: r1(pt.y + pt.ny * lane), active: true, t: 0 });
        }
      }
    }
    const first = pointAt(map, W.s0);
    W.cam.x = first.x; W.cam.y = first.y;
  } else {
    const n = Math.max(order.length, 2);
    const cx = map.w / 2, cy = map.h / 2;
    order.forEach((p, k) => {
      if (game === 'futbol') {
        // dos equipos, cada uno en su mitad mirando al medio
        const team = k % 2, fila = Math.floor(k / 2), filas = Math.ceil(n / 2);
        const c = makeCar(W, p, team === 0 ? map.w * 0.22 : map.w * 0.78, cy + (fila - (filas - 1) / 2) * 170, team === 0 ? 0 : Math.PI);
        c.team = team;
        W.cars.push(c);
        return;
      }
      const ang = ((k + 0.5) / n) * TAU;
      const rx = game === 'sumo' ? map.round * 0.55 : map.w * 0.25, ry = game === 'sumo' ? map.round * 0.55 : map.h * 0.25;
      W.cars.push(makeCar(W, p, cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry, ang + Math.PI / 2));
    });
    if (W.items) {
      if (game === 'sumo') {
        // en la plataforma, en un anillo cerca del medio
        for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU + 0.4; W.boxes.push({ x: r1(cx + Math.cos(a) * map.round * 0.38), y: r1(cy + Math.sin(a) * map.round * 0.38), active: true, t: 0 }); }
      } else {
        const kx = map.w / 2800, ky = map.h / 1800;
        const spots = [[300, 300], [2500, 300], [300, 1500], [2500, 1500], [1000, 900], [1800, 900], [1400, 600], [1400, 1200]];
        for (const [x, y] of spots) W.boxes.push({ x: r1(x * kx), y: r1(y * ky), active: true, t: 0 });
      }
    }
    if (game === 'battle') for (const [x, y] of [[1400, 300], [1400, 1500], [300, 900], [2500, 900], [700, 650], [2100, 1150]]) {
      W.abox.push({ x, y, active: true, t: 0 });
    }
    initGame(W);
  }
  // lo que quedó tirado en este mapa en una ronda anterior del torneo sigue ahí
  // (ya armado: no es de nadie, así que le pega a cualquiera)
  W.restosKey = kind + ':' + idx;
  const R = g.restos && g.restos[W.restosKey];
  if (R) {
    for (const m of R.mines) W.mines.push(Object.assign({}, m, { id: ++g.oid, owner: null, arm: 0, ownArm: 0 }));
    for (const o of R.oils) W.oils.push(Object.assign({}, o, { id: ++g.oid, owner: null, ownT: 0 }));
    for (const b of R.barriers) W.barriers.push(Object.assign({}, b, { id: ++g.oid, owner: null, ownT: 0 }));
  }
  return W;
}

// ------------------------------------------------------------------ combate
function vibrate(g, p, pattern) { if (p && p.kind === 'human') ev(g, { e: 'vib', id: p.id, p: pattern }); }

function hit(g, W, c, kind, sx, sy) {
  if (!c.alive || c.invuln > 0) return false;
  if (kind === 'oil' && c.oilImm > 0) return false;
  if (c.shield > 0) {
    c.shield = 0; c.invuln = 0.35;
    ev(g, { e: 'block', x: r1(c.x), y: r1(c.y) });
    return false;
  }
  // Nada de trompo armado: el golpe es un empujón aplicado donde pega, y lo que
  // gira sale de ahí (un golpe de lleno atrás empuja derecho; uno en una punta
  // te cruza). Los controles nunca se cortan: se puede contravolantear.
  if (kind === 'oil') {
    // el aceite no gira el auto: le saca el agarre un rato (si ibas doblando o
    // frenando, la cola se va sola)
    c.oilT = OIL_T; c.oilImm = 1.4; c.invuln = 0.2;
    ev(g, { e: 'sfx', s: 'slip' });
    vibrate(g, c.p, 120);
  } else {
    c.spin = kind === 'wave' ? GOLPE_T * 0.7 : GOLPE_T; c.invuln = 0.9; c.hitFlash = 0.5;
    empujon(c, sx, sy, kind === 'wave' ? 260 : 300);
    vibrate(g, c.p, [90, 40, 180]);
    if (W.game === 'battle') damage(g, W, c, 1);
    if (W.game === 'corona' && W.crown.holder === c) dropCrown(g, W);         // y la corona sale volando
  }
  return true;
}
// el auto como una caja (CAJA_L × CAJA_W, masa 1): el impulso J entra por el
// punto de la carrocería más cercano a donde vino el golpe, apuntando al centro;
// cambia la velocidad (J) y el giro (r × J / I)
const CAJA_L = 24, CAJA_W = 11, CAJA_I = ((2 * CAJA_L) ** 2 + (2 * CAJA_W) ** 2) / 12;
const GOLPE_T = 0.3, OIL_T = 1.0;
function empujon(c, sx, sy, J, queda = 0.35) {
  if (sx == null) { sx = c.x - Math.cos(c.a) * 30; sy = c.y - Math.sin(c.a) * 30; }
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  // dónde está la fuente, en ejes del auto (x adelante, y al costado)
  const wx = sx - c.x, wy = sy - c.y, lx = wx * ca + wy * sa, ly = -wx * sa + wy * ca;
  // el punto de la carrocería más cercano a la fuente (si está adentro, el borde más cercano)
  let rx = clamp(lx, -CAJA_L, CAJA_L), ry = clamp(ly, -CAJA_W, CAJA_W);
  if (Math.abs(lx) <= CAJA_L && Math.abs(ly) <= CAJA_W) {
    if (CAJA_L - Math.abs(lx) < CAJA_W - Math.abs(ly)) rx = Math.sign(lx || 1) * CAJA_L; else ry = Math.sign(ly || 1) * CAJA_W;
  }
  // la dirección: desde la fuente hacia el centro del auto
  let jx = -lx, jy = -ly; const d = Math.hypot(jx, jy) || 1; jx = (jx / d) * J; jy = (jy / d) * J;
  // (la mayor parte de lo que traía se pierde en el golpe)
  c.vx = c.vx * queda + jx * ca - jy * sa; c.vy = c.vy * queda + jx * sa + jy * ca;
  c.av = clamp(c.av + (rx * jy - ry * jx) / CAJA_I, -11, 11);
}
// La explosión de una mina: una onda expansiva. Al que la pisó lo levanta (las
// gomas quedan en el aire: pierde casi todo lo que traía y sale cruzado, girando
// para el lado que le pegó la onda) y a los de alrededor los empuja para afuera,
// más cuanto más cerca, con un golpe de costado si les pega en una punta.
const MINA_R = 230;
function explotar(g, W, x, y, z, pisa) {
  ev(g, { e: 'wave', x: r1(x), y: r1(y), mina: 1 });
  for (const o of W.cars) {
    if (!o.alive || o.air > 0 || Math.abs((o.z || 0) - (z || 0)) > 40) continue;
    const dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy);
    if (o !== pisa && d > MINA_R) continue;
    if (o === pisa) {
      if (!hit(g, W, o, 'mine', x, y)) continue;
      // (la onda sale de abajo del auto: lo despide para un costado y lo hace trompear)
      const ca = Math.cos(o.a), sa = Math.sin(o.a);
      const lx = dx * ca + dy * sa, ly = -dx * sa + dy * ca;
      const lado = Math.abs(ly) > 2 ? Math.sign(ly) : (Math.random() < 0.5 ? -1 : 1);
      o.vx = o.vx * 0.2 + (-sa * lado) * 330 + ca * Math.sign(lx || 1) * 90;
      o.vy = o.vy * 0.2 + (ca * lado) * 330 + sa * Math.sign(lx || 1) * 90;
      o.av = clamp(o.av + lado * (lx >= 0 ? -1 : 1) * rand(7, 10), -11, 11);
      o.spin = GOLPE_T * 2;          // un rato largo con las gomas sueltas
    } else {
      const k = 1 - d / MINA_R;
      if (d < MINA_R * 0.45) { hit(g, W, o, 'wave', x, y); continue; }
      if (o.shield > 0) continue;
      empujon(o, x, y, 120 + 260 * k, 0.85);
    }
  }
}
// El estallido de la bola de hielo: todos los que están en el área (también el
// que la tiró, si está ahí) quedan congelados HIELO_T segundos. El escudo lo para.
const HIELO_R = 175, HIELO_T = 2.4;
function congelar(g, W, m) {
  ev(g, { e: 'hielo', x: r1(m.x), y: r1(m.y), r: HIELO_R });
  for (const c of W.cars) {
    if (!c.alive || c.air > 0 || Math.abs(c.z - (m.z || 0)) > 40) continue;
    if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 > (HIELO_R + CAR_R) ** 2) continue;
    if (c.shield > 0) { c.shield = 0; c.invuln = 0.35; ev(g, { e: 'block', x: r1(c.x), y: r1(c.y) }); continue; }
    c.frz = HIELO_T; c.spin = 0; c.oilT = 0;
    vibrate(g, c.p, [60, 40, 160]);
  }
}
function damage(g, W, c, n) {
  c.hp -= n; c.hitFlash = 0.5;
  if (c.hp <= 0) eliminate(g, W, c, 'destroyed');
}
const MOTIVOS = {
  camera: 'quedó atrás', pozo: 'se tragó el pozo', agua: 'se fue al agua', vacio: 'se cayó al vacío',
  barranco: 'se cayó al barranco', lava: 'se derritió en la lava', hielo: 'se hundió en el agua helada',
  puente: 'se cayó del puente', barro: 'se hundió en el barro', arena: 'se lo tragó la arena', obra: 'se cayó en la obra',
  plataforma: 'se cayó de la plataforma', bomba: 'explotó con la bomba', tren: 'lo arrolló el tren', refugio: 'no llegó a una plataforma y se lo tragó la lava', lavaRef: 'lo tiraron de la plataforma a la lava',
};
function eliminate(g, W, c, why) {
  if (!c.alive || W.over) return;
  if (W.cars.filter((x) => x.alive).length <= 1) { c.hp = Math.max(c.hp, 1); return; } // el último nunca muere
  c.alive = false; c.frz = 0; c.item = null; c.roll = 0; c.anti = null; c.inv = c.mud = c.chk = c.fog = c.smk = c.esp = 0;
  W.elimOrder.push(c);
  ev(g, { e: 'elim', id: c.p.id, x: r1(c.x), y: r1(c.y), c: c.color, h: c.z < -60 ? 1 : 0 });
  ev(g, { e: 'toast', text: `${c.name} ${MOTIVOS[why] || 'explotó'}`, c: c.color });
  vibrate(g, c.p, [220, 80, 320]);
}

function rollItem(W, c) {
  let w;
  const set = W.game && GAMES[W.game] && GAMES[W.game].items;
  if (set) return set[Math.floor(Math.random() * set.length)];   // cada minijuego tiene los suyos
  if (W.arena) w = { missile: 4, mine: 3, oil: 2, shield: 2, wave: 3, turbo: 2, grapple: 2, barrier: 2, smoke: 2, swap: 1, bumper: 3, hielo: 3 };
  else {
    const alive = W.cars.filter((x) => x.alive).sort((a, b) => b.prog - a.prog);
    const rank = alive.indexOf(c), n = alive.length;
    // la barrera, el humo y el rebote son para defenderse: le tocan más al que va adelante;
    // el intercambio y el gancho son para remontar: le tocan a los de atrás
    if (rank === 0) w = { mine: 3, oil: 3, shield: 3, wave: 1, turbo: 1, missile: 1, barrier: 3, smoke: 3, bumper: 3 };
    else if (rank < n / 2) w = { turbo: 3, missile: 3, mine: 2, oil: 2, shield: 1, wave: 2, grapple: 2, barrier: 2, smoke: 2, bumper: 1, swap: 1, hielo: 3 };
    else w = { turbo: 4, missile: 3, wave: 2, shield: 1, grapple: 4, smoke: 1, swap: 3, hielo: 3 };
  }
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [k, v] of Object.entries(w)) { r -= v; if (r <= 0) return k; }
  return 'turbo';
}

function chooseMissileTarget(W, c) {
  let best = null, bestScore = Infinity;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  for (const o of W.cars) {
    if (o === c || !o.alive) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d > 1500) continue;
    const cos = (dx * fx + dy * fy) / (d || 1);
    let score;
    if (!W.arena) {
      const ahead = o.prog - c.prog;
      if (ahead <= 0 && cos < 0.5) continue;
      score = ahead > 0 ? ahead : d + 800;
    } else {
      if (cos < 0.2) continue;
      score = d * (1.6 - cos);
    }
    if (score < bestScore) { bestScore = score; best = o; }
  }
  return best;
}

// El gancho es para remontar, no para escapar: en pista se cuelga del auto más
// adelantado al que llegue la soga, así el que viene último pega el salto grande.
const HOOK_RANGE = 1500, HOOK_MIN = 220;   // más cerca que eso no vale la pena engancharse
function chooseHookTarget(W, c) {
  let best = null, score = -Infinity;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  for (const o of W.cars) {
    if (o === c || !o.alive) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d < HOOK_MIN || d > HOOK_RANGE) continue;
    if (!W.arena) {
      const ahead = o.prog - c.prog;
      if (ahead <= 30) continue;             // tiene que ir adelante de verdad
      if (ahead > score) { score = ahead; best = o; }
    } else {
      const cos = (dx * fx + dy * fy) / (d || 1);
      if (cos < 0.35 || -d < score) continue; // en la arena, el más cercano de frente
      score = -d; best = o;
    }
  }
  return best;
}

// A quién se le roba el lugar: en la pista, al que va justo adelante (cerca);
// en la arena, al más cercano que tengas de frente.
function swapTarget(W, c) {
  let best = null, bs = Infinity;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  for (const o of W.cars) {
    if (o === c || !o.alive || o.air > 0) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d > 1400) continue;
    if (!W.arena) { const ahead = o.prog - c.prog; if (ahead > 30 && ahead < bs) { bs = ahead; best = o; } }
    else if ((dx * fx + dy * fy) / (d || 1) > 0.3 && d < bs) { bs = d; best = o; }
  }
  return best;
}

function rollAnti() {
  const ks = Object.keys(ANTIS);
  return ks[Math.floor(Math.random() * ks.length)];
}

// El anti-poder le pega a todos los demás a la vez; el que tiene escudo lo para.
function useAnti(g, W, c) {
  const a = c.anti;
  if (!a || !c.alive || c.spin > 0) return;
  const otros = W.cars.filter((o) => o !== c && o.alive);
  if (!otros.length) return;                       // solo en la pista: no lo gasta
  c.anti = null;
  const def = ANTIS[a];
  // con el espejo puesto, lo que tirás te rebota a vos (y el espejo se rompe)
  const rebota = c.esp > 0;
  if (rebota) c.esp = 0;
  let pegados = 0;
  for (const t of rebota ? [c] : otros) {
    if (t.shield > 0) {
      t.shield = 0; t.invuln = 0.35;
      ev(g, { e: 'block', x: r1(t.x), y: r1(t.y) });
      continue;
    }
    if (a === 'invert') t.inv = def.time;
    else if (a === 'mud') t.mud = def.time;
    else if (a === 'fog') t.fog = def.time;
    else if (a === 'espejo') t.esp = def.time;
    else t.chk = def.time;
    ev(g, { e: 'anti', id: t.p.id, k: a, x: r1(t.x), y: r1(t.y) });
    vibrate(g, t.p, [70, 50, 70, 50, 200]);
    pegados++;
  }
  ev(g, { e: 'sfx', s: def.sfx });
  ev(g, { e: 'usa', k: 'anti', x: r1(c.x), y: r1(c.y) });
  ev(g, { e: 'toast', text: rebota ? (pegados ? `🪞 A ${c.name} le rebotó ${def.name} en el espejo` : `🪞 A ${c.name} le rebotó ${def.name}, pero tenía escudo`)
    : pegados ? `${c.name} ${def.desc} a todos` : `${c.name} tiró ${def.name} pero todos tenían escudo`, c: c.color });
  vibrate(g, c.p, 40);
}

function useItem(g, W, c) {
  const it = c.item;
  if (!it || !c.alive || c.spin > 0) return;
  c.item = null; c.heldT = 0;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  // dónde se usó (para el estallido de luz; la onda y el intercambio tienen el suyo)
  if (it !== 'wave' && it !== 'swap') ev(g, { e: 'usa', k: it, x: r1(c.x), y: r1(c.y) });
  switch (it) {
    case 'turbo':
      c.turbo = 1.35; ev(g, { e: 'sfx', s: 'turbo' }); break;
    case 'missile': {
      const sp = Math.max(980, Math.hypot(c.vx, c.vy) + 520);
      W.missiles.push({ id: ++g.oid, x: c.x + fx * 34, y: c.y + fy * 34, a: c.a, v: sp, owner: c, target: chooseMissileTarget(W, c), life: 2.8, age: 0, seg: c.seg, z: c.z });
      ev(g, { e: 'sfx', s: 'missile' }); break;
    }
    case 'hielo': {
      // la bola de hielo sale derecho para adelante (no busca a nadie) y revienta
      // al tocar a alguien, una pared o a los ~900 de recorrido
      const sp = Math.max(900, Math.hypot(c.vx, c.vy) + 430);
      const T = W.map, lat = W.arena ? 0 : (c.x - T.xs[c.seg]) * -T.ty[c.seg] + (c.y - T.ys[c.seg]) * T.tx[c.seg];
      W.hielos.push({ id: ++g.oid, x: c.x + fx * 34, y: c.y + fy * 34, a: c.a, v: sp, owner: c, life: 900 / sp, age: 0, seg: c.seg, z: c.z, lat: clamp(lat, -ROAD, ROAD) });
      ev(g, { e: 'sfx', s: 'missile' }); break;
    }
    case 'mine':
      // (lo que se deja tirado no se va solo: queda todo el torneo, hasta que alguien lo pisa)
      W.mines.push({ id: ++g.oid, x: c.x - fx * 38, y: c.y - fy * 38, owner: c, arm: 0.2, ownArm: 0.9, life: Infinity, z: c.z });
      ev(g, { e: 'sfx', s: 'mine' }); break;
    case 'oil':
      W.oils.push({ id: ++g.oid, x: c.x - fx * 46, y: c.y - fy * 46, r: 48, life: Infinity, owner: c, ownT: 0.8, z: c.z });
      ev(g, { e: 'sfx', s: 'oil' }); break;
    case 'shield':
      c.shield = 6; ev(g, { e: 'sfx', s: 'shield' }); break;
    case 'barrier': {
      // una valla atrás, donde estaba el auto, cruzada a la dirección del auto
      // (perpendicular a hacia dónde iba: tapa justo la línea que trae el de atrás)
      const bx = c.x - fx * 80, by = c.y - fy * 80, ba = c.a + Math.PI / 2;
      W.barriers.push({ id: ++g.oid, x: bx, y: by, a: ba, hl: 72, hw: 13, life: Infinity, owner: c, ownT: 0.8, z: c.z });
      ev(g, { e: 'sfx', s: 'barrier' }); break;
    }
    case 'smoke':
      W.smokes.push({ id: ++g.oid, x: c.x - fx * 70, y: c.y - fy * 70, r: 125, life: 6, owner: c, ownT: 1.2, z: c.z });
      ev(g, { e: 'sfx', s: 'smoke' }); break;
    case 'swap': {
      // cambiás de lugar con el que va justo adelante (en la arena, el más cercano de frente)
      const t = swapTarget(W, c);
      if (!t || t.shield > 0) {
        if (t) { t.shield = 0; t.invuln = 0.35; ev(g, { e: 'block', x: r1(t.x), y: r1(t.y) }); }
        else c.turbo = Math.max(c.turbo, 0.8);
        break;
      }
      const ax = c.x, ay = c.y, aa = c.a, avx = c.vx, avy = c.vy;
      const campos = ['seg', 's', 'prog', 'z'];
      const guardo = campos.map((k) => c[k]);
      c.x = t.x; c.y = t.y; c.a = t.a; c.vx = t.vx; c.vy = t.vy;
      campos.forEach((k) => { c[k] = t[k]; });
      t.x = ax; t.y = ay; t.a = aa; t.vx = avx; t.vy = avy;
      campos.forEach((k, i) => { t[k] = guardo[i]; });
      c.invuln = t.invuln = 0.6;
      ev(g, { e: 'swap', ax: r1(ax), ay: r1(ay), bx: r1(c.x), by: r1(c.y) });
      ev(g, { e: 'sfx', s: 'swap' });
      ev(g, { e: 'toast', text: `🔀 ${c.name} cambió de lugar con ${t.name}`, c: c.color });
      vibrate(g, t.p, [60, 40, 120]);
      break;
    }
    case 'chain': {
      // te encadenás al auto más cercano: una soga elástica que tira de los dos
      let t = null, bd = 520;
      for (const o of W.cars) { if (o === c || !o.alive) continue; const d = Math.hypot(o.x - c.x, o.y - c.y); if (d < bd && Math.abs(o.z - c.z) < 40) { bd = d; t = o; } }
      if (!t) { c.turbo = Math.max(c.turbo, 0.8); break; }
      if (t.shield > 0) { t.shield = 0; t.invuln = 0.35; ev(g, { e: 'block', x: r1(t.x), y: r1(t.y) }); break; }
      W.chains.push({ id: ++g.oid, a: c, b: t, life: 5, len: Math.max(150, bd) });
      ev(g, { e: 'sfx', s: 'chain' });
      ev(g, { e: 'toast', text: `⛓️ ${c.name} se encadenó a ${t.name}`, c: c.color });
      vibrate(g, t.p, [40, 30, 40]);
      break;
    }
    case 'magnet':
      c.magnet = 3; ev(g, { e: 'sfx', s: 'magnet' }); break;
    case 'bumper':
      c.bumper = 6; ev(g, { e: 'sfx', s: 'bumper' }); break;
    case 'grapple': {
      const t = chooseHookTarget(W, c);
      if (!t) {                                    // nadie adelante: al menos un empujón
        c.turbo = Math.max(c.turbo, 1);
        ev(g, { e: 'sfx', s: 'grappleMiss' });
        ev(g, { e: 'toast', text: `${c.name} tiró el gancho al aire`, c: c.color });
        break;
      }
      W.hooks.push({ id: ++g.oid, owner: c, target: t, t: 0, life: 2, hit: false });
      ev(g, { e: 'sfx', s: 'grapple' });
      ev(g, { e: 'toast', text: `${c.name} se enganchó a ${t.name}`, c: c.color });
      break;
    }
    case 'wave': {
      W.waves.push({ x: c.x, y: c.y });
      ev(g, { e: 'wave', x: r1(c.x), y: r1(c.y) });
      for (const o of W.cars) {
        if (o === c || !o.alive) continue;
        const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy) || 1;
        if (d > WAVE_R || Math.abs(o.z - c.z) > 40) continue;   // la onda no pasa de un piso al otro
        const f = 240 + 460 * (1 - d / WAVE_R);
        if (o.shield > 0 && d < WAVE_HIT) { hit(g, W, o, 'wave', c.x, c.y); continue; }
        o.vx += (dx / d) * f; o.vy += (dy / d) * f;
        if (d < WAVE_HIT) hit(g, W, o, 'wave', c.x, c.y);
      }
      break;
    }
  }
}

// ------------------------------------------------------------------ física
// Modelo de bicicleta con fuerzas de neumático: el auto no gira porque sí, gira
// porque las gomas empujan. Tiene inercia de giro propia, ángulos de deriva,
// transferencia de peso y círculo de fricción, así que sobrevira, subvira,
// se cruza si entrás pasado y se endereza con contravolante.
const MAX_STEER = 0.52;        // ángulo máximo de las ruedas (rad)
const A_F = 21, A_R = 21;      // distancia del centro a cada eje
const YAW_I = 300;             // inercia de guiñada
const GRIP = 1150;              // aceleración lateral máxima con carga completa
const MU_F = 1.0, MU_R = 1.08; // el tren trasero agarra un toque más: subviraje suave
const SLIP_F = 0.16, SLIP_R = 0.18; // deriva a la que satura cada eje
const LOAD_K = 0.00045;        // transferencia de peso al acelerar y frenar
const YAW_DAMP = 0.7;          // rozamiento de guiñada
// Volante progresivo: un toque corrige apenas y mantenerlo dobla cada vez más.
// Si lo seguís manteniendo, la cola se suelta de a poco y el auto derrapa.
const STEER_MIN = 0.36;        // lo que gira la rueda con un toque
const STEER_RAMP = 0.45;       // segundos hasta tener el volante a fondo
const DRIFT_START = 0.35;      // mantenido más que esto, empieza el derrape
const DRIFT_RAMP = 0.8;        // y tarda esto en llegar al máximo
const REAR_STABLE = 1.2;       // sin derrape la cola agarra de más: el auto va firme
const REAR_DRIFT = 0.62;       // lo que pierde la cola con el derrape a fondo
const BOT_DRIFT = 0.45;        // los bots no se tiran de cola del todo

function stepCar(g, W, c, dt) {
  if (c.air > 0) { stepAir(g, c, dt); return; }
  // congelado (la bola de hielo): sigue derecho a la velocidad que traía, sin
  // volante, sin acelerador y sin freno; los choques y las paredes sí lo desvían
  if (c.frz > 0) {
    c.frz -= dt; c.av = 0; c.steer = 0; c.drift = 0; c.hold = 0;
    if (W.wind) { c.vx += W.wind.x * dt; c.vy += W.wind.y * dt; }
    c.x += c.vx * dt; c.y += c.vy * dt;
    c.skid = false; c.brake = false;
    tickTimers(g, c, dt);
    return;
  }
  const inp = c.p.input;
  let L = !!inp.l, R = !!inp.r, brake = !!inp.b;
  if (c.inv > 0) { const t = L; L = R; R = t; }   // anti-poder: izquierda va a la derecha
  // izquierda y derecha a la vez: frena del todo hasta quedar parado (para atrás sólo afloja)
  let parar = false;
  if (L && R) { brake = parar = true; L = R = false; }
  // (golpeado: las gomas se despegan un instante —agarran menos— pero el volante,
  // el acelerador y el freno siguen andando; en el aceite, casi no agarran)
  const golpe = c.spin > 0, aceite = c.oilT > 0;
  if (golpe) c.spin -= dt;
  if (aceite) c.oilT -= dt;
  const dirIn = (R ? 1 : 0) - (L ? 1 : 0);
  if (dirIn !== 0 && dirIn === c.steerDir) c.hold += dt;
  else { c.hold = dirIn ? dt : 0; c.steerDir = dirIn; }
  // el derrape crece mientras mantenés y se va despacio al soltar, así da
  // tiempo a contravolantear con el auto todavía cruzado
  // (en el hielo el bot no se anima: con tan poco agarre no lo sabría sacar)
  const driftCap = c.bot ? BOT_DRIFT * clamp((W.grip * c.surf * (1 - 0.32 * W.frost) - 0.6) / 0.3, 0, 1) : 1;
  if (dirIn && c.hold > DRIFT_START) c.drift = Math.min(driftCap, c.drift + dt / DRIFT_RAMP);
  else c.drift = Math.max(0, c.drift - dt * (dirIn ? 1.1 : 2.2));
  // (el bot no mantiene apretado: dobla lo que le hace falta, como con un volante)
  const ramp = c.bot ? c.bot.mag : STEER_MIN + (1 - STEER_MIN) * smooth01(c.hold / STEER_RAMP);
  const mag = c.drift > 0.25 ? 1 : ramp;
  const tgt = dirIn * mag;
  c.steer += clamp(tgt - c.steer, -dt * 8, dt * 8);

  const fx = Math.cos(c.a), fy = Math.sin(c.a), rx = -fy, ry = fx;
  let vLon = c.vx * fx + c.vy * fy;
  let vLat = c.vx * rx + c.vy * ry;
  const speed = Math.hypot(vLon, vLat);

  // --- motor y frenos (el auto acelera solo)
  let max = MAX_SPEED * c.speedMul;
  if (W.arena) max *= 0.78;
  if (c.offroad) max *= 0.72 - 0.2 * W.rain;      // fuera de la calle se va más lento (con lluvia es barro)
  max *= c.surfMax;                               // barro, arena, nieve
  if (c.chk > 0) max *= 0.6;                      // anti-poder: motor ahogado
  if (W.potato === c) max *= 1.12;                // con la bomba encima se anda un poco más rápido
  if (!W.arena && W.leader && W.leader.alive) {
    if (c !== W.leader) max *= 1 + RUBBER * clamp((W.leader.prog - c.prog) / RUBBER_D, 0, 1);
    else max *= 1 - RUBBER_LEAD * clamp((W.lead2 || 0) / RUBBER_D, 0, 1);
  }
  // rebufo: pegado atrás de otro auto que va para el mismo lado, el aire te lleva
  if (!W.arena || W.game === 'battle') {
    let rebufo = false;
    for (const o of W.cars) {
      if (o === c || !o.alive || o.air > 0) continue;
      const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
      if (d < 45 || d > DRAFT_D) continue;
      const cf = Math.cos(c.a), sf = Math.sin(c.a);
      if ((dx * cf + dy * sf) / d > 0.95 && Math.cos(o.a - c.a) > 0.85) { rebufo = true; break; }
    }
    c.draft = rebufo ? Math.min(1, c.draft + dt * 2.5) : Math.max(0, c.draft - dt * 1.5);
    max *= 1 + DRAFT_K * c.draft;
  }
  if (W.crown && W.crown.holder === c) max *= 0.93;   // la corona pesa: así lo pueden alcanzar
  if (W.kickoff > 0) max = 0;                     // saque del medio: todos quietos un momento
  if (c.bot && c.bot.stop) max = 0;               // el bot espera el tren o la barrera
  if (c.turbo > 0) { max *= 1.32; c.turbo -= dt; }   // turbo: un envión, no un cohete
  const patin = W.trait === 'patin';               // en el lago el freno casi no agarra
  if (brake) max *= patin ? 0.55 : 0.3;
  // arriba de la plataforma con lava, frenando se clava: hay que aguantar los empujones
  if (brake && W.game === 'refugio' && W.ref.lava) max = 0;
  if (parar) max = 0;
  let aLon;
  // (el empuje cae a medida que se acerca al tope: arranca con fuerza pero los
  // últimos km/h cuestan; de 0 al tope tarda ≈2 s en vez de ≈1)
  if (vLon < max) aLon = ACCEL * (1 - ACCEL_CAIDA * clamp(vLon / Math.max(1, max), 0, 1)) * (c.turbo > 0 ? 1.8 : 1);
  else aLon = -(brake ? (patin ? 480 : 1100) : 420);

  // --- carga sobre cada eje: frenar carga el tren delantero, acelerar el trasero
  const Fzf = clamp(0.5 - aLon * LOAD_K, 0.2, 0.8);
  const Fzr = 1 - Fzf;

  // --- neumáticos
  const mu = W.grip * c.surf * (c.offroad ? 0.75 : 1)
    * (1 - 0.3 * W.rain)                          // calle mojada (en el aguacero, mucho)
    * (1 - 0.32 * W.frost)                        // la escarcha que va creciendo
    * (golpe ? 0.55 : 1) * (aceite ? 0.32 : 1);
  const steerAng = c.steer * MAX_STEER * clamp(1 - speed / 1500, 0.45, 1);
  const vRef = Math.max(70, Math.abs(vLon));
  const dir = vLon < -20 ? -1 : 1;
  const slipF = Math.atan2(vLat + c.av * A_F, vRef) - steerAng * dir;
  const slipR = Math.atan2(vLat - c.av * A_R, vRef);
  // el círculo de fricción: lo que gasta el motor o el freno no está para doblar
  const grab = Math.sqrt(Math.max(0, 1 - Math.min(1, (Math.abs(aLon) / (mu * GRIP * 1.45)) ** 2)));
  // casi parado las gomas no empujan: no se puede pivotear en el lugar
  const roll = clamp(speed / 110, 0, 1);
  // (empujado de costado por una punta: esas gomas patinan)
  if (c.pushT > 0) c.pushT -= dt; else c.pushK = Math.max(0, (c.pushK || 0) - dt * 3);
  const suelta = c.pushT > 0 ? c.pushK : 0;
  const capF = MU_F * mu * GRIP * Fzf * grab * roll * (c.pushEnd > 0 ? 1 - 0.7 * suelta : 1);
  const rearK = REAR_STABLE - REAR_DRIFT * c.drift;
  const capR = MU_R * rearK * mu * GRIP * Fzr * grab * roll * (c.pushEnd < 0 ? 1 - 0.75 * suelta : 1);
  const Fyf = clamp(-slipF / SLIP_F, -1, 1) * capF;
  const Fyr = clamp(-slipR / SLIP_R, -1, 1) * capR;

  // --- integración en ejes del auto
  const cosS = Math.cos(steerAng);
  c.av += ((A_F * Fyf * cosS - A_R * Fyr) / YAW_I) * dt;
  // sin derrape el auto se endereza solo con más ganas
  c.av -= c.av * (golpe ? YAW_DAMP * 0.5 : YAW_DAMP * (1.5 - 0.8 * c.drift)) * (1 - 0.75 * suelta) * dt;
  c.av = clamp(c.av, -11, 11);
  const aLat = Fyf * cosS + Fyr;
  vLon += (aLon + vLat * c.av) * dt;
  vLat += (aLat - vLon * c.av) * dt;
  vLat *= Math.exp(-0.6 * dt);           // rozamiento lateral de rodadura
  c.a = angNorm(c.a + c.av * dt);

  c.vx = Math.cos(c.a) * vLon + -Math.sin(c.a) * vLat;
  c.vy = Math.sin(c.a) * vLon + Math.cos(c.a) * vLat;
  if (W.wind) { c.vx += W.wind.x * dt; c.vy += W.wind.y * dt; }   // la ráfaga te empuja de costado
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.skid = Math.abs(slipR) > 0.22 || Math.abs(slipF) > 0.3 || (brake && vLon > 220) || golpe || aceite;
  c.brake = brake;

  tickTimers(g, c, dt);
}

function tickTimers(g, c, dt) {
  c.shield = Math.max(0, c.shield - dt);
  c.invuln = Math.max(0, c.invuln - dt);
  c.oilImm = Math.max(0, c.oilImm - dt);
  c.inv = Math.max(0, c.inv - dt);
  c.mud = Math.max(0, c.mud - dt);
  c.chk = Math.max(0, c.chk - dt);
  c.fog = Math.max(0, c.fog - dt);
  c.esp = Math.max(0, c.esp - dt);
  if (c.crestaT > 0) c.crestaT -= dt;
  c.smk = Math.max(0, c.smk - dt);
  c.magnet = Math.max(0, c.magnet - dt);
  c.bumper = Math.max(0, c.bumper - dt);
  c.hitFlash = Math.max(0, c.hitFlash - dt);
  c.fxT = Math.max(0, c.fxT - dt);
  if (c.item) c.heldT += dt;
  if (c.roll > 0) { c.roll -= dt; if (c.roll <= 0) { c.item = c.rollItem; c.rollItem = null; vibrate(g, c.p, 40); } }
}

// El vuelo de verdad (rampas, el levadizo): sale con una velocidad para arriba,
// la gravedad (baja) lo va frenando y aterriza cuando toca el piso que tiene abajo.
const AIR_G = 400;          // la gravedad en el aire (con la velocidad tope, los saltos llegan igual de lejos)
const RAMP_KICK = 0.55;     // cuánto para arriba sale de la rampa (por unidad de velocidad)
function lanzar(g, c, z0, vz, f) {
  c.airBal = true; c.air = 99; c.airTot = 99; c.z = z0; c.vz = vz; c.airF = f || null;
  c.spin = 0; c.zBase = 0;
  ev(g, { e: 'sfx', s: 'jump' });
  ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 50);
}
// la altura del piso debajo del que vuela (la bajada del otro lado, las hojas)
function sueloVuelo(g, c) {
  const W = g.world, T = W && W.map, f = c.airF;
  if (!T || !f) return 0;
  if (f.t === 'water' && f.land) { const d = spanAt(T, c.s, f.land); if (d >= 0) return RAMP_H * Math.pow(1 - d / f.land.len, 1.3); }
  if (f.t === 'levadizo') {
    const d = spanAt(T, c.s, f);
    if (d >= 0) {
      const lv = levadizoAt(f, W.time - W.raceStart), tg = Math.tan(lv.a * LEV_ANG);
      if (d < lv.tip) return d * tg;
      if (f.len - d < lv.tip) return (f.len - d) * tg;
    }
  }
  return 0;
}

// Mientras vuela no hay gomas: conserva la velocidad y describe una parábola.
function stepAir(g, c, dt) {
  if (!c.airBal) c.air -= dt;
  // un poco de control en el aire: el volante gira el auto (y lleva de a poco la
  // trayectoria para ese lado) y el freno corta algo de envión
  const inp = c.p.input || {};
  let dirIn = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
  if (c.inv > 0) dirIn = -dirIn;
  if (inp.l && inp.r) dirIn = 0;
  if (dirIn) {
    c.av += (dirIn * AIR_GIRO - c.av) * Math.min(1, dt * 4);
    const rot = dirIn * AIR_CURVA * dt, co = Math.cos(rot), si = Math.sin(rot);
    const vx = c.vx * co - c.vy * si; c.vy = c.vx * si + c.vy * co; c.vx = vx;
  } else c.av *= Math.exp(-1.6 * dt);
  if (inp.b && !(inp.l && inp.r)) { c.vx *= Math.exp(-0.35 * dt); c.vy *= Math.exp(-0.35 * dt); }
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.a = angNorm(c.a + c.av * dt);
  c.steer += clamp(dirIn * 0.6 - c.steer, -dt * 6, dt * 6);
  c.hold = 0; c.steerDir = 0; c.drift = Math.max(0, c.drift - dt * 2);
  c.turbo = Math.max(0, c.turbo - dt);
  c.offroad = false; c.skid = false; c.brake = false;
  let piso = 0;
  if (c.airBal) {
    c.vz -= AIR_G * dt; c.z += c.vz * dt;
    piso = sueloVuelo(g, c);
    if (c.vz < 0 && c.z <= piso) c.air = 0;
  } else {
    const t = clamp(1 - c.air / (c.airTot || 1), 0, 1);
    // (si despegó desde arriba de algo, esa altura se va perdiendo en el vuelo)
    c.z = (c.zBase || 0) * (1 - t) + 4 * (c.jumpH || JUMP_H) * t * (1 - t);
  }
  if (c.air <= 0) {
    c.air = 0; c.z = piso; c.zBase = 0; c.av *= 0.5; c.airBal = false; c.vz = 0;
    ev(g, { e: 'land', x: r1(c.x), y: r1(c.y) });
    vibrate(g, c.p, 30);
  }
  tickTimers(g, c, dt);
}

// La cresta de una loma del camino: pasada muy rápido, el piso "se va" y el auto
// vuela un poco (más rápido / más cerrada la cresta, más lejos).
// v² · curvatura tiene que pasar de CRESTA_G: a fondo, sólo en las lomas filosas.
const CRESTA_G = 150;
function volarCresta(g, c, ex) {
  c.airTot = clamp((0.28 + ex * 0.0035) * AIR_LARGO, 0.3, 1.05);
  c.air = c.airTot;
  c.jumpH = clamp(16 + ex * 0.2, 16, 80);
  c.z = 1; c.spin = 0; c.airBal = false; c.crestaT = c.airTot + 0.8;     // (que no vuelva a despegar al caer en la misma loma)
  ev(g, { e: 'sfx', s: ex > 60 ? 'jump' : 'hop' });
  if (ex > 60) ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 40);
}

const LOMA_H = 34;
// Menos gravedad: el mismo salto dura más (y llega más lejos) sin subir tanto más.
const AIR_LARGO = 1.4;     // cuánto más dura cada vuelo
const AIR_GIRO = 2.6;      // lo que gira el auto en el aire con el volante a fondo (rad/s)
const AIR_CURVA = 0.45;    // lo que se tuerce la trayectoria (rad/s)
function launch(g, c, speed, largo, alto, tmin) {
  c.airTot = clamp(((largo + 110) / speed) * AIR_LARGO, tmin || 0.55, 1.9);
  if (tmin) c.airTot = Math.min(c.airTot, 0.44);   // la loma es un saltito, no un vuelo
  c.air = c.airTot;
  c.jumpH = (alto || JUMP_H) * (tmin ? 1 : 1.2);
  c.z = 1; c.spin = 0; c.zBase = 0; c.airBal = false;
  if (tmin) { ev(g, { e: 'sfx', s: 'hop' }); return; }   // la loma: un saltito, sin tanto ruido
  ev(g, { e: 'sfx', s: 'jump' });
  ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 50);
}

// Se cayó al agua, a un pozo o al vacío. k: 0 vacío, 1 agua, 2 lava, 3 barro
// fondo: a qué altura está el piso donde se estrella (sin fondo: un vacío hondo)
function fallOut(g, W, c, why, k, fondo) {
  if (!c.alive || c.cae > 0) return;
  // un precipicio: el auto sigue de largo, cae, y recién al tocar el fondo se destruye
  if (!k && !W.arena && W.cars.filter((x) => x.alive).length > 1) {
    c.cae = 1e-3; c.caeWhy = why; c.caeZ = c.z || 0; c.caeFin = fondo;
    c.caeA0 = (W.map.alt ? W.map.alt[c.seg] : 0) + elevAt(W.map, c.s);   // de qué altura se tiró
    c.vx *= 0.8; c.vy *= 0.8; c.turbo = 0; c.air = 0; c.airBal = false; c.spin = 0;
    c.av = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 2);
    ev(g, { e: 'sfx', s: 'fall' });
    vibrate(g, c.p, 80);
    return;
  }
  ev(g, { e: 'splash', x: r1(c.x), y: r1(c.y), k: k || 0, c: c.color });
  ev(g, { e: 'sfx', s: k ? 'splash' : 'fall' });
  c.vx = 0; c.vy = 0; c.av = 0; c.turbo = 0; c.air = 0; c.airBal = false; c.z = 0;
  eliminate(g, W, c, why);
  if (c.alive) rescue(W, c);     // el último nunca muere: lo sacamos de ahí
}

// Cayendo al precipicio: sin control, sigue de largo y baja cada vez más rápido
const CAE_T = 1.3, CAE_G = 1300;
// ¿Hay una calle (otro tramo de la vuelta) debajo, a la altura a la que va cayendo?
// Devuelve la muestra donde aterriza, o -1.
// (en el salto de un atajo vale cualquier calle lejos —en la vuelta— de la que saltó)
function calleAbajo(T, c, Hantes, H, desde) {
  if (!T.alt && desde == null) return -1;
  let best = -1, bh = -Infinity;
  const R = desde == null ? ROAD + 10 : WALL, R2 = R * R;
  for (let i = 0; i < T.N; i++) {
    const dx = T.xs[i] - c.x, dy = T.ys[i] - c.y;
    if (dx * dx + dy * dy > R2) continue;
    const a = (T.alt ? T.alt[i] : 0) + elevAt(T, T.cum[i]);
    if (desde == null) { if (a > c.caeA0 - 30) continue; }      // (no es la calle de la que se tiró)
    else { let d = Math.abs(T.cum[i] - desde); if (d > T.L / 2) d = T.L - d; if (d < 700) continue; }
    if (Hantes >= a - 2 && H <= a + 6 && a > bh) { bh = a; best = i; }
  }
  return best;
}

// ---- atajos (ver buildAtajos en tracks.js)
// Sale volando del labio de la rampa: un tiro de verdad, con algo de control en el
// aire. Cae en otra parte de la vuelta o, si no llega, al vacío.
function saltoAtajo(g, W, c, f) {
  c.cae = 1e-3; c.caeWhy = 'vacio'; c.caeZ = c.z || RAMP_H; c.caeFin = undefined;
  c.caeA0 = f.hi; c.caeAt = f;
  c.air = 0; c.airBal = false; c.spin = 0; c.av *= 0.3;
  ev(g, { e: 'sfx', s: 'jump' });
  ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 60);
}
// Aterriza en la calle i: queda mirando para donde sigue la calle (derrapando si
// venía cruzado: cuanto más cruzado, más velocidad pierde)
function aterrizarEn(g, W, c, i, keep) {
  const T = W.map;
  let ds = T.cum[i] - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
  c.prog += ds; c.s = T.cum[i]; c.seg = i;
  const sp = Math.hypot(c.vx, c.vy), dot = sp > 1 ? (c.vx * T.tx[i] + c.vy * T.ty[i]) / sp : 1;
  const v = sp * keep * (0.55 + 0.45 * Math.max(0, dot));
  c.vx = T.tx[i] * v; c.vy = T.ty[i] * v;
  const giro = angNorm(Math.atan2(T.ty[i], T.tx[i]) - c.a);
  c.a = angNorm(c.a + giro * 0.65); c.av = giro * 2.2;           // (el resto lo endereza derrapando)
  if (dot < 0.6) c.drift = Math.max(c.drift || 0, 0.6);
  c.cae = 0; c.caeWhy = null; c.caeAt = null; c.z = 0; c.air = 0; c.airBal = false;
  c.invuln = Math.max(c.invuln, 0.5);
  c.atjHasta = W.time + 1.5;          // (que la cámara llegue antes de que cuente estar afuera)
  ev(g, { e: 'land', x: r1(c.x), y: r1(c.y) });
  ev(g, { e: 'sfx', s: 'land' });
  vibrate(g, c.p, 60);
}
// El camino de tierra: mientras va por ahí, la calle no lo sujeta; lo sujetan los
// bordes del camino. pu: por qué punta entró (0 la del despegue, 1 la otra)
function entrarCamino(c, f, pu) { c.atj = f; c.atjPu = pu; c.z = 0; }
function stepCamino(g, W, c) {
  const f = c.atj, T = W.map;
  const dx = f.px - f.lx, dy = f.py - f.ly, D = f.D, ux = dx / D, uy = dy / D;
  const rx = c.x - f.lx, ry = c.y - f.ly;
  const u = rx * ux + ry * uy, w = -rx * uy + ry * ux;
  c.surf = 0.82; c.surfMax = 0.84; c.offroad = false; c.z = 0;
  // los bordes del camino
  const lim = Tracks.CAMINO_W - CAR_R * 0.8;
  if (Math.abs(w) > lim && u > 0 && u < D) {
    const sg = Math.sign(w), nx = -uy * sg, ny = ux * sg;
    c.x -= nx * (Math.abs(w) - lim); c.y -= ny * (Math.abs(w) - lim);
    const vn = c.vx * nx + c.vy * ny;
    if (vn > 0) { c.vx -= nx * vn * 1.35; c.vy -= ny * vn * 1.35; c.vx *= 0.97; c.vy *= 0.97; wallFx(g, c, c.x + nx * CAR_R, c.y + ny * CAR_R, vn); }
  }
  // llegó a una punta: vuelve a la calle de ese lado
  if (u < -4 || u > D + 4) {
    const fin = u > D ? f.j : f.i;
    c.atj = null; c.atjHasta = W.time + 1.5;
    let ds = T.cum[fin] - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
    c.prog += ds; c.s = T.cum[fin]; c.seg = fin;
    ev(g, { e: 'sfx', s: 'land' });
  }
}

function stepCaida(g, W, c, dt) {
  if (c.caeAt) return stepSaltoAtajo(g, W, c, dt);
  c.cae += dt;
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.vx *= Math.exp(-0.6 * dt); c.vy *= Math.exp(-0.6 * dt);
  c.a = angNorm(c.a + c.av * dt);
  const zAntes = c.z;
  c.z = c.caeZ - 0.5 * CAE_G * c.cae * c.cae;
  c.steer = 0; c.offroad = c.skid = c.brake = false; c.drift = 0;
  // cayó sobre una calle de más abajo: aterriza ahí y sigue
  const T = W.map, i = c.caeA0 != null ? calleAbajo(T, c, c.caeA0 + zAntes, c.caeA0 + c.z) : -1;
  if (i >= 0) {
    let ds = T.cum[i] - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
    c.prog += ds; c.s = T.cum[i]; c.seg = i;
    c.cae = 0; c.caeWhy = null; c.z = 0; c.air = 0; c.airBal = false;
    c.vx *= 0.6; c.vy *= 0.6; c.av *= 0.3; c.invuln = Math.max(c.invuln, 0.4);
    ev(g, { e: 'land', x: r1(c.x), y: r1(c.y) });
    ev(g, { e: 'sfx', s: 'land' });
    vibrate(g, c.p, 60);
    return;
  }
  if (c.caeFin != null) {
    if (c.z > c.caeFin) return;
    c.z = c.caeFin;                 // se estrelló contra el piso de abajo
  } else if (c.cae < CAE_T) return;
  // tocó el fondo
  c.cae = 0;
  c.vx = c.vy = c.av = 0;
  eliminate(g, W, c, c.caeWhy);
  if (c.alive) rescue(W, c);     // si justo quedó último, lo sacamos de ahí
}

// En el aire del salto: parábola con la gravedad del atajo y el volante gira la
// trayectoria (como en cualquier vuelo); el freno corta algo de envión
function stepSaltoAtajo(g, W, c, dt) {
  const f = c.caeAt, T = W.map;
  c.cae += dt;
  const inp = c.p.input || {};
  let dirIn = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
  if (c.inv > 0) dirIn = -dirIn;
  if (inp.l && inp.r) dirIn = 0;
  if (dirIn) {
    c.av += (dirIn * AIR_GIRO - c.av) * Math.min(1, dt * 4);
    const rot = dirIn * AIR_CURVA * 1.3 * dt, co = Math.cos(rot), si = Math.sin(rot);
    const vx = c.vx * co - c.vy * si; c.vy = c.vx * si + c.vy * co; c.vx = vx;
  } else c.av *= Math.exp(-1.6 * dt);
  if (inp.b && !(inp.l && inp.r)) { c.vx *= Math.exp(-0.5 * dt); c.vy *= Math.exp(-0.5 * dt); }
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.a = angNorm(c.a + c.av * dt);
  c.steer += clamp(dirIn * 0.6 - c.steer, -dt * 6, dt * 6);
  c.offroad = c.skid = c.brake = false; c.drift = 0;
  const zAntes = c.z;
  c.z = c.caeZ + f.vz * c.cae - 0.5 * Tracks.ATAJO_G * c.cae * c.cae;
  tickTimers(g, c, dt);
  const i = calleAbajo(T, c, c.caeA0 + zAntes, c.caeA0 + c.z, T.cum[f.i]);
  if (i >= 0) { aterrizarEn(g, W, c, i, 0.92); return; }
  // no llegó (o se pasó): sigue cayendo hasta el fondo
  if (c.caeA0 + c.z > f.hj - 160 && c.cae < 6) return;
  c.cae = 0; c.caeAt = null;
  c.vx = c.vy = c.av = 0;
  ev(g, { e: 'sfx', s: 'fall' });
  eliminate(g, W, c, 'vacio');
  if (c.alive) rescue(W, c);
}

// Lo deja de nuevo en la pista, pasado el obstáculo.
function rescue(W, c) {
  const T = W.map;
  let s = c.s;
  for (let k = 0; k < 24; k++) { s += 80; if (!hazardAt(T, s, 0)) break; }
  const pt = pointAt(T, s);
  c.atj = null; c.caeAt = null;
  c.x = pt.x; c.y = pt.y; c.a = Math.atan2(pt.uy, pt.ux);
  c.vx = 0; c.vy = 0; c.av = 0; c.spin = 0; c.invuln = 1.2;
  // (no se busca la muestra más cercana: en un cruce podría ser la del otro piso)
  c.seg = pt.seg; c.s = ((s % T.L) + T.L) % T.L;
  c.z = elevAt(T, c.s);
}

function wallFx(g, c, x, y, vn) {
  if (vn < 140 || c.fxT > 0) return;
  c.fxT = 0.12;
  ev(g, { e: 'spk', x: r1(x), y: r1(y), n: Math.min(14, Math.round(vn / 40)) });
  ev(g, { e: 'thud', v: r1(vn) });
}

// Pozos, agua, rampas, puentes y bifurcaciones. Devuelve hasta dónde llega la
// baranda en este punto, o -1 si el auto se acaba de caer.
// Media calle cortada (troncos, rocas, contenedores, vallas de obra). Es un
// bloque en coordenadas de pista: te saca por la cara más cercana.
function blockHit(g, W, c, pr, f) {
  const T = W.map, R = CAR_R * 0.8;
  let ds = pr.s - (f.s0 + f.len / 2);
  if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
  const hl = f.len / 2 + R;
  if (Math.abs(ds) >= hl || pr.lat <= f.la - R || pr.lat >= f.lb + R) return;
  // [profundidad, eje: 0 lateral / 1 a lo largo, signo]
  const opts = [[hl - ds, 1, 1], [ds + hl, 1, -1]];
  if (f.la > -1e3) opts.push([pr.lat - (f.la - R), 0, -1]);
  if (f.lb < 1e3) opts.push([f.lb + R - pr.lat, 0, 1]);
  let best = opts[0];
  for (const o of opts) if (o[0] < best[0]) best = o;
  const nx = (best[1] ? pr.ux : pr.nx) * best[2], ny = (best[1] ? pr.uy : pr.ny) * best[2];
  c.x += nx * best[0]; c.y += ny * best[0];
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.4; c.vy -= ny * vn * 1.4;
    c.vx *= 0.92; c.vy *= 0.92;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
    if (best[1] && -vn > 260) vibrate(g, c.p, 60);   // de frente contra la valla
  }
  // de frente, la punta del bloque te desvía hacia el lado libre: si no, con el
  // motor empujando y sin velocidad para doblar te quedarías clavado ahí
  if (best[1]) {
    const open = -f.side;
    // (sólo hasta ir de costado a 80: sumarlo en cada cuadro de contacto te disparaba)
    const vl = (c.vx * pr.nx + c.vy * pr.ny) * open;
    if (vl < 80) { c.vx += pr.nx * open * (80 - vl); c.vy += pr.ny * open * (80 - vl); }
    c.x += pr.nx * open * 2; c.y += pr.ny * open * 2;
  }
}

// Un poste suelto (bolardo, roca, fuente, pila de contenedores): rebota en redondo.
const PUENTE_ABIERTO = 20;           // desde esta altura, el puente sobre la pista no tiene baranda
// Chocar contra una forma de Tracks.solidos: la forma dice dónde está; ef, qué
// le hace al auto además de frenarlo
const SOLIDOS = Tracks.CHOCAN;
function chocarSolido(g, W, c, pr, S) {
  if (S.ef === 'golpe') {
    // una roca que cruza rodando: no empuja, te tira (trompo y empujón)
    if ((c.x - S.x) ** 2 + (c.y - S.y) ** 2 < (S.r + CAR_R * 0.8) ** 2 && c.invuln <= 0) {
      hit(g, W, c, 'mine', S.x, S.y);
      ev(g, { e: 'boom', x: r1(c.x), y: r1(c.y) });
    }
    return;
  }
  const ax = c.x, ay = c.y;
  if (S.k === 'isla') { islaHit(g, W, c, pr, S); return; }
  if (S.k === 'tramo') blockHit(g, W, c, pr, S);
  else postHit(g, c, S.k === 'caja' ? { x: S.x, y: S.y, forma: S } : { x: S.x, y: S.y, r: S.r });
  if (c.x === ax && c.y === ay) return;
  if (S.ef === 'tren') {
    // si el tren te agarró, te revolea para su lado
    if (c.invuln > 0) return;
    // el tren no te empuja: te arrolla (el escudo te salva una vez: salís revoleado)
    const sg = Math.sign(S.vl);
    ev(g, { e: 'sfx', s: 'trainHit' });
    if (!hit(g, W, c, 'wave', c.x - pr.nx * sg * 60, c.y - pr.ny * sg * 60)) { c.vx += pr.nx * S.vl * 0.6; c.vy += pr.ny * S.vl * 0.6; c.invuln = 0.8; return; }
    c.vx += pr.nx * S.vl * 0.6; c.vy += pr.ny * S.vl * 0.6;
    ev(g, { e: 'boom', x: r1(c.x), y: r1(c.y) });
    eliminate(g, W, c, 'tren');
  } else if (S.ef === 'vehiculo') {
    // lo arrastra un poco (anda); de frente y rápido, un golpe de verdad
    const hx = Math.cos(S.a), hy = Math.sin(S.a);
    c.vx += (S.vx - c.vx) * 0.25; c.vy += (S.vy - c.vy) * 0.25;
    if ((c.vx * hx + c.vy * hy) < -100 && Math.hypot(c.vx - S.vx, c.vy - S.vy) > 420 && c.invuln <= 0) hit(g, W, c, 'wave', S.x, S.y);
  } else if (S.ef === 'aplasta') {
    // la bola te pasa por arriba: trompo y empujón para adelante
    if (c.invuln > 0) return;
    hit(g, W, c, 'mine', S.x - S.ux * 30, S.y - S.uy * 30);
    c.vx += S.ux * S.v * 0.6; c.vy += S.uy * S.v * 0.6;
  }
}
// la isla del medio de una bifurcación (puede estar corrida para un costado)
function islaHit(g, W, c, pr, S) {
  const d = spanAt(W.map, pr.s, S);
  if (d < 0) return;
  const half = forkHalf(S.fk, d) + CAR_R * 0.6, rl = pr.lat - S.off;
  if (Math.abs(rl) >= half) return;
  const sg = rl >= 0 ? 1 : -1, nx = pr.nx * sg, ny = pr.ny * sg;
  const pen = half - Math.abs(rl);
  c.x += nx * pen; c.y += ny * pen;
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.3; c.vy -= ny * vn * 1.3;
    c.vx *= 0.98; c.vy *= 0.98;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
  }
}
function postHit(g, c, f) {
  let nx, ny;
  const dx = c.x - f.x, dy = c.y - f.y;
  if (f.forma && f.forma.k === 'caja') {
    // caja girada (la misma que se dibuja): el punto de la caja más cercano al auto
    const F = f.forma, ca = Math.cos(F.a), sa = Math.sin(F.a), R = CAR_R * 0.8;
    const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
    if (Math.abs(u) >= F.hx + R || Math.abs(v) >= F.hz + R) return;
    const qu = clamp(u, -F.hx, F.hx), qv = clamp(v, -F.hz, F.hz), du = u - qu, dv = v - qv, d = Math.hypot(du, dv);
    let lu, lv, pen;
    if (d > 1e-6) { if (d >= R) return; lu = du / d; lv = dv / d; pen = R - d; }
    else {
      // (el centro quedó adentro: sale por el lado más cercano)
      const eu = F.hx - Math.abs(u), evv = F.hz - Math.abs(v);
      if (eu < evv) { lu = Math.sign(u) || 1; lv = 0; pen = eu + R; } else { lu = 0; lv = Math.sign(v) || 1; pen = evv + R; }
    }
    nx = lu * ca - lv * sa; ny = lu * sa + lv * ca;
    c.x += nx * pen; c.y += ny * pen;
  } else {
    const r = f.forma ? f.forma.r : f.r, d = Math.hypot(dx, dy), m = r + CAR_R * 0.8;
    if (d >= m || d < 1e-6) return;
    nx = dx / d; ny = dy / d;
    c.x = f.x + nx * m; c.y = f.y + ny * m;
  }
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.45; c.vy -= ny * vn * 1.45;
    c.vx *= 0.93; c.vy *= 0.93;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
  }
}

// Devuelve los bordes [izquierdo, derecho] en este punto, o null si el auto se
// acaba de caer. Cada costado puede tener su propio borde (desvíos, costa).
// el agarre de cada bioma (el del tema)
const BIOME_GRIP = Object.fromEntries(Object.entries(Tracks.THEMES).map(([k, v]) => [k, v.grip || 1]));
function trackHazards(g, W, c, pr) {
  const T = W.map;
  let limL = WALL - CAR_R * 0.8, limR = limL;
  c.surf = 1; c.surfMax = 1; c.roadL = ROAD; c.roadR = ROAD;
  const tt = W.raceStart ? W.time - W.raceStart : 0;     // tiempo de carrera: mueve trenes, pistones...
  if (!c.air) c.z = Tracks.sueloAt(T, pr.s, pr.lat, tt);   // el piso compartido (puentes, rampas, la hoja del levadizo)
  // el puente que pasa por encima de la pista no tiene baranda: si te pasás del
  // borde del tablero, te caés hasta el piso de abajo
  const elev = T.elev ? elevAt(T, pr.s) : 0;
  if (elev > PUENTE_ABIERTO) {
    limL = limR = WALL + 60;
    if (c.air <= 0 && Math.abs(pr.lat) > WALL + 12) { fallOut(g, W, c, 'puente', 0, 0); return null; }
  }
  // en los mapas grandes: la pendiente y el bioma
  if (T.terreno) {
    const i = pr.seg, j = (i + 4) % T.N;
    if (T.alt) {
      let ds = T.cum[j] - T.cum[i]; if (ds <= 0) ds += T.L;
      const pend = (T.alt[j] - T.alt[i]) / ds;         // + subiendo, - bajando
      const dir = c.vx * T.tx[i] + c.vy * T.ty[i] >= 0 ? 1 : -1;
      c.surfMax *= clamp(1 - pend * dir * 2.6, 0.78, 1.18);
      // la cresta: si llegás muy rápido arriba de una loma, el auto se despega del piso
      if (T.cresta && c.air <= 0 && !(c.crestaT > 0) && T.cresta[i] > 0) {
        const sp = Math.hypot(c.vx, c.vy), ex = sp * sp * T.cresta[i] - CRESTA_G;
        if (ex > 0) volarCresta(g, c, ex);
      }
    }
    if (T.biome) c.surf *= (BIOME_GRIP[T.biomeKeys[T.biome[i]]] || 1) / (BIOME_GRIP[T.themeKey] || 1);
  }
  // faroles y árboles: se chocan como un poste (salvo volando o pasando por un puente arriba)
  if (T.props && c.air <= 0 && (c.z || 0) < 30) {
    for (const p of T.props) {
      let ds = Math.abs(p.s - pr.s); if (ds > T.L / 2) ds = T.L - ds;
      if (ds < p.r + CAR_R * 2) postHit(g, c, p);
    }
  }
  if (!T.feats || !T.feats.length) return [limL, limR];
  const air = c.air > 0;
  const ad = Math.abs(pr.lat);
  for (const f of T.feats) {
    if (f.t === 'hole') {
      if (air) continue;
      if (Math.abs(holeGap(T, pr.s, f)) < f.r + CAR_R
        && (c.x - f.x) ** 2 + (c.y - f.y) ** 2 < (f.r + CAR_R * 0.2) ** 2) { fallOut(g, W, c, f.fall, f.splash); return null; }
      continue;
    }
    // ---- todo lo que se choca (bloques, postes, pistones, barreras, el tren, el
    // autoelevador, el tráfico, la bola, las rocas) sale de UNA lista: Tracks.solidos.
    // Acá no se escribe ninguna forma: sólo qué le pasa al auto al chocarla.
    if (SOLIDOS.has(f.t)) {
      // (en el aire no se choca nada, salvo la isla: tiene casas, árboles, una fuente)
      if ((air && f.t !== 'fork') || (f.t === 'trafico' && (c.z || 0) > 30)) continue;
      const alc = Tracks.alcanceSolido(f);
      if (alc && spanAt(T, pr.s, alc) < 0) continue;
      for (const S of Tracks.solidos(T, f, tt)) chocarSolido(g, W, c, pr, S);
      continue;
    }
    if (f.t === 'hielofino') {
      if (air || hieloAt(f, tt) < 1) continue;
      if (Math.abs(holeGap(T, pr.s, f)) < f.r + CAR_R && (c.x - f.x) ** 2 + (c.y - f.y) ** 2 < (f.r + CAR_R * 0.2) ** 2) { fallOut(g, W, c, 'hielo', 1); return null; }
      continue;
    }
    if (f.t === 'atajo') {
      // el hueco en la baranda (en las dos puntas, si es un camino): por ahí se
      // sale; en el salto, la banquina es la rampa y del borde se vuela
      for (let pu = 0; pu < (f.modo === 'camino' ? 2 : 1); pu++) {
        const sg = pu ? f.sgB : f.sg, d = spanAt(T, pr.s, pu ? { s0: f.s0B, len: f.len } : f);
        if (d < 0 || Math.min(d, f.len - d) < 24) continue;
        const lat = pr.lat * sg;
        // (la rampa y la boca del camino no cuentan como fuera de la calle)
        if (sg > 0) { limR = WALL + 400; c.roadR = Math.max(c.roadR, WALL + 20); } else { limL = WALL + 400; c.roadL = Math.max(c.roadL, WALL + 20); }
        if (air) continue;
        if (f.modo === 'camino') {
          if (lat > WALL + 6) { entrarCamino(c, f, pu); return null; }
          continue;
        }
        if (lat > ROAD + CURB) c.z = Math.max(c.z || 0, RAMP_H * clamp((lat - ROAD - CURB) / (WALL - ROAD - CURB), 0, 1));
        if (lat > WALL - 6) { saltoAtajo(g, W, c, f); return null; }
      }
      continue;
    }
    if (f.t === 'pad') {
      // franja turbo: pasar por arriba te da un empujón
      if (!air && ad < ROAD && spanAt(T, pr.s, f) >= 0 && c.turbo < 0.55) {
        if (c.turbo <= 0) ev(g, { e: 'sfx', s: 'pad' });
        c.turbo = 0.7;
      }
      continue;
    }
    if (f.t === 'desvio') {
      const d = spanAt(T, pr.s, f);
      if (d < 0) continue;
      const D = desvioAt(f, d), rl = pr.lat * f.sg;
      // la pared de afuera se corre con el carril; la isla, en el medio
      if (f.sg > 0) { limR = Math.max(limR, D.out - CAR_R * 0.8); c.roadR = Math.max(c.roadR, D.out - 30); }
      else { limL = Math.max(limL, D.out - CAR_R * 0.8); c.roadL = Math.max(c.roadL, D.out - 30); }
      if (D.isla) {
        const centro = (D.a + D.b) / 2, half = (D.b - D.a) / 2 + CAR_R * 0.6;
        if (Math.abs(rl - centro) < half) {
          const lado = (rl >= centro ? 1 : -1) * f.sg, nx = pr.nx * lado, ny = pr.ny * lado;
          const pen = half - Math.abs(rl - centro);
          c.x += nx * pen; c.y += ny * pen;
          const vn = c.vx * nx + c.vy * ny;
          if (vn < 0) { c.vx -= nx * vn * 1.3; c.vy -= ny * vn * 1.3; c.vx *= 0.97; c.vy *= 0.97; wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn); }
        }
      }
      continue;
    }
    if (f.t === 'levadizo') {
      const d = spanAt(T, pr.s, f);
      if (d < 0) continue;
      const lv = levadizoAt(f, tt);
      if (lv.a < 0.08) continue;
      // cada hoja es un plano que gira en su bisagra: a d de la bisagra está a
      // d·tan(ángulo) de altura (hasta la punta). Poco levantada es una rampa;
      // empinada, una pared.
      const th = lv.a * LEV_ANG, tg = Math.tan(th), z = c.z || 0;
      const pared = th > LEV_RAMPA;
      if (d < lv.tip) {
        const h = d * tg;
        if (pared && (!air || z < h + 4)) {
          // contra la hoja: vuelve a la bisagra y rebota (aunque haya estado
          // subiendo cuando se empinó: se resbala para atrás)
          const p = pointAt(T, f.s0), back = d + CAR_R * 0.9;
          c.x -= p.ux * back; c.y -= p.uy * back;
          const vn = c.vx * p.ux + c.vy * p.uy;
          if (vn > 0) { c.vx -= p.ux * vn * 1.4; c.vy -= p.uy * vn * 1.4; wallFx(g, c, c.x + p.ux * CAR_R, c.y + p.uy * CAR_R, vn); }
          if (air) { c.air = 0; c.z = 0; c.airBal = false; }
          continue;
        }
        if (!air) {
          c.z = h;                                  // va subiendo por la hoja
          if (d > lv.tip - 40) {
            const sp = Math.hypot(c.vx, c.vy);
            // sale de la punta con la inclinación de la hoja (y lo que traía)
            if (sp > 150) lanzar(g, c, lv.tip * tg, sp * Math.sin(th) * 1.1, f);
          }
        }
        continue;
      }
      const dl = f.len - d;                         // desde la bisagra de enfrente
      if (dl < lv.tip) {
        const h = dl * tg;
        // la hoja de enfrente: el que la choca de frente (o vuela más bajo que
        // ella) se va al agua; si es rampa, baja por ella
        if (air && z < h - 6 && pared) { fallOut(g, W, c, f.fall, f.splash); return null; }
        if (!air) {
          if (pared) { fallOut(g, W, c, f.fall, f.splash); return null; }
          c.z = h;
        }
        continue;
      }
      // entre las dos puntas, el canal
      if (c.air <= 0) { fallOut(g, W, c, f.fall, f.splash); return null; }
      continue;
    }
    if (f.t === 'water') {
      // (si el corte es sólo del camino del medio, el que va por el desvío pasa de largo)
      if (f.solo && (pr.lat < f.solo[0] || pr.lat > f.solo[1])) continue;
      // sólo despega el que entra por la rampa; al costado, la calle se corta
      // la rampa: va subiendo por ella y sale volando del labio, con la velocidad
      // que traía y el ángulo de la rampa (si va lento, no llega al otro lado)
      if (!air && onRamp(f, pr.lat)) {
        const dr = spanAt(T, pr.s, f.ramp);
        if (dr >= 0) {
          c.z = Math.max(c.z || 0, RAMP_H * Math.pow(dr / RAMP_LEN, 1.6));
          const ad = c.vx * pr.ux + c.vy * pr.uy;       // (para adelante)
          if (dr > RAMP_LEN - 12 && ad > 140) lanzar(g, c, RAMP_H, ad * RAMP_KICK, f);
        }
      }
      if (!air && f.land) { const dl = spanAt(T, pr.s, f.land); if (dl >= 0) c.z = Math.max(c.z || 0, RAMP_H * Math.pow(1 - dl / f.land.len, 1.3)); }
      // (entre techos, el pasillo está ~76 más abajo: ahí se estrella)
      if (c.air <= 0 && spanAt(T, pr.s, f) >= 0) { fallOut(g, W, c, f.fall, f.splash, f.k === 'techo' ? -80 : undefined); return null; }
      // salto en diagonal: del otro lado, fuera del aterrizaje firme, sigue el agua
      if (f.pad && c.air <= 0) {
        const dp = spanAt(T, pr.s, f.pad);
        if (dp >= 0) { const [lo, hi] = Tracks.padBorde(f.pad, dp); if (pr.lat < lo || pr.lat > hi) { fallOut(g, W, c, f.fall, f.splash); return null; } }
      }
      continue;
    }
    if (f.t === 'loma') {
      // a toda velocidad, la loma te hace pegar un saltito
      if (!air && spanAt(T, pr.s, f) >= 0) { const sp = Math.hypot(c.vx, c.vy); if (sp > 280) launch(g, c, sp, 20, LOMA_H, 0.26); }
      continue;
    }
    const d = spanAt(T, pr.s, f);
    if (d < 0) continue;
    if (f.t === 'surface') {
      if (!air && ad < ROAD + CURB + 20) { c.surf *= f.grip; c.surfMax *= f.max; }
    } else if (f.t === 'narrow') {
      const h = narrowHalf(f, d) - CAR_R * 0.8;
      limL = Math.min(limL, h); limR = Math.min(limR, h);
    } else if (f.t === 'zone') {
      // otro lugar: cambia el ancho de lo manejable, el borde y el piso. Una
      // plaza o un desvío pueden abrirse más allá de la pared común.
      const k = zoneK(f, d);
      c.roadL = zoneRoad(f, d, -1); c.roadR = zoneRoad(f, d, 1);
      limL = zoneWall(f, d, -1) - CAR_R * 0.8; limR = zoneWall(f, d, 1) - CAR_R * 0.8;
      if (!air && (pr.lat < 0 ? -pr.lat < c.roadL + CURB : pr.lat < c.roadR + CURB)) {
        c.surf *= 1 + (f.grip - 1) * k;
        c.surfMax *= 1 + (f.max - 1) * k;
      }
      // la costa no tiene pared del lado del mar
      if (f.open && !air && k > 0.5 && (f.both ? Math.abs(pr.lat) : pr.lat * f.side) > f.edge) { fallOut(g, W, c, f.fall, f.splash); return null; }
    } else if (f.t === 'bridge') {
      // en las puntas las barandas se cierran en embudo; en el medio no hay nada
      const borde = Math.min(d, f.len - d);
      if (borde < BRIDGE_FUNNEL) {
        const t = 1 - borde / BRIDGE_FUNNEL;
        limL = Math.min(limL, f.w + (limL - f.w) * t); limR = Math.min(limR, f.w + (limR - f.w) * t);
      } else if (!air && ad > f.w + CAR_R * 0.4) { fallOut(g, W, c, f.fall, f.splash); return null; }
    }
  }
  return [limL, limR];
}

function trackConstrain(g, W, c) {
  const T = W.map;
  const pr = project(T, c.x, c.y, c.seg, 8);
  let ds = pr.s - c.s;
  if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
  c.prog += ds; c.s = pr.s; c.seg = pr.seg;
  const lims = trackHazards(g, W, c, pr);
  if (!lims) return;
  const lim = pr.lat < 0 ? lims[0] : lims[1];
  const ad = Math.abs(pr.lat);
  c.offroad = c.air <= 0 && ad > (pr.lat < 0 ? c.roadL : c.roadR) + CURB * 0.6;
  if (ad > lim) {
    const sg = Math.sign(pr.lat), nx = pr.nx * sg, ny = pr.ny * sg;
    c.x -= nx * (ad - lim); c.y -= ny * (ad - lim);
    const vn = c.vx * nx + c.vy * ny;
    if (vn > 0) {
      c.vx -= nx * vn * 1.35; c.vy -= ny * vn * 1.35;
      c.vx *= 0.97; c.vy *= 0.97;
      wallFx(g, c, c.x + nx * CAR_R, c.y + ny * CAR_R, vn);
    }
  }
}

function arenaConstrain(o, A, r, bounce) {
  let impact = 0;
  const wall = (nx, ny) => {
    const vn = o.vx * nx + o.vy * ny;
    if (vn < 0) { o.vx -= (1 + bounce) * vn * nx; o.vy -= (1 + bounce) * vn * ny; impact = Math.max(impact, -vn); }
  };
  if (o.x < r) { o.x = r; wall(1, 0); }
  if (o.x > A.w - r) { o.x = A.w - r; wall(-1, 0); }
  if (o.y < r) { o.y = r; wall(0, 1); }
  if (o.y > A.h - r) { o.y = A.h - r; wall(0, -1); }
  for (const k of A.circles) {
    const dx = o.x - k.x, dy = o.y - k.y, d = Math.hypot(dx, dy), m = k.r + r;
    if (d < m && d > 0) { const nx = dx / d, ny = dy / d; o.x = k.x + nx * m; o.y = k.y + ny * m; wall(nx, ny); }
  }
  for (const q of A.rects) {
    const cx = clamp(o.x, q.x, q.x + q.w), cy = clamp(o.y, q.y, q.y + q.h);
    const dx = o.x - cx, dy = o.y - cy, d2 = dx * dx + dy * dy;
    if (d2 < r * r) {
      let nx, ny;
      if (d2 > 1e-6) { const d = Math.sqrt(d2); nx = dx / d; ny = dy / d; o.x = cx + nx * r; o.y = cy + ny * r; }
      else {
        const opts = [[o.x - q.x, -1, 0], [q.x + q.w - o.x, 1, 0], [o.y - q.y, 0, -1], [q.y + q.h - o.y, 0, 1]].sort((a, b) => a[0] - b[0]);
        nx = opts[0][1]; ny = opts[0][2];
        o.x += nx * (opts[0][0] + r); o.y += ny * (opts[0][0] + r);
      }
      wall(nx, ny);
    }
  }
  return impact;
}

// Cada auto choca como una cápsula (dos círculos, trompa y cola), así que el
// contacto coincide con lo que se ve: se tocan de costado, se empujan de atrás
// y un golpe fuera del centro los hace girar un poco.
const BODY_R = 13, BODY_OFF = 11;      // ≈ 48 de largo por 26 de ancho
const REACH = (BODY_OFF + BODY_R) * 2; // distancia máxima entre centros con contacto
const REST = 0.85;                     // rebote
const FRIC = 0.3;                      // agarre del roce de costado
// Nada de trompos armados: el giro sale sólo de la física. Cada fuerza de
// contacto se aplica en el punto donde se tocan, así que empujar la cola hacia
// la izquierda hace que la trompa se vaya de a poco a la derecha (y las gomas,
// que agarran, se oponen: si soltás, el auto se endereza).
const PUSH_K = 14;       // qué tan fuerte se separan dos autos encimados (por unidad de encime, por segundo)
const HIT_AV_MAX = 2.2;  // giro máximo que puede dejar un golpe seco (rad/s)
// el que empuja con la trompa: cuánto de la reacción se lleva (1 = la mitad, como
// iguales), cuánto más rápido se le sueltan las gomas al empujado y cuánto más gira
const EMPUJA_W = 0.45, EMPUJA_SUELTA = 3, EMPUJA_GIRO = 1.6;

function empujeEnPunta(c, rx, ry, nx, ny, k = 1) {
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  const lon = rx * fx + ry * fy;                    // dónde lo tocan: + la trompa, - la cola
  const lat = Math.abs(nx * -fy + ny * fx);         // cuánto de costado es la fuerza
  if (Math.abs(lon) < 6 || lat < 0.45) return;
  c.pushT = 0.12; c.pushEnd = Math.sign(lon);
  c.pushT = 0.12 + 0.1 * (k - 1); c.pushEnd = Math.sign(lon);
  c.pushK = Math.min(1, (c.pushK || 0) + 0.018 * lat * k);   // empuje sostenido: cada vez se suelta más
}

function carCollisions(g, W) {
  const cs = W.cars;
  let bumpV = 0;
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i]; if (!a.alive) continue;
    const afx = Math.cos(a.a) * BODY_OFF, afy = Math.sin(a.a) * BODY_OFF;
    for (let j = i + 1; j < cs.length; j++) {
      const b = cs[j]; if (!b.alive) continue;
      if (a.air > 0 || b.air > 0 || a.cae > 0 || b.cae > 0) continue;        // en el aire (o cayendo) no se chocan
      if (Math.abs(a.z - b.z) > 30) continue;      // uno pasa por el puente y el otro por abajo
      const cdx = b.x - a.x, cdy = b.y - a.y;
      if (cdx * cdx + cdy * cdy >= REACH * REACH) continue;
      const bfx = Math.cos(b.a) * BODY_OFF, bfy = Math.sin(b.a) * BODY_OFF;
      // el par de círculos más encimado manda el contacto
      let best = null;
      for (let p = -1; p <= 1; p += 2) for (let q = -1; q <= 1; q += 2) {
        const ax = a.x + afx * p, ay = a.y + afy * p;
        const bx = b.x + bfx * q, by = b.y + bfy * q;
        const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy;
        if (d2 >= (BODY_R * 2) * (BODY_R * 2) || d2 === 0) continue;
        const d = Math.sqrt(d2);
        if (!best || d < best.d) best = { d, dx, dy, px: (ax + bx) / 2, py: (ay + by) / 2 };
      }
      if (!best) continue;
      const nx = best.dx / best.d, ny = best.dy / best.d, ov = (BODY_R * 2 - best.d) / 2;
      const rax = best.px - a.x, ray = best.py - a.y;
      const rbx = best.px - b.x, rby = best.py - b.y;
      // se corrige la mitad del encime de golpe; el resto es una fuerza de
      // empuje continua aplicada en el punto de contacto: mientras uno empuja
      // al otro, la empuja también de costado y lo va girando de a poco
      // ¿alguno está empujando? El que apoya la trompa y va hacia el otro más que
      // el otro hacia él: ése gana (como si pesara más: casi no lo frena, y sus gomas
      // no se sueltan) y al empujado se le suelta rápido la punta que le tocan
      const lonA = rax * Math.cos(a.a) + ray * Math.sin(a.a), lonB = rbx * Math.cos(b.a) + rby * Math.sin(b.a);
      const vaN = a.vx * nx + a.vy * ny, vbN = -(b.vx * nx + b.vy * ny);
      const empA = lonA > BODY_OFF * 0.5 && vaN > 30 && vaN > vbN + 20;
      const empB = !empA && lonB > BODY_OFF * 0.5 && vbN > 30 && vbN > vaN + 20;
      const wa = empA ? 0.5 * EMPUJA_W : empB ? 1 - 0.5 * EMPUJA_W : 0.5, wb = 1 - wa;
      a.x -= nx * ov * wa; a.y -= ny * ov * wa; b.x += nx * ov * wb; b.y += ny * ov * wb;
      // (sólo hasta que se estén separando a 80: el encime los aparta, no los lanza)
      const rv0 = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      const jp = clamp(ov * PUSH_K, 0, Math.max(0, (80 - rv0) / 2));   // velocidad que agrega este paso
      const jpa = jp * 2 * wa, jpb = jp * 2 * wb;
      a.vx -= nx * jpa; a.vy -= ny * jpa; b.vx += nx * jpb; b.vy += ny * jpb;
      a.av = clamp(a.av + (rax * -ny * jpa - ray * -nx * jpa) / YAW_I * (empB ? EMPUJA_GIRO : 1), -11, 11);
      b.av = clamp(b.av + (rbx * ny * jpb - rby * nx * jpb) / YAW_I * (empA ? EMPUJA_GIRO : 1), -11, 11);
      // empujado de costado por una punta (la trompa o la cola), las gomas de
      // esa punta se sueltan: si el otro sigue haciendo fuerza, el auto pega la
      // vuelta (como un toque de costado en la cola en la vida real)
      if (!empB) empujeEnPunta(b, rbx, rby, nx, ny, empA ? EMPUJA_SUELTA : 1);
      if (!empA) empujeEnPunta(a, rax, ray, -nx, -ny, empB ? EMPUJA_SUELTA : 1);
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const rv = rvx * nx + rvy * ny;
      if (rv < 0) {
        // en el lago todo resbala: los choques empujan el doble. En el sumo
        // también se empuja más: un buen topetazo te manda al borde
        // (un golpe fuerte rebota; un contacto lento no: se queda apoyado y empuja)
        const rest = REST * smooth01((-rv - 40) / 260);
        const jn = ((-(1 + rest) * rv) / 2) * (W.trait === 'patin' ? 1.9 : 1) * (W.game === 'sumo' ? SUMO_HIT : W.game === 'refugio' && W.ref.lava ? REF_HIT : 1);
        // el escudo empuja más; el rebote, muchísimo (y el que lo tiene casi no se mueve)
        const ka = 2 * wa * (b.shield > 0 ? 1.9 : 1) * (b.bumper > 0 ? 2.8 : 1) * (a.bumper > 0 ? 0.35 : 1);
        const kb = 2 * wb * (a.shield > 0 ? 1.9 : 1) * (a.bumper > 0 ? 2.8 : 1) * (b.bumper > 0 ? 0.35 : 1);
        if ((a.bumper > 0 || b.bumper > 0) && -rv > 120) ev(g, { e: 'boing', x: r1(best.px), y: r1(best.py) });
        a.vx -= jn * nx * ka; a.vy -= jn * ny * ka;
        b.vx += jn * nx * kb; b.vy += jn * ny * kb;
        // roce tangencial: los costados se arrastran en vez de resbalar libres
        const tx = -ny, ty = nx;
        const jt = clamp(-(rvx * tx + rvy * ty) / 2, -FRIC * jn, FRIC * jn);
        a.vx -= jt * tx; a.vy -= jt * ty;
        b.vx += jt * tx; b.vy += jt * ty;
        // el golpe fuera del centro le mete giro de verdad, no una rotación fija
        const fx = jn * nx + jt * tx, fy = jn * ny + jt * ty;
        // (un golpe seco deja un giro moderado: lo demás lo hace el empuje sostenido)
        a.av = clamp(a.av + clamp((ray * fx - rax * fy) / YAW_I, -HIT_AV_MAX, HIT_AV_MAX), -11, 11);
        b.av = clamp(b.av + clamp((rbx * fy - rby * fx) / YAW_I, -HIT_AV_MAX, HIT_AV_MAX), -11, 11);
        const spd = -rv;
        // papa caliente: el que tiene la bomba se la pasa al que toca
        if (W.game === 'papa' && W.passCd <= 0 && (a === W.potato || b === W.potato)) givePotato(g, W, a === W.potato ? b : a, true);
        // la corona: el que choca al que la tiene se la roba
        if (W.game === 'corona' && W.crownCd <= 0 && (a === W.crown.holder || b === W.crown.holder)) grabCrown(g, W, a === W.crown.holder ? b : a);
        if (spd > 200 && a.fxT <= 0) { a.fxT = 0.12; ev(g, { e: 'spk', x: r1(best.px), y: r1(best.py), n: 6 }); }
        bumpV = Math.max(bumpV, spd);
      }
    }
  }
  if (bumpV > 100 && (!W.bumpT || W.time - W.bumpT > 0.08)) { W.bumpT = W.time; ev(g, { e: 'bump', v: r1(bumpV) }); }
}

// ------------------------------------------------------------------ bots
function botThink(W, c, dt) {
  const b = c.bot, inp = c.p.input;
  const speed = Math.hypot(c.vx, c.vy);
  b.laneT -= dt;
  if (b.laneT <= 0) { b.laneT = rand(1.5, 4); b.lane = rand(-70, 70); }
  let tx, ty, brake = false;
  if (!W.arena) {
    const T = W.map;
    let look = 9 + Math.floor(speed / 45);
    // entre las vallas mira más cerca (si no corta en diagonal y se las lleva
    // puestas) y levanta un poco para poder cruzarse
    const enObra = (T.feats || []).some((f) => (f.t === 'block' || f.t === 'piston' || f.t === 'barrera') && spanAt(T, c.s, { s0: f.s0 - 420, len: f.len + 440 }) >= 0);
    // con pozos cerca también: tiene que estar en su carril cuando llega, no 400 más allá
    const pozoCerca = (T.feats || []).some((f) => (f.t === 'hole' || f.t === 'post' || f.t === 'hielofino' || f.t === 'grua') && holeGap(T, c.s, f) > -f.r && holeGap(T, c.s, f) < f.r + 480);
    if (enObra || pozoCerca) look = 6 + Math.floor(speed / 70);
    // llegando a una rampa mira más corto, así llega derecho y centrado
    const rampaCerca = (T.feats || []).some((f) => f.t === 'water' && spanAt(T, c.s, { s0: f.ramp.s0 - 650, len: 650 + f.ramp.len }) >= 0);
    if (rampaCerca) look = Math.min(look, 7 + Math.floor(speed / 60));
    const i = (c.seg + look) % T.N;
    let lane = b.lane;
    // minas, aceite, barreras y bombas de lava por caer: pasar por el otro lado
    for (const m of W.mines.concat(W.oils, W.barriers, W.bombs)) {
      const dx = m.x - T.xs[i], dy = m.y - T.ys[i];
      if (dx * dx + dy * dy < 150 * 150) { const side = dx * -T.ty[i] + dy * T.tx[i]; lane = side > 0 ? -90 : 90; }
    }
    // obstáculos: esquivar pozos, centrarse en el puente, elegir un lado en la bifurcación
    let saltando = false;
    b.cornisa = false;
    const pozos = [];
    const sLook = T.cum[i];
    for (const f of T.feats || []) {
      if (f.t === 'hole' || f.t === 'post') {
        if (Math.abs(holeGap(T, sLook, f)) < f.r + 190) pozos.push(f);
        continue;
      }
      // hielo que se está rajando o ya abierto: como un pozo
      if (f.t === 'hielofino') {
        const ttb = W.raceStart ? W.time - W.raceStart : 0;
        if (Math.abs(holeGap(T, sLook, f)) < f.r + 190 && (hieloAt(f, ttb) > 0 || hieloAt(f, ttb + 1) > 0)) pozos.push(f);
        continue;
      }
      // autoelevador: un poste que está donde está ahora
      if (f.t === 'grua') {
        const ttb = W.raceStart ? W.time - W.raceStart : 0;
        if (Math.abs(holeGap(T, sLook, f)) < f.r + 190) {
          const gr = gruaAt(f, ttb + 0.4);
          pozos.push({ s: f.s, lat: gr.lat + Math.sign(gr.v || 1) * 25, r: f.r + 45 });   // (con la carga que lleva adelante)
        }
        continue;
      }
      if (f.t === 'water') {
        // (un corte sólo del medio: si eligió el desvío, no hay rampa que buscar)
        if (f.solo && b.desvio && b.desvio.va) continue;
        // desde bastante antes se pone en la línea de la rampa que le queda más cerca
        const antes = { s0: f.ramp.s0 - 650, len: 650 + f.ramp.len + f.len };
        if (spanAt(T, c.s, antes) >= 0 || spanAt(T, sLook, f) >= 0 || spanAt(T, sLook, f.ramp) >= 0) {
          const cur = (c.x - T.xs[c.seg]) * -T.ty[c.seg] + (c.y - T.ys[c.seg]) * T.tx[c.seg];
          let r = f.ramps[0];
          for (const q of f.ramps) if (Math.abs(q.lat - cur) < Math.abs(r.lat - cur)) r = q;
          if (!b.rampa || b.rampa.f !== f) b.rampa = { f, r };     // la elige una vez y no cambia de idea
          lane = b.rampa.r.lat; saltando = true;
        }
        continue;
      }
      // la bola que viene rodando: si está cerca, correrse de su línea
      if (f.t === 'bola') {
        const ttb = W.raceStart ? W.time - W.raceStart : 0;
        const bo = bolaAt(f, ttb + 0.3);
        if (bo) {
          let ds = f.s0 + bo.d - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
          if (ds > -500 && ds < 250) pozos.push({ s: f.s0 + bo.d, lat: bo.lat, r: f.r + 30 });
        }
        continue;
      }
      // el tráfico: un pozo que se mueve (donde va a estar en un ratito)
      if (f.t === 'trafico') {
        const ttb = W.raceStart ? W.time - W.raceStart : 0;
        for (let k = 0; k < f.n; k++) {
          const v = traficoAt(f, ttb + 0.35, k);
          if (!v.enCalle) continue;
          let ds = Math.abs(f.s0 + v.d - sLook) % T.L; if (ds > T.L / 2) ds = T.L - ds;
          if (ds < f.largo / 2 + 200) pozos.push({ s: f.s0 + v.d, lat: v.lat, r: 50 });
        }
        continue;
      }
      if (f.t === 'block') continue;
      const d = spanAt(T, sLook, f);
      if (d < 0) continue;
      if (f.t === 'desvio') {
        // cada bot elige una vez por vuelta si va por el desvío o por el medio
        b.desvio = b.desvio || {};
        const clave = Math.round(f.s0) + ':' + Math.floor(c.prog / T.L);
        if (b.desvio.k !== clave) b.desvio = { k: clave, va: Math.random() < 0.45 };
        const D = desvioAt(f, d);
        if (b.desvio.va) lane = f.sg * D.c;
        else if (lane * f.sg > ROAD - 40) lane = f.sg * (ROAD - 40);
        continue;
      }
      if (f.t === 'bridge') lane = clamp(lane, -(f.w - 32), f.w - 32);
      else if (f.t === 'fork') {
        // por el medio del carril que eligió, aunque la isla esté corrida
        const [wl, wr] = trackWalls(T, sLook);
        lane = b.forkSide < 0 ? (-wl + f.off - f.w) / 2 : (f.off + f.w + wr) / 2;
      } else if (f.t === 'narrow') lane = clamp(lane, -(narrowHalf(f, d) - 50), narrowHalf(f, d) - 50);
      else if (f.t === 'zone') {
        const rl = Math.min(zoneRoad(f, d, -1), zoneWall(f, d, -1) - 30) - 35;
        const rr = Math.min(zoneRoad(f, d, 1), zoneWall(f, d, 1) - 30) - 35;
        if (!T.feats.some((o) => o.t === 'fork' && spanAt(T, sLook, o) >= 0)) lane = clamp(lane, -rl, rr);
        if (f.open && f.both) { lane = clamp(lane, -(f.edge - 105), f.edge - 105); b.cornisa = true; }   // por el medio de la cornisa
        else if (f.open) lane = f.side > 0 ? Math.min(lane, f.edge - 190) : Math.max(lane, -(f.edge - 190));   // lejos del agua
      }
    }
    // calle cortada: ir por el lado libre del próximo bloque (o del que tiene al lado)
    let blk = null, bd = Infinity;
    const tt = W.raceStart ? W.time - W.raceStart : 0;
    for (const f of T.feats || []) {
      // (los pistones se esquivan como las vallas, por el lado que no tienen)
      if ((f.t !== 'block' && f.t !== 'piston') || !f.side) continue;
      let d = f.s0 - c.s;
      if (d > T.L / 2) d -= T.L; else if (d < -T.L / 2) d += T.L;
      if (d > -f.len - 12 && d < 560 && d < bd) { bd = d; blk = f; }
    }
    if (blk) lane = blk.side < 0 ? (blk.lb + ROAD) / 2 + 8 : (blk.la - ROAD) / 2 - 8;
    // peaje: ir al carril con la barrera levantada (o que se levanta antes)
    b.stop = false;
    for (const f of T.feats || []) {
      if (f.t === 'barrera' && f.i === 0) {
        const d = spanAt(T, c.s, { s0: f.s0 - 750, len: 760 + f.len });
        if (d < 0) continue;
        const cur = (c.x - T.xs[c.seg]) * -T.ty[c.seg] + (c.y - T.ys[c.seg]) * T.tx[c.seg];
        const llega = Math.max(0, 750 - d) / Math.max(150, speed);     // en cuánto llega a la barrera
        const gates = T.feats.filter((q) => q.t === 'barrera' && q.s0 === f.s0);
        let mejor = null, nota = -Infinity;
        for (const q of gates) {
          const abierta = barreraAt(q, tt + llega) < 0.3 && barreraAt(q, tt + llega + 0.3) < 0.3;
          const n = (abierta ? 1000 : 0) - Math.abs((q.la + q.lb) / 2 - cur);
          if (n > nota) { nota = n; mejor = q; }
        }
        if (mejor) lane = (mejor.la + mejor.lb) / 2;
        // si la que eligió está cerrada y ya está encima, espera
        if (mejor && barreraAt(mejor, tt) > 0.3 && llega < 0.5) b.stop = true;
      }
      // puente levadizo: se tira sólo si va a llegar con la hoja hecha rampa, o
      // si va a cruzar entero con el puente bajo; si no, espera antes de la bisagra
      if (f.t === 'levadizo') {
        const d = spanAt(T, c.s, { s0: f.s0 - 600, len: 600 + 30 });
        if (d < 0) continue;
        const llega = Math.max(0, 600 - d) / Math.max(200, speed), cruza = f.len / Math.max(250, speed);
        const a0 = levadizoAt(f, tt + llega).a * LEV_ANG;
        const rampa = a0 >= 0.1 && a0 <= LEV_RAMPA * 0.9;
        let bajo = true;
        for (let q = 0; q <= 4; q++) if (levadizoAt(f, tt + llega + (cruza * q) / 4).a > 0.06) bajo = false;
        if (!rampa && !bajo && 600 - d < 380) b.stop = true;
        else if (rampa) lane = 0;
      }
      // paso a nivel: si viene el tren, frena antes de las vías
      if (f.t === 'tren') {
        const d = spanAt(T, c.s, { s0: f.s0 - 520, len: 520 });
        const tr = trenAt(f, tt);
        if (d >= 0 && tr.warn && (tr.active ? Math.abs(tr.x) < f.largo / 2 + 400 || Math.sign(tr.x) !== Math.sign(f.dir) : true)) b.stop = true;
      }
    }
    if (pozos.length) {
      // probar carriles y quedarse con el que pase más lejos de todos los pozos;
      // si dos dan igual, el que le queda más cerca de donde va ahora (cruzar
      // por arriba del pozo para ir al otro lado es tirarse adentro)
      const cur = (c.x - T.xs[c.seg]) * -T.ty[c.seg] + (c.y - T.ys[c.seg]) * T.tx[c.seg];
      let mejor = lane, hueco = -1e9;
      // en una plaza o una explanada hay más lugar para esquivar
      const [wl, wr] = trackWalls(T, sLook);
      const lo = wl > WALL + 1 ? -(wl - 70) : -125, hi = wr > WALL + 1 ? wr - 70 : 125;
      const carriles = [];
      for (let k = 0; k <= 8; k++) carriles.push(lo + ((hi - lo) * k) / 8);
      // y lejos de la isla, si hay una
      const isla = T.feats.find((o) => o.t === 'fork' && spanAt(T, sLook, o) >= 0);
      // (o la del desvío: de a hasta b, del lado que se abre)
      const dv = T.feats.find((o) => o.t === 'desvio' && spanAt(T, sLook, o) >= 0);
      const DV = dv ? desvioAt(dv, spanAt(T, sLook, dv)) : null;
      if (DV && DV.isla) for (const L of [dv.sg * (DV.c - 20), dv.sg * DV.c, dv.sg * (DV.c + 20)]) carriles.push(L);
      // cualquier carril que pase con margen sirve: se queda con el más cercano
      // (irse al otro extremo de una plaza es cruzar por arriba de los pozos)
      for (const L of carriles.concat([cur])) {
        let d = 1e9;
        for (const f of pozos) d = Math.min(d, Math.abs(L - f.lat) - f.r);
        if (isla) d = Math.min(d, Math.abs(L - isla.off) - isla.w - 30);
        if (DV && DV.isla) { const q = L * dv.sg; if (q > DV.a - 60 && q < DV.b + 60) d = Math.min(d, -100); }
        const margen = 70 + (W.wind ? W.wind.k * 70 : 0);   // con viento, más lejos
        const nota = d >= margen ? 1000 - Math.abs(L - cur) : d;
        if (nota > hueco) { hueco = nota; mejor = L; }
      }
      lane = mejor;
    }
    tx = T.xs[i] - T.ty[i] * lane; ty = T.ys[i] + T.tx[i] * lane;
    // salto en diagonal: en los últimos metros antes de la rampa ya apunta al
    // aterrizaje del otro lado, así sale cruzado
    for (const f of T.feats || []) {
      if (f.t !== 'water' || !f.pad) continue;
      if (spanAt(T, c.s, { s0: f.ramp.s0 - 170, len: 170 + f.ramp.len }) < 0) continue;
      const p = pointAt(T, f.pad.s0 + 110);
      tx = p.x + p.nx * f.pad.lat; ty = p.y + p.ny * f.pad.lat;
    }
    // atajos: en cada vuelta decide si se anima (los mejores, más seguido); si
    // va, desde unos metros antes apunta al hueco, para el lado que sale
    const vuelta = Math.floor(c.prog / T.L);
    for (const f of T.feats || []) {
      if (f.t !== 'atajo' || c.atj) continue;
      if (spanAt(T, c.s, { s0: f.s0 - 520, len: 520 + f.len * 0.6 }) < 0) continue;
      if (!b.atajo || b.atajo.f !== f || b.atajo.vuelta !== vuelta) b.atajo = { f, vuelta, va: Math.random() < 0.2 + 0.4 * (b.skill || 0) };
      if (!b.atajo.va) continue;
      if (f.modo === 'salto') { tx = f.lx + f.hx * 300; ty = f.ly + f.hy * 300; }
      else { tx = f.lx + (f.px - f.lx) * 0.3; ty = f.ly + (f.py - f.ly) * 0.3; }
      saltando = true;
    }
    // por el camino de tierra: derecho a la otra punta y, de ahí, para donde sigue la calle
    if (c.atj) {
      const f = c.atj, fin = c.atjPu ? f.i : f.j, ex = c.atjPu ? f.lx : f.px, ey = c.atjPu ? f.ly : f.py;
      tx = ex + T.tx[fin] * 220; ty = ey + T.ty[fin] * 220; saltando = true;
    }
    const j = (c.seg + look * 2) % T.N;
    const dot = T.tx[c.seg] * T.tx[j] + T.ty[c.seg] * T.ty[j];
    if (!saltando && dot < 0.35 && speed > 330 + 80 * b.skill) brake = true;
    // en la cornisa no hay pared que te ataje: las curvas, más despacio
    if (b.cornisa && !saltando && dot < 0.75 && speed > 300 + 60 * b.skill) brake = true;
    if (enObra && speed > 360 + 70 * b.skill) brake = true;
  } else {
    const A = W.map;
    let target = null;
    const meta = W.game !== 'battle' ? botGameTarget(W, c) : null;
    if (meta) target = meta;
    if (!c.item && c.roll <= 0) {
      let bd = meta ? 320 : Infinity;              // en los minijuegos, sólo cajas que le quedan de paso
      for (const bx of W.boxes) {
        if (!bx.active) continue;
        const d = Math.hypot(bx.x - c.x, bx.y - c.y);
        // (y adelante: si la tiene al costado, termina dando vueltas alrededor)
        if (meta && Math.abs(angNorm(Math.atan2(bx.y - c.y, bx.x - c.x) - c.a)) > 0.6) continue;
        if (d < bd) { bd = d; target = bx; }
      }
    }
    if (!target && !c.anti) {
      let bd = Infinity;
      for (const bx of W.abox) if (bx.active) { const d = Math.hypot(bx.x - c.x, bx.y - c.y); if (d < bd) { bd = d; target = bx; } }
    }
    if (!target) {
      let bd = Infinity;
      for (const o of W.cars) if (o !== c && o.alive) { const d = Math.hypot(o.x - c.x, o.y - c.y); if (d < bd) { bd = d; target = o; } }
    }
    tx = target ? target.x + (target.vx || 0) * 0.3 : A.w / 2;
    ty = target ? target.y + (target.vy || 0) * 0.3 : A.h / 2;
    const px = c.x + Math.cos(c.a) * 200, py = c.y + Math.sin(c.a) * 200;
    let danger;
    if (W.game === 'sumo') {
      // el peligro es el borde de la plataforma
      danger = Math.hypot(px - A.w / 2, py - A.h / 2) > W.platR - 90;
    } else if (W.game === 'futbol' || (meta && meta.kick)) {
      danger = false;                              // a la pelota (o al que persigue) se va igual, aunque esté contra la pared
    } else {
      danger = px < 120 || py < 120 || px > A.w - 120 || py > A.h - 120;
      for (const k of A.circles) if (Math.hypot(px - k.x, py - k.y) < k.r + 60) danger = true;
      for (const q of A.rects) if (px > q.x - 60 && px < q.x + q.w + 60 && py > q.y - 60 && py < q.y + q.h + 60) danger = true;
    }
    if (W.sdOn && W.game === 'battle' && Math.hypot(c.x - A.w / 2, c.y - A.h / 2) > W.safeR - 220) danger = true;
    if (danger) { tx = A.w / 2 + Math.sin(W.time + c.p.color) * 300 * (W.game === 'sumo' ? 0.3 : 1); ty = A.h / 2 + Math.cos(W.time * 0.7 + c.p.color) * 200 * (W.game === 'sumo' ? 0.3 : 1); }
    // cerca del borde de la plataforma, frena para no pasarse
    if (W.game === 'sumo' && Math.hypot(c.x - A.w / 2, c.y - A.h / 2) > W.platR - 260 && speed > 300) brake = true;
    // si el objetivo está cerca y le queda de costado, frena para doblar más
    // cerrado (si no, se queda dando vueltas alrededor sin llegar nunca)
    const dObj = Math.hypot(tx - c.x, ty - c.y), dAng = Math.abs(angNorm(Math.atan2(ty - c.y, tx - c.x) - c.a));
    if (dObj < 520 && dAng > 0.9 && speed > 220) brake = true;
    // en el refugio: cuando ya está adentro, frena y se queda quieto
    const quedarse = meta && meta.stay ? meta.stay : 0;
    const dMeta = quedarse ? Math.hypot(meta.x - c.x, meta.y - c.y) : Infinity;
    if (dMeta < quedarse + 160 && speed > (dMeta < quedarse + 60 ? 40 : 130)) brake = true;
    if (dMeta < quedarse) { inp.l = inp.r = false; inp.b = speed > 20 || !!meta.anchor; b.mag = 0.35; return; }
    // (cerca de donde se quiere quedar, andar despacio no es estar trabado)
    if (speed < 60 && dMeta > quedarse + 160) b.stuckT += dt; else b.stuckT = 0;
    if (b.stuckT > 0.8) { inp.l = true; inp.r = false; inp.b = false; if (b.stuckT > 1.6) b.stuckT = 0; return; }
  }
  // contra el viento: apunta un poco para el lado del que sopla
  if (W.wind) { tx -= W.wind.x * 0.14; ty -= W.wind.y * 0.14; }
  let diff = angNorm(Math.atan2(ty - c.y, tx - c.x) - c.a);
  // adentro del humo o con niebla el bot también maneja a ciegas: le tiembla el volante
  const ciego = c.smk > 0 || c.fog > 0 ? Math.sin(W.time * 5 + c.p.color * 1.7) * 0.5 : 0;
  diff += ciego;
  inp.l = diff < -0.07; inp.r = diff > 0.07; inp.b = brake;
  b.mag = clamp(Math.abs(diff) * 4, 0.35, 1);
  if (c.item) {
    b.itemT -= dt;
    if (b.itemT <= 0 && botWantsItem(W, c)) { inp.fire = true; b.itemT = rand(0.5, 2); }
  }
  if (c.anti) {
    b.antiT -= dt;
    // con el espejo puesto se lo guarda (casi siempre: alguno se olvida y se lo come)
    if (b.antiT <= 0 && (c.esp <= 0 || Math.random() < 0.15)) { inp.fire2 = true; b.antiT = rand(4, 8); }
  }
}

function botWantsItem(W, c) {
  if (c.heldT > 7) return true;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  let ahead = Infinity, behind = Infinity, near = Infinity;
  for (const o of W.cars) {
    if (o === c || !o.alive) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy), cos = (dx * fx + dy * fy) / (d || 1);
    if (cos > 0.75) ahead = Math.min(ahead, d);
    if (cos < -0.5) behind = Math.min(behind, d);
    near = Math.min(near, d);
  }
  switch (c.item) {
    case 'turbo':
      if (W.arena) return ahead < 700;
      { const T = W.map, j = (c.seg + 25) % T.N; return T.tx[c.seg] * T.tx[j] + T.ty[c.seg] * T.ty[j] > 0.9; }
    case 'missile': return ahead < 1100;
    case 'hielo': return ahead < 700;
    case 'mine': case 'oil': case 'barrier': case 'smoke': return behind < 450;
    case 'wave': return near < 150;
    case 'grapple': return !!chooseHookTarget(W, c);   // no lo tira al aire
    case 'shield': return W.missiles.some((m) => m.target === c) || Math.random() < 0.02;
    case 'swap': return !!swapTarget(W, c) && (W.arena || Math.random() < 0.05);   // lo usa cuando hay alguien adelante
    case 'chain': return near < 380;
    case 'magnet': return near < 420;
    case 'bumper': return near < 220;
  }
  return true;
}

// ================================================================== minijuegos
// Fútbol, sumo, papa caliente, pintura, corona y refugios. Usan las mismas
// arenas, los mismos autos y la misma física; cambia el objetivo.
const BALL_R = 46, BALL_M = 0.4, BALL_DRAG = 0.42;
// Sumo: la plataforma flota en un volcán. Se empieza a desmoronar casi enseguida,
// los choques empujan más y por las grietas salen chorros de vapor que te tiran
// para afuera (avisan antes con un círculo rojo).
const SUMO_FROM = 3, SUMO_LEN = 28, SUMO_MIN = 0.34;    // la plataforma se achica
const SUMO_HIT = 1.6;                                   // cuánto más empujan los choques
const GEY_R = 175, GEY_WARN = 1.1, GEY_PUSH = 560;     // chorros de vapor
const geyCada = (t) => Math.max(1.4, 3.2 - t * 0.05);   // cada vez más seguido

function stepGeysers(g, W, dt, t) {
  const A = W.map, cx = A.w / 2, cy = A.h / 2;
  W.geyT -= dt;
  if (t > 2 && W.geyT <= 0) {
    W.geyT = geyCada(t);
    // casi siempre debajo de alguien (si no, nadie se movería), a veces al azar
    const vivos = W.cars.filter((c) => c.alive);
    let x, y;
    if (vivos.length && Math.random() < 0.7) {
      const o = vivos[Math.floor(Math.random() * vivos.length)], a = rand(0, TAU), d = rand(0, 90);
      x = o.x + Math.cos(a) * d; y = o.y + Math.sin(a) * d;
    } else { const a = rand(0, TAU), d = Math.sqrt(Math.random()) * W.platR * 0.85; x = cx + Math.cos(a) * d; y = cy + Math.sin(a) * d; }
    const d = Math.hypot(x - cx, y - cy), lim = Math.max(0, W.platR - 60);
    if (d > lim) { x = cx + ((x - cx) / d) * lim; y = cy + ((y - cy) / d) * lim; }
    W.geys.push({ x: r1(x), y: r1(y), t: GEY_WARN, r: GEY_R });
    ev(g, { e: 'sfx', s: 'gust' });
  }
  for (let i = W.geys.length - 1; i >= 0; i--) {
    const q = W.geys[i];
    q.t -= dt;
    if (q.t > 0) continue;
    W.geys.splice(i, 1);
    ev(g, { e: 'geiser', x: q.x, y: q.y, r: q.r });
    for (const c of W.cars) {
      if (!c.alive) continue;
      const dx = c.x - q.x, dy = c.y - q.y, d = Math.hypot(dx, dy);
      if (d > q.r + CAR_R * 0.5) continue;
      // para afuera del chorro (si estaba justo encima, para afuera de la plataforma)
      let nx, ny;
      if (d > 8) { nx = dx / d; ny = dy / d; } else { const e = Math.hypot(c.x - cx, c.y - cy) || 1; nx = (c.x - cx) / e; ny = (c.y - cy) / e; }
      const k = GEY_PUSH * (0.55 + 0.45 * (1 - d / q.r));
      if (c.shield > 0) { c.shield = 0; c.invuln = 0.35; ev(g, { e: 'block', x: r1(c.x), y: r1(c.y) }); continue; }
      c.vx += nx * k; c.vy += ny * k;
      c.av = clamp(c.av + rand(-4, 4), -11, 11);
      vibrate(g, c.p, [60, 30, 90]);
    }
  }
}

function initGame(W) {
  const A = W.map;
  if (W.game === 'futbol') {
    W.ball = { x: A.w / 2, y: A.h / 2, vx: 0, vy: 0, r: BALL_R, last: null };
    W.goals = [0, 0]; W.kickoff = 0;
  } else if (W.game === 'sumo') {
    W.platR = A.round;
    W.geys = []; W.geyT = 0;
  } else if (W.game === 'papa') {
    W.potato = null; W.potT = 0; W.passCd = 0;
  } else if (W.game === 'pintura') {
    W.pw = Math.ceil(A.w / PAINT_CELL); W.ph = Math.ceil(A.h / PAINT_CELL);
    W.paint = new Uint8Array(W.pw * W.ph);
  } else if (W.game === 'corona') {
    W.crown = { holder: null, x: A.w / 2, y: A.h / 2 - 230, t0: 0 };
    W.crownCd = 0;
  } else if (W.game === 'refugio') {
    // est: 0 = calma (sin plataformas), 1 = cuenta regresiva, 2 = lava (encerrados arriba)
    W.ref = { est: 0, t: 1.2, n: 0, total: 0, zonas: [], lava: false };
    for (const c of W.cars) c.refZ = -1;
  }
  for (const c of W.cars) { c.goals = 0; c.pts = 0; }
}

// ---- refugios: el fondo de un volcán. Cada tanda suben unas plataformas de
// piedra y arranca la cuenta; cuando llega a cero, revienta el volcán y la
// lava tapa todo el piso. El que no está arriba de una plataforma se derrite,
// y los que llegaron tienen que aguantar arriba hasta que la lava baja: la
// plataforma se va desarmando por los bordes y el que se cae (o lo tiran) se derrite.
// La cuenta arranca larga y se va achicando.
const REF_T0 = 8, REF_DT = 0.7, REF_TMIN = 2.4;     // segundos de cuenta: 8, 7.3, 6.6... hasta 2.4
const REF_R0 = 175, REF_RMIN = 115;                 // las plataformas también se achican un poco
const REF_LAVA = 5;                                 // segundos de lava (aguantando arriba)
const REF_ENCOGE = 0.72;                            // con la lava, la plataforma se achica (después del primer segundo)
const REF_HIT = 1.25;                               // y los choques empujan más fuerte
const REF_AMAGUE = 1.6, REF_CALMA = 1.5;            // si nadie llegó el volcán solo amaga; la lava tarda en bajar
const refTiempo = (n) => Math.max(REF_TMIN, REF_T0 - REF_DT * n);
const vivosEn = (W) => W.cars.reduce((n, c) => n + (c.alive ? 1 : 0), 0);
const zonaDe = (W, c) => W.ref.zonas.findIndex((z) => Math.hypot(c.x - z.x, c.y - z.y) < z.r);
function refZonas(W) {
  const A = W.map, R = W.ref;
  const vivos = W.cars.filter((c) => c.alive);
  // con muchos autos hay más plataformas, así se reparten (y se empujan)
  const cant = clamp(Math.ceil(vivos.length / 2), 1, 3);
  const r = Math.max(REF_RMIN, REF_R0 - 8 * R.n);
  R.zonas = [];
  for (let k = 0; k < cant; k++) {
    let best = null, bs = -Infinity;
    for (let i = 0; i < 30; i++) {
      const [x, y] = freeSpot(A, r + 50);
      // lejos de las otras plataformas y sin nadie ya parado encima (hay que moverse)
      let sc = 0;
      for (const z of R.zonas) sc -= Math.max(0, 560 - Math.hypot(x - z.x, y - z.y)) * 3;
      for (const c of vivos) sc -= Math.max(0, r + 220 - Math.hypot(x - c.x, y - c.y)) * 2;
      sc += Math.random() * 60;
      if (sc > bs) { bs = sc; best = { x: r1(x), y: r1(y), r }; }
    }
    R.zonas.push(best);
  }
  R.T = refTiempo(R.n); R.t = R.T; R.est = 1; R.lava = false;
}
// el primer segundo de lava el borde todavía sostiene (para acomodarse el que llegó justo)
const REF_BARANDA = 1;
function refEncerrar(g, W, c) {
  const z = W.ref.zonas[c.refZ];
  if (!z) return;
  const dx = c.x - z.x, dy = c.y - z.y, d = Math.hypot(dx, dy) || 1, lim = z.r - CAR_R * 0.7;
  if (d <= lim) return;
  const nx = dx / d, ny = dy / d;
  c.x = z.x + nx * lim; c.y = z.y + ny * lim;
  const vn = c.vx * nx + c.vy * ny;
  if (vn > 0) {
    c.vx -= 1.4 * vn * nx; c.vy -= 1.4 * vn * ny;
    if (vn > 120) wallFx(g, c, c.x + nx * CAR_R, c.y + ny * CAR_R, vn);
  }
}
function stepRefugio(g, W, dt) {
  const R = W.ref;
  R.t -= dt;
  if (R.est === 1) {
    // el pip de los últimos segundos (y el volcán que retumba)
    const s = Math.ceil(R.t);
    if (s <= 3 && s >= 1 && s !== R.pip) { R.pip = s; ev(g, { e: 'sfx', s: 'tick' }); ev(g, { e: 'sfx', s: 'erupt' }); }
  }
  if (R.est === 2 && R.lava) {
    // la plataforma se desarma por los bordes; el que queda afuera se derrite
    const k = 1 - (1 - REF_ENCOGE) * clamp((REF_LAVA - REF_BARANDA - R.t) / (REF_LAVA - REF_BARANDA), 0, 1);
    for (const z of R.zonas) z.r = z.r0 * k;
    for (const c of W.cars) {
      if (!c.alive) continue;
      if (R.t > REF_LAVA - REF_BARANDA) { refEncerrar(g, W, c); continue; }
      const z = R.zonas[c.refZ];
      if (z && Math.hypot(c.x - z.x, c.y - z.y) < z.r + CAR_R * 0.4) continue;   // (con media rueda afuera todavía aguanta)
      if (zonaDe(W, c) >= 0) { c.refZ = zonaDe(W, c); continue; }
      ev(g, { e: 'quema', x: r1(c.x), y: r1(c.y) });
      eliminate(g, W, c, 'lavaRef');
    }
  }
  if (R.t > 0) return;
  if (R.est === 0) {
    refZonas(W); R.pip = 0;
    ev(g, { e: 'sfx', s: 'zone' });   // (el aviso lo da el HUD con la cuenta)
    return;
  }
  if (R.est === 1) {
    const vivos = W.cars.filter((c) => c.alive);
    for (const c of vivos) c.refZ = zonaDe(W, c);
    const afuera = vivos.filter((c) => c.refZ < 0);
    R.n++; R.total++;
    if (afuera.length === vivos.length) {
      // nadie llegó: el volcán solo amaga (si no, se terminaría sin ganador)
      ev(g, { e: 'sfx', s: 'erupt' });   // (el HUD avisa que amagó)
      for (const c of vivos) c.refZ = -1;
      R.est = 2; R.t = REF_AMAGUE; R.lava = false;
      return;
    }
    // ¡revienta! la lava tapa el piso
    R.est = 2; R.t = REF_LAVA; R.lava = true;
    for (const z of R.zonas) z.r0 = z.r;
    ev(g, { e: 'lava' });
    for (const c of afuera) {
      ev(g, { e: 'quema', x: r1(c.x), y: r1(c.y) });
      eliminate(g, W, c, 'refugio');
    }
    if (!afuera.length) ev(g, { e: 'toast', text: '🌋 ¡Todos arriba! La próxima, más rápido', c: '#7dffb0' });
    return;
  }
  // la lava baja: se hunden las plataformas y al rato salen otras
  for (const c of W.cars) c.refZ = -1;
  R.est = 0; R.t = REF_CALMA; R.zonas = []; R.lava = false;
}

// ---- la corona: se la roba el que choca al que la tiene
function grabCrown(g, W, c) {
  W.crown.holder = c; W.crownCd = 1;
  ev(g, { e: 'sfx', s: 'crown' });
  ev(g, { e: 'toast', text: `👑 ${c.name} tiene la corona`, c: c.color });
  vibrate(g, c.p, [40, 30, 80]);
}
function dropCrown(g, W) {
  const h = W.crown.holder;
  if (!h) return;
  W.crown.holder = null; W.crown.x = h.x; W.crown.y = h.y; W.crown.t0 = 0.8;
  ev(g, { e: 'spk', x: r1(h.x), y: r1(h.y), n: 14, c: '#ffd23f' });
}

// lugar libre adentro de la arena (sin obstáculos)
function freeSpot(A, m) {
  for (let k = 0; k < 40; k++) {
    const x = rand(m, A.w - m), y = rand(m, A.h - m);
    let ok = true;
    for (const q of A.circles) if (Math.hypot(x - q.x, y - q.y) < q.r + m) ok = false;
    for (const q of A.rects) if (x > q.x - m && x < q.x + q.w + m && y > q.y - m && y < q.y + q.h + m) ok = false;
    if (ok) return [x, y];
  }
  return [A.w / 2, A.h / 2 + 300];
}

function gameScore(W, c) {
  if (W.game === 'corona') return Math.floor(c.pts);
  if (W.game === 'futbol') return c.goals;
  if (W.game === 'pintura') {
    const v = W.cars.indexOf(c) + 1;
    let n = 0;
    for (let i = 0; i < W.paint.length; i++) if (W.paint[i] === v) n++;
    return n;
  }
  return 0;
}

// Se terminó el tiempo: se ordena por puntaje (y en el fútbol, por equipo)
function finishByScore(g, W) {
  const sc = new Map(W.cars.map((c) => [c, gameScore(W, c)]));
  if (W.game === 'futbol') {
    const [a, b] = W.goals;
    const ganador = a === b ? -1 : a > b ? 0 : 1;
    W.points = new Map();
    for (const c of W.cars) {
      // los del equipo que ganó se llevan 2, empate 1 cada uno, y el goleador 1 más
      W.points.set(c, ganador < 0 ? 1 : c.team === ganador ? 2 : 0);
    }
    const best = Math.max(...W.cars.map((c) => c.goals));
    if (best > 0) for (const c of W.cars) if (c.goals === best) W.points.set(c, W.points.get(c) + 1);
    W.rank = [...W.cars].sort((x, y) => W.points.get(y) - W.points.get(x) || y.goals - x.goals);
    ev(g, { e: 'toast', text: ganador < 0 ? `¡Empate ${a} a ${b}!` : `¡Gana el equipo ${TEAMS[ganador].name} ${Math.max(a, b)} a ${Math.min(a, b)}!`, c: ganador < 0 ? '#ffffff' : TEAMS[ganador].hex });
  } else {
    W.rank = [...W.cars].sort((x, y) => sc.get(y) - sc.get(x));
  }
  W.winner = W.rank[0];
  W.ending = 1.8; W.over = true;
}

// Saque del medio después de un gol: todos a su mitad y la pelota al centro
function kickoff(W) {
  const A = W.map, B = W.ball;
  B.x = A.w / 2; B.y = A.h / 2; B.vx = 0; B.vy = 0; B.last = null;
  const eq = [[], []];
  for (const c of W.cars) if (c.alive) eq[c.team].push(c);
  eq.forEach((lista, t) => lista.forEach((c, k) => {
    const n = lista.length;
    c.x = t === 0 ? A.w * 0.22 : A.w * 0.78;
    c.y = A.h / 2 + (k - (n - 1) / 2) * 170;
    c.a = t === 0 ? 0 : Math.PI; c.vx = c.vy = c.av = 0; c.spin = 0;
  }));
}

function stepBall(g, W, dt) {
  const A = W.map, B = W.ball;
  B.vx *= Math.exp(-BALL_DRAG * dt); B.vy *= Math.exp(-BALL_DRAG * dt);
  B.x += B.vx * dt; B.y += B.vy * dt;
  const enArco = Math.abs(B.y - A.h / 2) < A.goal / 2 - B.r * 0.3;
  // ¿gol? la pelota entera pasó la línea
  for (const lado of [0, 1]) {
    const adentro = lado === 0 ? B.x < -B.r : B.x > A.w + B.r;
    if (!enArco || !adentro) continue;
    const equipo = lado === 0 ? 1 : 0;        // el arco izquierdo es del equipo 0
    W.goals[equipo]++;
    const autor = B.last;
    if (autor && autor.team === equipo) autor.goals++;
    ev(g, { e: 'goal', t: equipo, x: r1(B.x), y: r1(B.y) });
    ev(g, { e: 'toast', text: autor ? (autor.team === equipo ? `⚽ ¡Gol de ${autor.name}!` : `⚽ Gol en contra de ${autor.name}`) : '⚽ ¡Gol!', c: TEAMS[equipo].hex });
    W.kickoff = 1.2;
    kickoff(W);
    return;
  }
  // paredes (salvo la boca del arco) y el fondo del arco
  const e = 0.78;
  // por la boca del arco la pelota pasa; en el resto de la línea de fondo rebota
  if (!enArco && B.x < B.r) { B.x = B.r; B.vx = Math.abs(B.vx) * e; }
  if (!enArco && B.x > A.w - B.r) { B.x = A.w - B.r; B.vx = -Math.abs(B.vx) * e; }
  if (B.y < B.r) { B.y = B.r; B.vy = Math.abs(B.vy) * e; }
  if (B.y > A.h - B.r) { B.y = A.h - B.r; B.vy = -Math.abs(B.vy) * e; }
  // contra los autos: la pelota pesa menos, así que sale despedida
  for (const c of W.cars) {
    if (!c.alive) continue;
    const dx = B.x - c.x, dy = B.y - c.y, d = Math.hypot(dx, dy), m = B.r + 22;
    if (d >= m || d < 1e-6) continue;
    const nx = dx / d, ny = dy / d;
    B.x = c.x + nx * m; B.y = c.y + ny * m;
    const vn = (B.vx - c.vx) * nx + (B.vy - c.vy) * ny;
    if (vn < 0) {
      const j = (-(1 + 0.85) * vn) / (1 + 1 / BALL_M);
      const extra = c.turbo > 0 ? 1.35 : 1;          // con turbo se patea más fuerte
      B.vx += (j / BALL_M) * nx * extra; B.vy += (j / BALL_M) * ny * extra;
      c.vx -= j * nx * 0.6; c.vy -= j * ny * 0.6;
      if (-vn > 250) ev(g, { e: 'kick', v: r1(-vn) });
    }
    B.last = c;
  }
}

function sumoFall(g, W, c) {
  ev(g, { e: 'splash', x: r1(c.x), y: r1(c.y), k: 0, c: c.color });
  ev(g, { e: 'sfx', s: 'fall' });
  eliminate(g, W, c, 'plataforma');
  if (c.alive) { c.x = W.map.w / 2; c.y = W.map.h / 2; c.vx = c.vy = c.av = 0; c.invuln = 1.2; }  // el último no se cae
}

function potatoBoom(g, W) {
  const c = W.potato;
  ev(g, { e: 'boom', x: r1(c.x), y: r1(c.y) });
  ev(g, { e: 'spk', x: r1(c.x), y: r1(c.y), n: 20, c: '#ff5a1a' });
  eliminate(g, W, c, 'bomba');
  W.potato = null;
}
function givePotato(g, W, c, de) {
  W.potato = c; W.passCd = 0.7;
  c.invuln = 0;
  ev(g, { e: 'sfx', s: 'potato' });
  ev(g, { e: 'spk', x: r1(c.x), y: r1(c.y), n: 10, c: '#ff3a1a' });
  vibrate(g, c.p, [60, 40, 60]);
  if (!de) ev(g, { e: 'toast', text: `🧨 ¡${c.name} tiene la bomba!`, c: c.color });
}

// cada paso de los minijuegos (antes de las reglas)
function stepGame(g, W, dt) {
  const A = W.map, t = W.time - W.raceStart;
  if (W.game === 'futbol') {
    if (W.kickoff > 0) W.kickoff -= dt;
    stepBall(g, W, dt);
  } else if (W.game === 'sumo') {
    W.platR = A.round * (1 - (1 - SUMO_MIN) * clamp((t - SUMO_FROM) / SUMO_LEN, 0, 1));
    // si igual nadie se cae, después de un rato la plataforma desaparece del todo
    const fin = SUMO_FROM + SUMO_LEN + 8;
    if (t > fin) W.platR = A.round * SUMO_MIN * (1 - clamp((t - fin) / 12, 0, 1));
    if (t > SUMO_FROM && !W.sdOn) { W.sdOn = true; ev(g, { e: 'toast', text: '¡La plataforma se desmorona!', c: '#ff4d4d' }); ev(g, { e: 'sfx', s: 'sudden' }); }
    stepGeysers(g, W, dt, t);
    for (const c of W.cars) {
      if (!c.alive || c.air > 0) continue;
      if (Math.hypot(c.x - A.w / 2, c.y - A.h / 2) > W.platR + CAR_R * 0.3) sumoFall(g, W, c);
    }
  } else if (W.game === 'papa') {
    W.passCd = Math.max(0, W.passCd - dt);
    const vivos = W.cars.filter((c) => c.alive);
    if (!W.potato && vivos.length > 1 && t > 1.5) {
      givePotato(g, W, vivos[Math.floor(Math.random() * vivos.length)]);
      W.potT = rand(9, 13) * (vivos.length > 3 ? 1 : 0.8);
    }
    if (W.potato) {
      if (!W.potato.alive) W.potato = null;
      else { W.potT -= dt; if (W.potT <= 0) potatoBoom(g, W); }
    }
  } else if (W.game === 'pintura') {
    for (let k = 0; k < W.cars.length; k++) {
      const c = W.cars[k];
      if (!c.alive) continue;
      const cx = Math.floor(c.x / PAINT_CELL), cy = Math.floor(c.y / PAINT_CELL);
      for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
        if (i < 0 || j < 0 || i >= W.pw || j >= W.ph) continue;
        const mx = (i + 0.5) * PAINT_CELL, my = (j + 0.5) * PAINT_CELL;
        if ((mx - c.x) ** 2 + (my - c.y) ** 2 < 62 * 62) W.paint[j * W.pw + i] = k + 1;
      }
    }
  } else if (W.game === 'refugio') {
    stepRefugio(g, W, dt);
  } else if (W.game === 'corona') {
    W.crownCd = Math.max(0, W.crownCd - dt);
    const cr = W.crown;
    if (cr.holder && !cr.holder.alive) dropCrown(g, W);
    if (cr.holder) cr.holder.pts += dt;
    else {
      cr.t0 = Math.max(0, cr.t0 - dt);
      if (cr.t0 <= 0) for (const c of W.cars) if (c.alive && Math.hypot(c.x - cr.x, c.y - cr.y) < CAR_R + 28) { grabCrown(g, W, c); break; }
    }
  }
}

// lo que busca cada bot según el juego (null = se arregla solo)
function botGameTarget(W, c) {
  const A = W.map, cx = A.w / 2, cy = A.h / 2;
  const masCerca = (lista) => { let best = null, bd = Infinity; for (const o of lista) { const d = Math.hypot(o.x - c.x, o.y - c.y); if (d < bd) { bd = d; best = o; } } return best; };
  const otros = W.cars.filter((o) => o !== c && o.alive);
  if (W.game === 'futbol') {
    const B = W.ball, gx = c.team === 0 ? A.w + 200 : -200, gy = cy;  // el arco al que patea
    const dx = B.x - gx, dy = B.y - gy, d = Math.hypot(dx, dy) || 1;
    const atrasX = B.x + (dx / d) * 110, atrasY = B.y + (dy / d) * 110;   // detrás de la pelota
    if (Math.hypot(c.x - atrasX, c.y - atrasY) > 130) return { x: atrasX, y: atrasY, kick: false };
    return { x: B.x - (dx / d) * 60, y: B.y - (dy / d) * 60, kick: true };
  }
  if (W.game === 'sumo') {
    // si está encima de un chorro que avisa, se corre (para el lado del medio)
    for (const q of W.geys) {
      const dx = c.x - q.x, dy = c.y - q.y, d = Math.hypot(dx, dy);
      if (d > q.r + 50 || q.t > GEY_WARN - (0.3 + 1.5 * (1 - c.bot.skill))) continue;   // (los torpes tardan en verlo)
      const sx = q.x + (dx / (d || 1)) * (q.r + 150), sy = q.y + (dy / (d || 1)) * (q.r + 150);
      return { x: (sx + cx) / 2, y: (sy + cy) / 2, safe: true };
    }
    if (Math.hypot(c.x - cx, c.y - cy) > W.platR - 240) return { x: cx, y: cy, safe: true };
    const o = masCerca(otros);
    return o ? { x: o.x + o.vx * 0.25, y: o.y + o.vy * 0.25 } : { x: cx, y: cy };
  }
  if (W.game === 'papa') {
    if (W.potato === c) { const o = masCerca(otros); return o ? { x: o.x + o.vx * 0.3, y: o.y + o.vy * 0.3, kick: true } : null; }
    const h = W.potato;
    if (!h) return { x: cx, y: cy };
    const dx = c.x - h.x, dy = c.y - h.y, d = Math.hypot(dx, dy) || 1;
    if (d > 900) return null;
    return { x: clamp(c.x + (dx / d) * 500, 200, A.w - 200), y: clamp(c.y + (dy / d) * 500, 200, A.h - 200) };
  }
  if (W.game === 'pintura') {
    const b = c.bot, v = W.cars.indexOf(c) + 1;
    b.paintT = (b.paintT || 0) - 1 / 60;
    if (!b.paintTo || b.paintT <= 0 || Math.hypot(c.x - b.paintTo.x, c.y - b.paintTo.y) < 90) {
      let best = null, bd = Infinity;
      for (let k = 0; k < 14; k++) {
        const i = Math.floor(Math.random() * W.pw), j = Math.floor(Math.random() * W.ph);
        if (W.paint[j * W.pw + i] === v) continue;
        const x = (i + 0.5) * PAINT_CELL, y = (j + 0.5) * PAINT_CELL;
        if (x < 150 || y < 150 || x > A.w - 150 || y > A.h - 150) continue;
        const d = Math.hypot(x - c.x, y - c.y) + (W.paint[j * W.pw + i] ? -150 : 0);  // pisar color ajeno vale más
        if (d < bd) { bd = d; best = { x, y }; }
      }
      b.paintTo = best || { x: cx, y: cy }; b.paintT = 2;
    }
    return b.paintTo;
  }
  if (W.game === 'refugio') {
    const R = W.ref, b = c.bot;
    if (R.est === 0) {
      // sin zonas: se queda dando vueltas cerca del medio, que de ahí llega a cualquier lado
      const a = c.p.color * 1.7 + W.time * 0.5;
      return { x: cx + Math.cos(a) * 380, y: cy + Math.sin(a) * 240 };
    }
    // con lava: se aguanta en el medio de la plataforma donde lo agarró (o no hace nada, si el volcán amagó)
    if (R.est === 2) {
      const z = R.zonas[c.refZ];
      if (!z) return null;
      // algunos, pasado el primer segundo, van a tirar al rival que comparte la plataforma
      if (b.atkN !== R.total) { b.atkN = R.total; b.atk = Math.random() < (vivosEn(W) <= 3 ? 0.7 : 0.4); }
      if (b.atk && R.lava && R.t < REF_LAVA - REF_BARANDA) {
        let v = null, vd = Infinity;
        for (const o of W.cars) if (o !== c && o.alive && o.refZ === c.refZ) { const d = Math.hypot(o.x - c.x, o.y - c.y); if (d < vd) { vd = d; v = o; } }
        if (v) {
          // apunta un poco más allá del rival, para el lado del borde
          const dx = v.x - z.x, dy = v.y - z.y, d = Math.hypot(dx, dy) || 1;
          return { x: v.x + (dx / d) * 40, y: v.y + (dy / d) * 40, kick: true };
        }
      }
      // si no, se va para el medio y ahí se clava frenando
      return { x: z.x, y: z.y, kick: true, stay: z.r * 0.3, anchor: true };
    }
    if (b.refN !== R.total) {
      // tanda nueva: tarda un poquito en reaccionar y elige la zona más cercana
      b.refN = R.total; b.refT = rand(0.15, 0.7);
      let bi = 0, bd = Infinity;
      R.zonas.forEach((z, i) => { const d = Math.hypot(z.x - c.x, z.y - c.y) + rand(0, 120); if (d < bd) { bd = d; bi = i; } });
      b.refZ = bi;
    }
    b.refT -= 1 / 60;
    if (b.refT > 0 && R.est === 1) return null;
    const z = R.zonas[b.refZ] || R.zonas[0];
    if (!z) return null;
    const a = c.p.color * 1.3;
    const x = z.x + Math.cos(a) * z.r * 0.3, y = z.y + Math.sin(a) * z.r * 0.3;
    return { x, y, kick: Math.hypot(z.x - c.x, z.y - c.y) < z.r + 260, stay: z.r * 0.5 };
  }
  if (W.game === 'corona') {
    const cr = W.crown;
    if (cr.holder === c) {
      // escapar del que más cerca tiene
      const o = masCerca(otros);
      if (!o) return null;
      const dx = c.x - o.x, dy = c.y - o.y, d = Math.hypot(dx, dy) || 1;
      return { x: clamp(c.x + (dx / d) * 500, 220, A.w - 220), y: clamp(c.y + (dy / d) * 500, 220, A.h - 220) };
    }
    const h = cr.holder;
    return h ? { x: h.x + h.vx * 0.3, y: h.y + h.vy * 0.3, kick: true } : { x: cr.x, y: cr.y, kick: true };
  }
  return null;
}

// ------------------------------------------------------------------ paso del mundo
function stepWorld(g, W, dt) {
  W.time += dt;
  const live = g.phase === 'race' || g.phase === 'roundover' || g.phase === 'matchover';
  for (const c of W.cars) {
    if (!c.alive) continue;
    if (c.cae > 0) { if (live) stepCaida(g, W, c, dt); continue; }
    if (c.bot) botThink(W, c, dt);
    if (!live) { c.p.input.fire = false; continue; }
    if (c.p.input.fire) { c.p.input.fire = false; useItem(g, W, c); }
    if (c.p.input.fire2) { c.p.input.fire2 = false; useAnti(g, W, c); }
    stepCar(g, W, c, dt);
    if (W.game === 'sumo') {
      // la plataforma no tiene paredes: el borde de la arena es lejísimo
    } else if (W.arena) {
      const imp = arenaConstrain(c, W.map, CAR_R, 0.45);
      if (imp > 0) wallFx(g, c, c.x, c.y, imp);
      // refugios: con la lava abajo, no se puede bajar de la plataforma
    } else if (c.atj) stepCamino(g, W, c);      // por el camino de tierra de un atajo
    else trackConstrain(g, W, c);
  }
  if (live) carCollisions(g, W);
  if (live && g.phase === 'race' && !W.over && W.game !== 'race' && W.game !== 'battle') stepGame(g, W, dt);

  // cajas
  for (const b of W.boxes) {
    if (!b.active) { b.t -= dt; if (b.t <= 0) b.active = true; continue; }
    for (const c of W.cars) {
      if (!c.alive || c.item || c.roll > 0) continue;
      if ((c.x - b.x) ** 2 + (c.y - b.y) ** 2 < (CAR_R + 22) ** 2) {
        b.active = false; b.t = W.arena ? 5 : 7;
        c.roll = 0.7; c.rollItem = rollItem(W, c);
        ev(g, { e: 'pick', x: b.x, y: b.y });
        break;
      }
    }
  }

  // cajas negras (anti-poderes)
  for (const b of W.abox) {
    if (!b.active) { b.t -= dt; if (b.t <= 0) b.active = true; continue; }
    for (const c of W.cars) {
      if (!c.alive || c.anti) continue;
      if ((c.x - b.x) ** 2 + (c.y - b.y) ** 2 < (CAR_R + 22) ** 2) {
        b.active = false; b.t = W.arena ? 8 : 11;
        c.anti = rollAnti();
        ev(g, { e: 'apick', x: b.x, y: b.y });
        vibrate(g, c.p, 40);
        break;
      }
    }
  }

  // ganchos: la soga sale, engancha y te lleva hasta el otro auto
  for (let i = W.hooks.length - 1; i >= 0; i--) {
    const h = W.hooks[i];
    h.t += dt; h.life -= dt;
    const c = h.owner, o = h.target;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy) || 1;
    if (h.life <= 0 || !c.alive || !o.alive || c.spin > 0 || d > 2600) { W.hooks.splice(i, 1); continue; }
    if (d < 110) {                                  // llegó: lo suelta con envión
      c.turbo = Math.max(c.turbo, 0.5);
      ev(g, { e: 'sfx', s: 'hookHit' });
      vibrate(g, c.p, 60);
      W.hooks.splice(i, 1); continue;
    }
    if (h.t > 0.18) {                               // la soga tardó en llegar
      if (!h.hit) { h.hit = true; ev(g, { e: 'spk', x: r1(o.x), y: r1(o.y), n: 8, c: '#ffd34d' }); }
      const nx = dx / d, ny = dy / d;
      const want = 1300 * (c.offroad ? 0.7 : 1);
      const k = Math.min(1, 3.4 * dt);
      c.vx += (nx * want - c.vx) * k;
      c.vy += (ny * want - c.vy) * k;
      c.a = angNorm(c.a + clamp(angNorm(Math.atan2(ny, nx) - c.a), -5 * dt, 5 * dt));
      c.av *= 0.82;
    }
  }

  // bolas de hielo
  for (let i = W.hielos.length - 1; i >= 0; i--) {
    const m = W.hielos[i];
    m.age += dt; m.life -= dt;
    // (en la pista sigue la calle de a poco, como el misil que perdió el objetivo)
    // (por el mismo carril por el que se tiró: no se va al medio de la calle)
    if (!W.arena && m.age > 0.1) { const T = W.map, k = (m.seg + 10) % T.N, kx = T.xs[k] - T.ty[k] * m.lat, ky = T.ys[k] + T.tx[k] * m.lat; m.a = angNorm(m.a + clamp(angNorm(Math.atan2(ky - m.y, kx - m.x) - m.a), -2.2 * dt, 2.2 * dt)); }
    m.x += Math.cos(m.a) * m.v * dt; m.y += Math.sin(m.a) * m.v * dt;
    let boom = m.life <= 0;
    if (!W.arena) {
      const pr = project(W.map, m.x, m.y, m.seg, 10);
      m.seg = pr.seg; m.z = elevAt(W.map, pr.s);
      if (Math.abs(pr.lat) > (trackWalls(W.map, pr.s)[pr.lat < 0 ? 0 : 1] || WALL) - 4) boom = true;
    } else {
      const o = { x: m.x, y: m.y, vx: 0, vy: 0 };
      arenaConstrain(o, W.map, 6, 0);
      if (Math.abs(o.x - m.x) > 0.01 || Math.abs(o.y - m.y) > 0.01) boom = true;
    }
    for (const c of W.cars) {
      if (!c.alive || (c === m.owner && m.age < 0.5) || Math.abs(c.z - (m.z || 0)) > 35) continue;
      if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 < (CAR_R + 12) ** 2) { boom = true; break; }
    }
    if (boom) { congelar(g, W, m); W.hielos.splice(i, 1); }
  }
  // misiles
  for (let i = W.missiles.length - 1; i >= 0; i--) {
    const m = W.missiles[i];
    m.age += dt; m.life -= dt;
    // dirigido, pero no tanto: gira despacio y sólo mientras tenga al objetivo
    // más o menos de frente; si lo esquivás de costado, lo pierde para siempre
    let sigue = false;
    if (m.target && m.target.alive && m.age > 0.12 && !m.perdido) {
      const want = Math.atan2(m.target.y - m.y, m.target.x - m.x);
      const err = angNorm(want - m.a);
      if (Math.abs(err) < MISSILE_CONE) { m.a += clamp(err, -MISSILE_TURN * dt, MISSILE_TURN * dt); sigue = true; }
      else m.perdido = true;
    }
    if (!sigue && !W.arena && m.age > 0.12) {
      const T = W.map, k = (m.seg + 10) % T.N;
      m.a += clamp(angNorm(Math.atan2(T.ys[k] - m.y, T.xs[k] - m.x) - m.a), -3 * dt, 3 * dt);
    }
    m.a = angNorm(m.a);
    m.x += Math.cos(m.a) * m.v * dt; m.y += Math.sin(m.a) * m.v * dt;
    let boom = m.life <= 0;
    if (!W.arena) {
      const pr = project(W.map, m.x, m.y, m.seg, 10);
      m.seg = pr.seg;
      m.z = elevAt(W.map, pr.s);
      if (Math.abs(pr.lat) > WALL - 4) boom = true;
    } else {
      const o = { x: m.x, y: m.y, vx: 0, vy: 0 };
      arenaConstrain(o, W.map, 6, 0);
      if (Math.abs(o.x - m.x) > 0.01 || Math.abs(o.y - m.y) > 0.01) boom = true;
    }
    for (const c of W.cars) {
      if (!c.alive || (c === m.owner && m.age < 0.5)) continue;
      if (Math.abs(c.z - (m.z || 0)) > 35) continue;
      if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 < (CAR_R + 9) ** 2) { hit(g, W, c, 'missile', m.x - Math.cos(m.a) * 30, m.y - Math.sin(m.a) * 30); boom = true; break; }
    }
    if (boom) { ev(g, { e: 'boom', x: r1(m.x), y: r1(m.y) }); W.missiles.splice(i, 1); }
  }

  // minas
  for (let i = W.mines.length - 1; i >= 0; i--) {
    const m = W.mines[i];
    m.arm -= dt; m.ownArm -= dt; m.life -= dt;
    let boom = false;
    for (const c of W.cars) {
      if (!c.alive) continue;
      if (c.air > 0) continue;                   // la mina no alcanza al que está volando
      if (c === m.owner ? m.ownArm > 0 : m.arm > 0) continue;
      if (Math.abs(c.z - m.z) > 30) continue;
      if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 < (CAR_R + 13) ** 2) { explotar(g, W, m.x, m.y, m.z, c); boom = true; break; }
    }
    for (const o of W.missiles) if ((o.x - m.x) ** 2 + (o.y - m.y) ** 2 < 24 * 24) boom = true;
    if (boom) { ev(g, { e: 'boom', x: r1(m.x), y: r1(m.y) }); W.mines.splice(i, 1); }
    else if (m.life <= 0) { ev(g, { e: 'spk', x: r1(m.x), y: r1(m.y), n: 6, c: '#888888' }); W.mines.splice(i, 1); }
  }

  // aceite
  for (let i = W.oils.length - 1; i >= 0; i--) {
    const o = W.oils[i];
    o.life -= dt; o.ownT -= dt;
    if (o.life <= 0) { W.oils.splice(i, 1); continue; }
    for (const c of W.cars) {
      if (!c.alive || c.spin > 0 || c.air > 0 || (c === o.owner && o.ownT > 0)) continue;
      if (Math.abs(c.z - o.z) > 30) continue;
      if ((c.x - o.x) ** 2 + (c.y - o.y) ** 2 < (o.r + 6) ** 2) hit(g, W, c, 'oil', o.x, o.y);
    }
  }

  // imán: los que están cerca vienen hacia el que lo usó
  for (const c of W.cars) {
    if (!c.alive || c.magnet <= 0) continue;
    for (const o of W.cars) {
      if (o === c || !o.alive || o.air > 0 || Math.abs(o.z - c.z) > 40) continue;
      const dx = c.x - o.x, dy = c.y - o.y, d = Math.hypot(dx, dy);
      if (d > MAGNET_R || d < 50) continue;
      const k = (o.shield > 0 ? 0.3 : 1) * MAGNET_F * (1 - d / MAGNET_R) * dt;
      o.vx += (dx / d) * k; o.vy += (dy / d) * k;
    }
  }
  // cadenas: una soga elástica; si se estira, tira de los dos (y el más rápido arrastra al otro)
  for (let i = W.chains.length - 1; i >= 0; i--) {
    const ch = W.chains[i], a = ch.a, b = ch.b;
    ch.life -= dt;
    if (ch.life <= 0 || !a.alive || !b.alive || a.spin > 0 && b.spin > 0) { W.chains.splice(i, 1); continue; }
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    if (d > 900) { W.chains.splice(i, 1); ev(g, { e: 'spk', x: r1((a.x + b.x) / 2), y: r1((a.y + b.y) / 2), n: 10, c: '#cccccc' }); continue; }
    if (d <= ch.len) continue;
    const nx = dx / d, ny = dy / d, estira = d - ch.len;
    const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    const j = (estira * 16 + Math.max(0, rv) * 3) * dt;   // resorte + amortiguador
    a.vx += nx * j; a.vy += ny * j; b.vx -= nx * j; b.vy -= ny * j;
  }

  // barreras: una valla cruzada que se choca como una pared (y un misil la rompe)
  for (let i = W.barriers.length - 1; i >= 0; i--) {
    const b = W.barriers[i];
    b.life -= dt; b.ownT -= dt;
    let rota = b.life <= 0;
    for (const m of W.missiles) if (barrierDist(b, m.x, m.y) < 8) rota = true;
    if (rota) { ev(g, { e: 'spk', x: r1(b.x), y: r1(b.y), n: 12, c: '#f2701a' }); W.barriers.splice(i, 1); continue; }
    for (const c of W.cars) {
      if (!c.alive || c.air > 0 || (c === b.owner && b.ownT > 0) || Math.abs(c.z - b.z) > 30) continue;
      barrierHit(g, c, b);
    }
  }

  // humo: el que está adentro de la nube no ve nada (y un rato más al salir)
  for (let i = W.smokes.length - 1; i >= 0; i--) {
    const s = W.smokes[i];
    s.life -= dt; s.ownT -= dt;
    if (s.life <= 0) { W.smokes.splice(i, 1); continue; }
    const r = s.r * Math.min(1, s.life / 1.5 + 0.4);   // al final se va disipando
    for (const c of W.cars) {
      if (!c.alive || (c === s.owner && s.ownT > 0) || Math.abs(c.z - s.z) > 40) continue;
      if ((c.x - s.x) ** 2 + (c.y - s.y) ** 2 < r * r) c.smk = 1.2;
    }
  }

  // bombas de lava: avisan dónde van a caer y después revientan
  for (let i = W.bombs.length - 1; i >= 0; i--) {
    const b = W.bombs[i];
    b.t -= dt;
    if (b.t > 0) continue;
    ev(g, { e: 'boom', x: r1(b.x), y: r1(b.y) });
    ev(g, { e: 'spk', x: r1(b.x), y: r1(b.y), n: 14, c: '#ff7a1a' });
    for (const c of W.cars) {
      if (!c.alive || c.air > 0 || Math.abs(c.z - (b.z || 0)) > 40) continue;
      if ((c.x - b.x) ** 2 + (c.y - b.y) ** 2 < (b.r + CAR_R) ** 2) hit(g, W, c, 'mine', b.x, b.y);
    }
    W.bombs.splice(i, 1);
  }

  if (live && g.phase === 'race' && W.trait) trackTrait(g, W, dt);
  if (!W.arena) updateCamera(W, dt, live);
  if (g.phase === 'race' && !W.over) rules(g, W, dt);
  if (W.ending > 0) { W.ending -= dt; if (W.ending <= 0) endRound(g); }
}

const MAGNET_R = 650, MAGNET_F = 900;
const MISSILE_TURN = 1.7;     // rad/s que puede doblar el misil buscando al objetivo
const MISSILE_CONE = 1.0;     // si el objetivo queda a más de ~57° de su nariz, lo pierde
const DRAFT_D = 300, DRAFT_K = 0.12;     // rebufo: hasta 300 de distancia, 12 % más de velocidad tope
// ------------------------------------------------------------------ barreras
// La valla es un rectángulo: hl de largo (de costado a costado) y hw de espesor.
function barrierLocal(b, x, y) {
  const ux = Math.cos(b.a), uy = Math.sin(b.a), dx = x - b.x, dy = y - b.y;
  return [dx * ux + dy * uy, -dx * uy + dy * ux, ux, uy];
}
function barrierDist(b, x, y) {
  const [u, v] = barrierLocal(b, x, y);
  return Math.hypot(Math.max(0, Math.abs(u) - b.hl), Math.max(0, Math.abs(v) - b.hw));
}
function barrierHit(g, c, b) {
  const [u, v, ux, uy] = barrierLocal(b, c.x, c.y);
  const R = CAR_R * 0.8;
  const cu = clamp(u, -b.hl, b.hl), cv = clamp(v, -b.hw, b.hw);
  let du = u - cu, dv = v - cv, d = Math.hypot(du, dv);
  if (d >= R) return;
  if (d < 1e-6) { du = 0; dv = v >= 0 ? 1 : -1; d = 0; }      // adentro: sale por la cara más cercana
  const k = d > 0 ? 1 / d : 1;
  const lu = du * k, lv = dv * k;
  const nx = lu * ux - lv * uy, ny = lu * uy + lv * ux;      // normal en el mundo
  const pen = R - d;
  c.x += nx * pen; c.y += ny * pen;
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.4; c.vy -= ny * vn * 1.4;
    c.vx *= 0.9; c.vy *= 0.9;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
  }
}

// ------------------------------------------------------------------ lo de cada pista
// (las rondas duran entre 20 y 50 segundos: todo tiene que pasar rápido)
// Están presentes toda la carrera, con picos: un aguacero, una ráfaga fuerte.
const RAIN_BASE = 0.55, RAIN_EVERY = 18, RAIN_LEN = 7;        // llovizna siempre, aguacero 7 s de cada 18
const WIND_BASE = 190, WIND_GUST = 540, GUST_EVERY = 9, GUST_LEN = 3;   // viento siempre, ráfaga 3 s de cada 9
const FROST_START = 0.3, FROST_LEN = 35;  // arranca un poco congelada y en 35 s está todo hielo
const BOMB_EVERY = 2.3, BOMB_WARN = 1.4, BOMB_R = 80;
function trackTrait(g, W, dt) {
  const t = W.time - W.raceStart;
  if (W.trait === 'lluvia') {
    const aguacero = t > 4 && (t - 4) % RAIN_EVERY < RAIN_LEN;
    const quiere = aguacero ? 1 : RAIN_BASE;
    if (aguacero && W.rain <= RAIN_BASE + 0.01) { ev(g, { e: 'toast', text: '⛈️ ¡Aguacero! La calle es una pista de jabón', c: '#9fd0ff' }); ev(g, { e: 'sfx', s: 'rain' }); }
    W.rain += clamp(quiere - W.rain, -dt * 0.5, dt * 0.8);   // la lluvia sube y baja de a poco
  } else if (W.trait === 'viento') {
    // el viento sopla siempre, girando despacio; cada tanto una ráfaga fuerte
    const racha = t > 3 && (t - 3) % GUST_EVERY < GUST_LEN;
    const a = W.windA + 0.9 * Math.sin(t / 7);
    const fuerza = racha ? WIND_GUST : WIND_BASE;
    W.windF += clamp(fuerza - W.windF, -dt * 500, dt * 900);
    if (racha && !W.racha) { ev(g, { e: 'toast', text: '🌬️ ¡Ráfaga!', c: '#f2d29a' }); ev(g, { e: 'sfx', s: 'gust' }); }
    W.racha = racha;
    W.wind = { x: Math.cos(a) * W.windF, y: Math.sin(a) * W.windF, a, k: W.windF / WIND_GUST };
  } else if (W.trait === 'escarcha') {
    const antes = W.frost;
    W.frost = clamp(FROST_START + (1 - FROST_START) * t / FROST_LEN, 0, 1);
    if (antes < 0.5 && W.frost >= 0.5) ev(g, { e: 'toast', text: '❄️ La calle se está congelando', c: '#cfe8ff' });
    if (antes < 1 && W.frost >= 1) ev(g, { e: 'toast', text: '❄️ Todo congelado', c: '#cfe8ff' });
  } else if (W.trait === 'volcan') {
    if (t > 2 && W.time >= W.nextEv) {
      W.nextEv = W.time + BOMB_EVERY * rand(0.7, 1.2);
      // cae cerca de alguien, un poco adelante de por donde va
      const vivos = W.cars.filter((c) => c.alive);
      const c = vivos[Math.floor(Math.random() * vivos.length)];
      if (c) {
        // siempre sobre la calle: un poco más adelante por la pista (no en línea
        // recta, que en las curvas cae afuera) y a un costado al azar
        const T = W.map, sp = Math.hypot(c.vx, c.vy);
        // probar lugares hasta encontrar piso de verdad: ni el abismo al costado
        // del puente, ni el río de lava, ni la isla de la fundición
        for (let k = 0; k < 12; k++) {
          const s = c.s + sp * rand(0.8, 1.3) + k * 40;
          const [wl, wr] = trackWalls(T, s);
          const lat = rand(-Math.min(ROAD, wl - 40), Math.min(ROAD, wr - 40));
          if (hazardAt(T, s, lat)) continue;
          const p = pointAt(T, s);
          W.bombs.push({ id: ++g.oid, x: p.x + p.nx * lat, y: p.y + p.ny * lat, t: BOMB_WARN, r: BOMB_R, z: elevAt(T, s) });
          break;
        }
        ev(g, { e: 'sfx', s: 'erupt' });
      }
    }
  }
}

function updateCamera(W, dt, live) {
  let leader = null, second = null;
  // (el que va por un atajo —en el aire o por el camino de tierra— no arrastra el
  // círculo: si es el único, igual se lo sigue)
  const enAtajo = (c) => c.atj || c.caeAt;
  for (const pasada of [0, 1]) {
    for (const c of W.cars) {
      if (!c.alive || c.cae > 0 || (pasada === 0 && enAtajo(c))) continue;
      if (!leader || c.prog > leader.prog) { second = leader; leader = c; }
      else if (!second || c.prog > second.prog) second = c;
    }
    if (leader) break;
  }
  if (!leader) return;
  W.leader = leader;
  W.lead2 = second ? leader.prog - second.prog : 0;
  const look = 0.28 * W.shrink;
  let tx = leader.x + leader.vx * look, ty = leader.y + leader.vy * look;
  if (!W.arena && W.map && W.map.cum && !enAtajo(leader)) {
    // el círculo sigue el recorrido, no al auto: va por el medio de la pista, a la
    // altura del que va primero (y un poco adelante, según lo rápido que va). Así,
    // en un desvío o en un lugar ancho, no se lleva puesto al que va por el otro lado
    const T = W.map, p = pointAt(T, leader.s);
    const vAl = Math.max(0, leader.vx * p.ux + leader.vy * p.uy);
    const q = pointAt(T, leader.s + vAl * look);
    tx = q.x; ty = q.y;
  }
  const k = live ? Math.min(1, dt * 5) : Math.min(1, dt * 3);
  W.cam.x += (tx - W.cam.x) * k; W.cam.y += (ty - W.cam.y) * k;
}

// qué tan lejos del círculo está un auto, medido sobre el recorrido: su lugar en
// la pista con el costado recortado a la calle común. En un desvío, en una plaza
// ancha o en la otra rama de una isla cuenta como si fuera por la calle de siempre.
function distRecorrido(W, c) {
  const T = W.map;
  if (!T || !T.cum || c.s == null) return Math.hypot(c.x - W.cam.x, c.y - W.cam.y);
  const p = pointAt(T, c.s), lat = clamp((c.x - p.x) * p.nx + (c.y - p.y) * p.ny, -WALL, WALL);
  return Math.hypot(p.x + p.nx * lat - W.cam.x, p.y + p.ny * lat - W.cam.y);
}
function rules(g, W, dt) {
  const t = W.time - W.raceStart;
  // los minijuegos con tiempo terminan cuando se acaba el reloj
  if (W.dur) {
    if (t >= W.dur && !W.ending) finishByScore(g, W);
    return;
  }
  if (W.game === 'sumo' || W.game === 'papa' || W.game === 'refugio') {
    const alive = W.cars.filter((c) => c.alive);
    if (alive.length <= 1 && !W.ending) { W.ending = 1.6; W.winner = alive[0] || null; W.over = true; }
    return;
  }
  if (!W.arena) {
    W.shrink = 1 - (1 - KO_SD_MIN) * clamp((t - KO_SD_START) / KO_SD_LEN, 0, 1);
    if (t > KO_SD_START && !W.sdOn) { W.sdOn = true; ev(g, { e: 'sfx', s: 'sudden' }); ev(g, { e: 'toast', text: '¡MUERTE SÚBITA! La pantalla se achica', c: '#ff4d4d' }); }
    const R = VIEW_R * W.shrink;
    const out = [];
    for (const c of W.cars) {
      if (!c.alive) continue;
      // (el que va por un atajo se aleja del pelotón por un rato: no queda afuera
      // por eso; cuando vuelve a la calle se le cuenta lo que se ahorró)
      if (c.atj || c.caeAt || c.atjHasta > W.time) { c.warn = 0; continue; }
      const d = distRecorrido(W, c);
      c.warn = d > R - 130 ? 1 : 0;
      if (d > R + 10) out.push(c);
    }
    out.sort((a, b) => a.prog - b.prog).forEach((c) => eliminate(g, W, c, 'camera'));
  } else if (t > AR_SD_START) {
    const A = W.map;
    if (!W.sdOn) { W.sdOn = true; ev(g, { e: 'sfx', s: 'sudden' }); ev(g, { e: 'toast', text: '¡MUERTE SÚBITA! El cerco se cierra', c: '#ff4d4d' }); }
    W.safeR = 1900 - 1580 * clamp((t - AR_SD_START) / AR_SD_LEN, 0, 1);
    for (const c of W.cars) {
      if (!c.alive) continue;
      if (Math.hypot(c.x - A.w / 2, c.y - A.h / 2) > W.safeR) {
        c.sdT += dt;
        if (c.sdT > 0.9) { c.sdT = 0; damage(g, W, c, 1); ev(g, { e: 'spk', x: r1(c.x), y: r1(c.y), n: 10, c: '#ff5050' }); vibrate(g, c.p, 80); }
      } else c.sdT = Math.max(0, c.sdT - dt);
    }
  }
  const alive = W.cars.filter((c) => c.alive);
  if (alive.length <= 1 && !W.ending) { W.ending = 1.6; W.winner = alive[0] || null; W.over = true; }
}

// ------------------------------------------------------------------ fases
function startMatch(g) {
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
function pistasDe(g) {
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
function peekNextMapName(g) {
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
function endRound(g) {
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
function endMatch(g) {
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
function goLobby(g) {
  g.phase = 'lobby'; g.phaseT = 0; g.champion = null; g.roundWinner = null; g.world = null;
  g.players = g.players.filter((p) => p.kind === 'bot' || p.connected);
  for (const p of g.players) { p.score = 0; p.lastGain = 0; p.lastPlace = 0; }
}

function update(g, dt, now) {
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

// ------------------------------------------------------------------ comandos
function input(g, p, d) { p.input.l = !!d.l; p.input.r = !!d.r; p.input.b = !!d.b; }
function fire(g, p) { p.input.fire = true; }
function fireAnti(g, p) { p.input.fire2 = true; }
function command(g, p, isTv, a, v) {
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
function setConnected(g, p, on, now) {
  p.connected = on;
  if (!on) { p.leftAt = now; p.input = { l: false, r: false, b: false, fire: false, fire2: false }; }
}

// ------------------------------------------------------------------ red
function meta(g) {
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

function snapshot(g) {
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

module.exports = {
  DT, TRACKS, ARENAS, createGame, addHuman, addBot, removePlayer, humans, vip, participants,
  update, input, fire, fireAnti, command, setConnected, meta, snapshot, startMatch, goLobby,
};
