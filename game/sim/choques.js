// Choques entre autos y el empuje (el que empuja con la trompa gana).

import { clamp, ev, r1, smooth01 } from './base.js';
import { YAW_I } from './fisica.js';
import { REF_HIT, SUMO_HIT, givePotato, grabCrown } from './juegos.js';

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
const PUSH_K = 11;       // qué tan fuerte se separan dos autos encimados (por unidad de encime, por segundo)
const HIT_AV_MAX = 2.2;  // giro máximo que puede dejar un golpe seco (rad/s)
// el que empuja con la trompa: cuánto de la reacción se lleva (1 = la mitad, como
// iguales), cuánto más rápido se le sueltan las gomas al empujado y cuánto más gira
// (los autos pesan: el que empuja gana, pero le cuesta: se lleva más de la reacción
// y al empujado las gomas se le sueltan de a poco)
const EMPUJA_W = 0.62, EMPUJA_SUELTA = 2, EMPUJA_GIRO = 1.25;

function empujeEnPunta(c, rx, ry, nx, ny, k = 1) {
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  const lon = rx * fx + ry * fy;                    // dónde lo tocan: + la trompa, - la cola
  const lat = Math.abs(nx * -fy + ny * fx);         // cuánto de costado es la fuerza
  if (Math.abs(lon) < 6 || lat < 0.45) return;
  c.pushT = 0.12; c.pushEnd = Math.sign(lon);
  c.pushT = 0.12 + 0.1 * (k - 1); c.pushEnd = Math.sign(lon);
  c.pushK = Math.min(1, (c.pushK || 0) + 0.011 * lat * k);   // empuje sostenido: cada vez se suelta más
}

// El empujado no pierde velocidad: lo pueden girar, correr de costado o dar
// vuelta, pero sigue con la rapidez que traía (salvo que frene él). Se anota al
// empezar el empuje y se sostiene mientras dure (y un ratito después).
const EMPUJADO_T = 0.25;
function marcarEmpujado(c) {
  if (!(c.empT > 0)) c.empV = Math.hypot(c.vx, c.vy);
  c.empT = EMPUJADO_T;
}
export function mantenerEmpujado(c, dt, frena) {
  if (!(c.empT > 0)) return;
  c.empT -= dt;
  const sp = Math.hypot(c.vx, c.vy);
  if (frena) { c.empV = Math.min(c.empV, sp); return; }
  if (sp > 1 && sp < c.empV) { const k = c.empV / sp; c.vx *= k; c.vy *= k; }
}
export function carCollisions(g, W) {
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
      const empujado = empA ? b : empB ? a : null;
      if (empujado) marcarEmpujado(empujado);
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
      if (empujado) mantenerEmpujado(empujado, 0, !!(empujado.p.input || {}).b);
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
