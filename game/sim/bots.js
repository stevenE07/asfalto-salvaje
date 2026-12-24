// Los bots: cómo manejan, cuándo usan los poderes y adónde van en los minijuegos.

import { LEV_ANG, LEV_RAMPA, PAINT_CELL, ROAD, WALL, angNorm, barreraAt, bolaAt, clamp, desvioAt, gruaAt, hieloAt, holeGap, levadizoAt, narrowHalf, pointAt, rand, spanAt, trackWalls, traficoAt, trenAt, zoneRoad, zoneWall } from './base.js';
import { GEY_WARN, REF_BARANDA, REF_LAVA, vivosEn } from './juegos.js';
import { chooseHookTarget, swapTarget } from './poderes.js';

// ------------------------------------------------------------------ bots
export function botThink(W, c, dt) {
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
