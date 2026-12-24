// Los atajos: rampas en la banquina que saltan a otra parte de la vuelta, y
// caminos de tierra que la cortan.

import { spanAt } from './geometria.js';
import { ATAJO_RAMPA, ROAD, WALL } from './medidas.js';
import { baseAlto, mundoCava, mundoSuma, sceneryAt } from './terreno.js';

// ------------------------------------------------------------- atajos
// En cualquier pista se buscan solos los lugares donde, saliendo por el costado
// desde una rampa, se vuela por encima del campo (o se tira uno por el
// barranco) y se cae en otra parte de la vuelta, bastante más adelante. Ahí la
// baranda tiene un hueco con la rampa; el terreno de abajo se hunde (lo cava el
// cliente) y lo que hubiera en el camino del vuelo se saca. El que sale lento no
// llega y se cae; el que llega, se ahorra un buen pedazo.
//   { t: 'atajo', s0, len, sg (lado), ang, hx, hy (para dónde sale), lx, ly
//     (labio), px, py (dónde cae a la velocidad justa), j (muestra donde cae),
//     hi, hj (alturas), vz (lo que la rampa lo tira para arriba), tL (lo que vuela) }
export const ATAJO_G = 520;       // la gravedad del vuelo del atajo
export const ATAJO_V = 420;       // la velocidad para la que se calcula la rampa
const ATAJO_LEN = 420;     // el largo del hueco en la baranda (saliendo en diagonal hace falta)
const ATAJO_ANG = [0.4, 0.6, 0.8, 1.0, 1.2]; // para dónde se puede salir (rad desde la calle)
const ATAJO_DMAX = 1400;   // lo más lejos que se vuela
const ATAJO_VZ = 460;      // lo más que puede tirar para arriba la rampa
const CAMINO_MAX = 1700;   // lo más largo que puede ser un camino de tierra
export const CAMINO_W = 120;      // su medio ancho
export function buildAtajos(T) {
  const N = T.N, L = T.L;
  const H = (i) => (T.alt ? T.alt[i] : 0) + (T.elev ? T.elev[i] : 0);
  const dsc = (a, b) => { let d = Math.abs(T.cum[a] - T.cum[b]); return d > L / 2 ? L - d : d; };
  // dónde no puede haber ni despegue ni aterrizaje: cerca de cualquier otra cosa de la pista
  // (para caer alcanza con que no sea un puente, un cauce o algo en el medio: un
  // pueblo o una plaza sirven; para salir, la baranda tiene que ser la común)
  const malo = new Uint8Array(N), maloCae = new Uint8Array(N);
  const sL = T.cum[T.startIdx || 0];
  for (let i = 0; i < N; i++) {
    if ((T.elev && T.elev[i] > 3) || (T.under && T.under[i])) { malo[i] = maloCae[i] = 1; continue; }
    let r = T.cum[i] - sL; if (r < 0) r += L;
    if (r < 900 || r > L - 400) malo[i] = 1;
  }
  const CAE_OK = { surface: 1, pad: 1, trafico: 1, zone: 1, post: 1, loma: 1 };
  for (const f of T.feats) {
    if (f.t === 'surface' || f.t === 'pad' || f.t === 'trafico') continue;
    const s0 = f.s0 != null ? f.s0 : f.s, len = f.len || 0, m = f.t === 'zone' || f.t === 'desvio' ? 250 : 200;
    if (s0 == null) continue;
    const tunel = f.t === 'zone' && /tunel|techo|cornisa/.test(f.k || '');
    for (let i = 0; i < N; i++) {
      if (spanAt(T, T.cum[i], { s0: s0 - m, len: len + 2 * m }) < 0) continue;
      malo[i] = 1;
      if ((!CAE_OK[f.t] || tunel) && spanAt(T, T.cum[i], { s0: s0 - 250, len: len + 500 }) >= 0) maloCae[i] = 1;
    }
  }
  // muestras en una grilla, para la más cercana a un punto
  const C = 200, grilla = new Map(), clave = (a, b) => a * 100003 + b;
  for (let i = 0; i < N; i++) { const k = clave(Math.floor(T.xs[i] / C), Math.floor(T.ys[i] / C)); let l = grilla.get(k); if (!l) grilla.set(k, (l = [])); l.push(i); }
  const cerca = (x, y) => {
    const cx = Math.floor(x / C), cy = Math.floor(y / C);
    let b = -1, bd = Infinity;
    for (let a = -2; a <= 2; a++) for (let c = -2; c <= 2; c++) {
      const l = grilla.get(clave(cx + a, cy + c)); if (!l) continue;
      for (const i of l) { const d = (T.xs[i] - x) ** 2 + (T.ys[i] - y) ** 2; if (d < bd) { bd = d; b = i; } }
    }
    return [b, Math.sqrt(bd)];
  };
  const cands = [];
  for (let i = 0; i < N; i += 2) {
    if (malo[i]) continue;
    let ok = true;
    for (let k = -15; k <= 7 && ok; k++) if (malo[(i + k + N) % N]) ok = false;
    if (!ok) continue;
    for (const sg of [-1, 1]) {
      const nx = -T.ty[i] * sg, ny = T.tx[i] * sg;
      for (const ang of ATAJO_ANG) {
        const hx = T.tx[i] * Math.cos(ang) + nx * Math.sin(ang), hy = T.ty[i] * Math.cos(ang) + ny * Math.sin(ang);
        const lx = T.xs[i] + nx * WALL, ly = T.ys[i] + ny * WALL;
        let otra = -1, j = -1, D = 0;
        for (let d = 60; d <= ATAJO_DMAX; d += 20) {
          const [k, dk] = cerca(lx + hx * d, ly + hy * d);
          if (k < 0 || dk > WALL + 30) { if (otra >= 0) break; continue; }
          if (dsc(k, i) < 700) { if (otra >= 0) break; continue; }      // (todavía la calle de donde sale)
          if (otra < 0) otra = k;
          else if (dsc(k, otra) > 500) break;                          // (cruzó a una tercera calle)
          if (dk < ROAD * 0.8) { j = k; D = d; break; }
        }
        const no = () => {};          // (el motivo, para cuando haya que mirar por qué no sale ninguno)
        if (j < 0) { no(otra >= 0 ? 'borde' : 'nada'); continue; }
        if (maloCae[j]) { no('maloJ'); continue; }
        if (D < 260) { no('cerca'); continue; }
        let ds = T.cum[j] - T.cum[i]; if (ds < 0) ds += L;
        const drop = H(i) - H(j);
        if (ds < Math.max(1000, 2.0 * D)) { no('poco'); continue; }
        if (ds > L * 0.35) { no('atras'); continue; }
        if (drop < -5) { no('sube'); continue; }
        if (drop > 650) { no('hondo'); continue; }
        // (si cae a contramano —la calle de abajo de una horquilla—, aterriza
        // derrapando y pierde más velocidad: tiene que ahorrar más para valer)
        const dot = T.tx[j] * hx + T.ty[j] * hy;
        if (dot < 0.2 && ds < 3000) { no('contramano'); continue; }
        const tL = D / ATAJO_V, vz = Math.max(70, (-drop - ATAJO_RAMPA + 0.5 * ATAJO_G * tL * tL) / tL);
        if (vz > ATAJO_VZ) { no('alto'); continue; }                  // (un salto de 200 de alto no es un atajo)
        cands.push({ i, sg, ang, hx, hy, lx, ly, j, D, drop, ds, tL, vz, score: ds - 2.5 * D - Math.max(0, drop - 300) * 3 - (dot < 0.2 ? 1500 : 0) });
      }
    }
  }
  // ---- el camino de tierra: de un hueco en la baranda a otro, en línea recta por
  // el campo (sin otra calle, agua ni cerros en el medio)
  const R2max = CAMINO_MAX * CAMINO_MAX;
  for (let i = 0; i < N; i += 3) {
    if (malo[i]) continue;
    let ok = true;
    for (let k = -15; k <= 7 && ok; k++) if (malo[(i + k + N) % N]) ok = false;
    if (!ok) continue;
    for (const sg of [-1, 1]) {
      const nx = -T.ty[i] * sg, ny = T.tx[i] * sg;
      const ax = T.xs[i] + nx * WALL, ay = T.ys[i] + ny * WALL;
      const cx = Math.floor(ax / C), cy = Math.floor(ay / C), R = Math.ceil(CAMINO_MAX / C);
      let mejor = null;
      for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
        const l = grilla.get(clave(cx + a, cy + b)); if (!l) continue;
        for (const j of l) {
          if (j % 3 || malo[j] || malo[(j - 8 + N) % N] || malo[(j + 14) % N]) continue;
          let ds = T.cum[j] - T.cum[i]; if (ds < 0) ds += L;
          if (ds < 1400 || ds > L * 0.35) continue;
          // el lado de j que mira para acá
          const sj = ((ax - T.xs[j]) * -T.ty[j] + (ay - T.ys[j]) * T.tx[j]) >= 0 ? 1 : -1;
          const bx = T.xs[j] - T.ty[j] * sj * WALL, by = T.ys[j] + T.tx[j] * sj * WALL;
          const vx = bx - ax, vy = by - ay, D2 = vx * vx + vy * vy;
          if (D2 > R2max || D2 < 300 * 300) continue;
          const D = Math.sqrt(D2), ux = vx / D, uy = vy / D;
          if (ds < 2.2 * D) continue;
          // sale para adelante y para afuera; entra para adelante y desde el costado
          if (ux * T.tx[i] + uy * T.ty[i] < 0.15 || ux * nx + uy * ny < 0.25) continue;
          if (ux * T.tx[j] + uy * T.ty[j] < 0.15 || -(ux * -T.ty[j] * sj + uy * T.tx[j] * sj) < 0.25) continue;
          if (Math.abs(H(i) - H(j)) > 0.1 * D + 20) continue;
          const score = ds - 3 * D;
          if (mejor && mejor.score >= score) continue;
          mejor = { i, j, sg, sj, ax, ay, bx, by, D, ds, score };
        }
      }
      if (!mejor) continue;
      // por el medio: ni otra calle, ni agua, ni un cerro o un pozo
      const c = mejor;
      let libre = true;
      for (let d = 120; d < c.D - 120 && libre; d += 40) {
        const x = c.ax + (c.bx - c.ax) * d / c.D, y = c.ay + (c.by - c.ay) * d / c.D;
        const [k, dk] = cerca(x, y);
        if (k >= 0 && dk < WALL + 80) libre = false;
        else if (sceneryAt(T, x, y, 90)) libre = false;
        else if (T.mundo) {
          const h0 = H(c.i) + (H(c.j) - H(c.i)) * d / c.D, base = baseAlto(T, x, y), sum = mundoSuma(T, x, y);
          if (mundoCava(T, x, y, base + sum) < base + sum - 15 || Math.abs(base + sum - h0) > 140) libre = false;
        }
      }
      if (!libre) continue;
      cands.push({ modo: 'camino', ...c, score: c.score - 400 });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const elegidos = [], maxN = Math.max(2, Math.min(6, Math.round(L / 7000)));
  for (const c of cands) {
    if (elegidos.length >= maxN) break;
    if (elegidos.some((e) => dsc(e.i, c.i) < 2600 || dsc(e.j, c.j) < 1500 || dsc(e.i, c.j) < 400 || dsc(e.j, c.i) < 400)) continue;
    elegidos.push(c);
  }
  return elegidos.map((c) => {
    const base = { t: 'atajo', s0: T.cum[c.i] - ATAJO_LEN * 0.65, len: ATAJO_LEN, sg: c.sg, i: c.i, j: c.j, sj: T.cum[c.j], hi: H(c.i), hj: H(c.j), ahorro: Math.round(c.ds) };
    if (c.modo === 'camino') {
      // el camino: del labio de un lado (ax, ay) al del otro (bx, by); en la otra
      // punta la baranda también tiene hueco (lado sj)
      return Object.assign(base, { modo: 'camino', lx: c.ax, ly: c.ay, px: c.bx, py: c.by, sgB: c.sj, s0B: T.cum[c.j] - ATAJO_LEN * 0.35, D: c.D });
    }
    // el vuelo: dura lo que tarda a ATAJO_V en llegar y la rampa lo tira para arriba lo justo
    return Object.assign(base, {
      modo: 'salto', ang: c.ang, hx: c.hx, hy: c.hy,
      lx: c.lx, ly: c.ly, px: c.lx + c.hx * c.D, py: c.ly + c.hy * c.D, vz: c.vz, tL: c.tL, D: c.D,
    });
  });
}
// la altura del vuelo del atajo (sobre el piso de donde salió) a los t segundos
export const atajoZ = (f, t) => ATAJO_RAMPA + f.vz * t - 0.5 * ATAJO_G * t * t;
