// Reglas para que todo mapa tenga sentido (no casos sueltos): nada grande
// encimado, desvíos que son una elección de verdad, calle sin escalones,
// saltos y cruces en plano.

import { altAt, desvioAt, pointAt, smooth01, spanAt } from './geometria.js';
import { BLOCKS, LAND_LEN, RAMP_LEN, ROAD, ROCA_CORTE, SALTO_LARGO, VUELO_MAX, WALL } from './medidas.js';
import { PEND_MAX, crestas, mundoAlto } from './terreno.js';

// Un desvío tiene que ser una elección: el camino largo rodea algo que el
// directo tiene en el medio. Si el directo está limpio (o sólo tiene una loma
// o una rampa), se le pone una chicana de lo que haya en el lugar (troncos en
// el bosque, rocas en la montaña, contenedores en el galpón...). El largo,
// además, tiene cajas de poderes (las pone la simulación).
const COMPLICA = new Set(['block', 'piston', 'hole', 'roca', 'trafico', 'tren', 'bola', 'grua', 'barrera', 'hielofino', 'water', 'narrow', 'post', 'fork']);
export function desviosConSentido(T) {
  const nuevos = [];
  for (const f of T.feats || []) {
    if (f.t !== 'desvio') continue;
    const d0 = f.taper * 0.7, d1 = f.len - f.taper * 0.7;
    let n = 0;
    for (const o of T.feats) {
      if (!COMPLICA.has(o.t) && !(o.t === 'surface' && o.grip < 0.8)) continue;
      const s = o.s0 != null ? o.s0 + (o.len || 0) / 2 : o.s;
      const d = spanAt(T, s, f);
      if (d < d0 || d > d1) continue;
      // (lo que está del lado del desvío, más allá de la isla, no molesta al directo)
      if (o.lat != null && o.lat * f.sg > ROAD + 34) continue;
      n += o.t === 'tren' || o.t === 'bola' || o.t === 'water' ? 2 : 1;
    }
    if (n >= 2) continue;
    const tk = T.themeKey;
    const k = tk === 'hielo' || tk === 'lago' ? 'hielo' : tk === 'hardcore' ? 'chatarra'
      : { galpon: 'contenedores', roca: 'rocas', bosque: 'troncos' }[f.k] || 'obra';
    const ok = [];
    for (let d = d0; d <= d1; d += 20) if (desvioAt(f, d).isla) ok.push(d);
    if (ok.length < 2) continue;
    const a = ok[0] + 40, b = ok[ok.length - 1] - 40, span = b - a;
    const m = Math.max(2, Math.min(4, Math.floor(span / 420) + 1)), gap = span / (m - 1);
    const isla = ROAD + 34;
    for (let i = 0; i < m; i++) {
      // alternando: uno tapa del lado de afuera (deja pasar pegado a la isla) y el
      // siguiente del lado de la isla (deja pasar pegado a la pared)
      const [p, q] = i % 2 === 0 ? [-1e4, 40] : [-100, isla];
      const la = f.sg > 0 ? p : -q, lb = f.sg > 0 ? q : -p;
      nuevos.push({ t: 'block', k, s0: (((f.s0 + a + i * gap - BLOCKS[k].len / 2) % T.L) + T.L) % T.L, len: BLOCKS[k].len, side: i % 2 === 0 ? -f.sg : f.sg, i, la, lb, deDesvio: true });
    }
  }
  for (const b of nuevos) T.feats.push(b);
}
// Lo que corta la calle (troncos, contenedores, pistones, barreras) es de la
// calle común: "hasta la pared" (±1e4) nunca llega al carril del desvío. Si cae
// en un desvío, del lado del desvío se corta en la isla (ROAD + 34), así el
// camino largo siempre queda libre. Una sola pasada para todo lo que tiene la/lb.
export function noTaparDesvios(T) {
  const desvios = (T.feats || []).filter((g) => g.t === 'desvio');
  if (!desvios.length) return;
  const isla = ROAD + 34;
  for (const f of T.feats) {
    if (f.la == null || f.lb == null || f.t === 'desvio') continue;
    for (const g of desvios) {
      const a = spanAt(T, f.s0, g), b = spanAt(T, f.s0 + (f.len || 0), g);
      if (a < 0 && b < 0) continue;
      if (g.sg > 0) { if (f.lb > isla) f.lb = Math.max(f.la + 20, isla); }
      else if (f.la < -isla) f.la = Math.min(f.lb - 20, -isla);
    }
  }
}
// ---- que el mapa tenga sentido (reglas para todos los mapas, no arreglos de a uno)
// 1. Los peligros grandes (saltos, el tren, el levadizo, los puentes) no se
//    enciman: si la huella de uno (con sus rampas) pisa la del anterior, se corre
//    para adelante lo justo. Así no queda una vía en una rampa ni dos saltos
//    pegados.
function huellaGrande(f) {
  // (después de un salto, lo que vuela uno a fondo: no se cae en el corte siguiente)
  if (f.t === 'water') return [RAMP_LEN + 60, Math.max(SALTO_LARGO + LAND_LEN + 60, VUELO_MAX)];
  if (f.t === 'tren') return [180, 64 + 180];
  if (f.t === 'levadizo') return [150, (f.len || 520) + 150];
  if (f.t === 'bridge') return [80, (f.len || 420) + 80];
  if (f.t === 'bola') return [120, (f.len || 1000) + 120];
  return null;
}
// ¿la vía del tren (A de cada lado: hasta donde llega la cola del carguero)
// pasa lejos de cualquier otro tramo de la calle? Si no, el tren cruzaría otra
// calle sin paso a nivel.
const VIA_A = 3100;
const MOVER_MAX = 400;      // lo más que se corre un salto, un puente o un levadizo de donde lo puso el mapa
function viaLibre(T, s) {
  const p = pointAt(T, s), R2 = (WALL + 160) ** 2;
  for (let u = WALL + 200; u <= VIA_A; u += 60) for (const sg of [-1, 1]) {
    const x = p.x + p.nx * sg * u, y = p.y + p.ny * sg * u;
    for (let i = 0; i < T.N; i += 2) {
      let ds = Math.abs(T.cum[i] - s); ds = Math.min(ds, T.L - ds);
      if (ds < 900) continue;
      if ((T.xs[i] - x) ** 2 + (T.ys[i] - y) ** 2 < R2) return false;
    }
  }
  return true;
}
export function separarGrandes(T, list) {
  const out = list.map((f) => Object.assign({}, f));
  // Un salto, un puente o un levadizo es parte del lugar donde el mapa lo puso
  // (los techos, el río, el canal): correrlo lejos lo deja saltando nada. Así
  // que se ubican primero, nunca salen de su zona ni se corren más de MOVER_MAX;
  // si no entran, se sacan. Después, en lo que queda libre, lo que sí se puede
  // correr: el tren (donde su vía no cruce otra calle) y la bola.
  const atado = (f) => f.t === 'water' || f.t === 'bridge' || f.t === 'levadizo';
  const zonaDe = (f) => {
    const z = out.find((q) => q.t === 'zone' && q.len && f.at >= q.at && f.at <= q.at + q.len / T.L);
    return z ? [z.at * T.L, z.at * T.L + z.len] : null;
  };
  const ocupa = (f) => (f.t === 'water' ? SALTO_LARGO + LAND_LEN : f.len || 0);    // (sin el margen de vuelo)
  const puestos = [];          // [desde, hasta] de lo ya ubicado
  const pisa = (a, b) => puestos.some(([p, q]) => [0, T.L, -T.L].some((o) => a < q + o && b > p + o));
  // 1. lo atado a su lugar, en orden
  let fin = -Infinity;
  for (const f of out.filter((q) => atado(q)).sort((p, q) => p.at - q.at)) {
    const [antes, despues] = huellaGrande(f);
    const s0 = f.at * T.L, zona = zonaDe(f);
    let s = s0;
    if (s - antes < fin) s = fin + antes;
    if (s - s0 > MOVER_MAX || (zona && (s - antes + 60 < zona[0] || s + ocupa(f) > zona[1]))) { f.quitar = true; continue; }
    f.at = s / T.L;
    fin = s + despues;
    puestos.push([s - antes, s + despues]);
  }
  // 2. lo que se puede correr: lo más cerca de donde lo puso el mapa, sin pisar nada
  const base = T.cum[T.startIdx];
  for (const f of out.filter((q) => huellaGrande(q) && !atado(q))) {
    const [antes, despues] = huellaGrande(f), s0 = f.at * T.L;
    const lejos = f.t === 'tren' ? 8000 : MOVER_MAX * 2;
    let ok = null;
    for (let d = 0; d <= lejos && ok == null; d += 100) {
      for (const s of d ? [s0 + d, s0 - d] : [s0]) {
        if (pisa(s - antes, s + despues)) continue;
        if (f.t === 'tren' && !viaLibre(T, base + s)) continue;
        ok = s; break;
      }
    }
    if (ok == null) { f.quitar = true; continue; }
    f.at = ok / T.L;
    puestos.push([ok - antes, ok + despues]);
  }  for (let i = out.length - 1; i >= 0; i--) if (out[i].quitar) out.splice(i, 1);
  return out;
}
// 2b. Donde hay un salto, un cruce de tren, un levadizo o un puente, la calle es
//    plana (un salto en plena subida o una vía en una rampa no tienen sentido):
//    se aplana a la altura del medio y se vuelve al perfil de a poco (APLANA_T).
const APLANA_T = 500, APLANA_PEND = 0.035;
function huellaDe(T, f) {
  const s0 = f.s0 != null ? f.s0 : f.s; if (s0 == null) return null;
  const H = huellaGrande(f); if (!H) return null;
  return [s0 - H[0], s0 - H[0] + H[0] + H[1]];
}
export function aplanarGrandes(T) {
  if (!T.alt) return;
  const N = T.N;
  // (los que quedan cerca se aplanan juntos: una fila de saltos de techo en techo
  // es un solo tramo parejo, no escalones)
  const tramos = T.feats.filter((f) => f.t !== 'bola').map((f) => huellaDe(T, f)).filter(Boolean).sort((p, q) => p[0] - q[0]);
  const grupos = [];
  for (const [a, b] of tramos) {
    const g = grupos[grupos.length - 1];
    if (g && a - 2 * APLANA_T < g[1]) g[1] = Math.max(g[1], b); else grupos.push([a, b]);
  }
  for (const [a, b] of grupos) {
    // parejo: una pendiente suave y constante entre las dos puntas (como mucho APLANA_PEND)
    const ha = altAt(T, a), hb = altAt(T, b), m = (ha + hb) / 2, L = b - a;
    const pend = Math.max(-APLANA_PEND, Math.min(APLANA_PEND, (hb - ha) / L));
    const plano = (s) => m + pend * (s - (a + b) / 2);
    const S0 = ((a - APLANA_T) % T.L + T.L) % T.L, LT = L + 2 * APLANA_T;
    for (let i = 0; i < N; i++) {
      const d = spanAt(T, T.cum[i], { s0: S0, len: LT });
      if (d < 0) continue;
      const k = smooth01(Math.min(d, LT - d) / APLANA_T);
      T.alt[i] = T.alt[i] + (plano(a - APLANA_T + d) - T.alt[i]) * k;
    }
  }    // (que la vuelta al perfil tampoco sea de golpe)
  const lim = PEND_MAX * 1.15 * (T.L / N);
  for (let it = 0; it < 4; it++) {
    for (let i = 1; i <= N; i++) { const p = T.alt[i - 1], j = i % N; T.alt[j] = Math.min(Math.max(T.alt[j], p - lim), p + lim); }
    for (let i = N - 1; i >= 0; i--) { const n = T.alt[(i + 1) % N]; T.alt[i] = Math.min(Math.max(T.alt[i], n - lim), n + lim); }
  }
  // (y sin quiebres donde se recortó: un promedio corto, dos pasadas)
  for (let p = 0; p < 2; p++) {
    const w = Math.max(1, Math.round(160 / (T.L / N))), c = Float64Array.from(T.alt); let s = 0;
    for (let k = -w; k <= w; k++) s += c[(k + N) % N];
    for (let i = 0; i < N; i++) { T.alt[i] = s / (2 * w + 1); s += c[(i + w + 1) % N] - c[(i - w + N) % N]; }
  }
  crestas(T);
}
// 2c. En la huella de un salto, un cruce o un levadizo no hay obstáculos chicos
//    (un contenedor en la rampa, un pozo en el aterrizaje): se corren para
//    después, lo justo.
const CHICOS = new Set(['block', 'piston', 'barrera', 'hole', 'loma', 'grua', 'roca', 'hielofino', 'pad']);
export function despejarGrandes(T) {
  const huellas = T.feats.filter((f) => f.t !== 'bola').map((f) => huellaDe(T, f)).filter(Boolean);
  for (const f of T.feats) {
    if (!CHICOS.has(f.t) || f.deZona) continue;
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const s = f.s0 != null ? f.s0 : f.s, len = f.len || 0;
      const H = huellas.find(([a, b]) => spanAt(T, s, { s0: ((a % T.L) + T.L) % T.L, len: b - a }) >= 0 || spanAt(T, s + len, { s0: ((a % T.L) + T.L) % T.L, len: b - a }) >= 0);
      if (!H) break;
      const nuevo = ((H[1] + 60) % T.L + T.L) % T.L;
      if (f.s0 != null) f.s0 = nuevo; else f.s = nuevo;
      if (f.x != null && f.lat != null) { const p = pointAt(T, f.s != null ? f.s : f.s0); f.x = p.x + p.nx * f.lat; f.y = p.y + p.ny * f.lat; }
    }
  }
}

// La bola baja de la ladera de arriba y se va por la de abajo: el lado por
// donde entra es el más alto al principio, por donde sale el más bajo al final
// (fijo en el mapa, salvo que la pista lo diga con lado)
export function ladosBola(T) {
  for (const f of T.feats || []) {
    if (f.t !== 'bola' || f.ladoIn) continue;
    const alto = (s, sg) => { const p = pointAt(T, s); let h = 0; for (const d of [400, 700, 1000]) h += mundoAlto(T, p.x + p.nx * sg * d, p.y + p.ny * sg * d); return h; };
    if (f.lado) { f.ladoIn = f.lado; f.ladoFin = -f.lado; continue; }
    f.ladoIn = alto(f.s0, 1) >= alto(f.s0, -1) ? 1 : -1;
    f.ladoFin = alto(f.s0 + f.len, 1) <= alto(f.s0 + f.len, -1) ? 1 : -1;
  }
}
export function ladosCornisa(T, defs) {
  for (const f of T.feats) {
    if (f.t !== 'zone' || f.k !== 'cornisa') continue;
    let lado = f.lado || 0;
    if (f.ambos) continue;     // (la represa: de los dos lados se cae)
    if (!lado && T.mundo) {
      let dif = 0;
      for (let u = 0.15; u < 0.9; u += 0.15) {
        const p = pointAt(T, f.s0 + f.len * u);
        dif += mundoAlto(T, p.x + p.nx * 900, p.y + p.ny * 900) - mundoAlto(T, p.x - p.nx * 900, p.y - p.ny * 900);
      }
      if (Math.abs(dif) / 5 > 50) lado = dif > 0 ? -1 : 1;     // se cae del lado más bajo
    }
    if (!lado) continue;
    // del lado alto, la pared de roca (se choca); del bajo, el vacío
    f.both = false; f.side = lado;
    if (lado > 0) { f.wallL = ROCA_CORTE; } else { f.wallR = ROCA_CORTE; }
  }
}
