// Armar el mundo de una ronda y cada auto.

import { ARENAS, COLORS, GAMES, MODES, TAU, TRACKS, desvioAt, hazardAt, pointAt, projectGlobal, r1, rand } from './base.js';
import { initGame } from './juegos.js';

// rubber banding: el que viene atrás del primero anda hasta un 20% más rápido
// (a RUBBER_D de distancia ya tiene todo el envión); el que puntea con mucha
// ventaja, un poco menos. Así el pelotón se mantiene junto y nadie queda perdido.
export const RUBBER = 0.2, RUBBER_LEAD = 0.07, RUBBER_D = 900;
export const KO_SD_START = 40, KO_SD_LEN = 35, KO_SD_MIN = 0.18;
export const AR_SD_START = 45, AR_SD_LEN = 30;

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

export function makeWorld(g, kind, idx, parts, game) {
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
