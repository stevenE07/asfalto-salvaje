// El terreno: la altura en cada punto, la malla con su textura, y apoyar todo en él.

import { BRIDGE_FUNNEL, WALL, bandHalf, bandShift, narrowHalf, smooth01, spanAt, zoneK } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { atajoSuelo } from './atajos.js';
import { TAU, capaK, clamp, lam, rng, shared } from './base.js';
import { PISO_OFF, Y_GROUND, pisoDesdeTerreno } from './piso.js';

// ------------------------------------------------------------------ terreno
// En los mapas grandes el piso no es plano: hay cerros, mesetas y precipicios,
// y el color cambia con el bioma. Es una grilla de alturas; todo lo demás
// (calle, casas, autos, cajas) se apoya encima con hT(x, z).
export let TER = null;
export function hT(x, z) {
  if (!TER) return 0;
  // (arriba de un viaducto, la altura es la del tablero, no la del fondo)
  if (TER.deck) {
    const ix = Math.round((x - TER.x0) / TER.cell), iz = Math.round((z - TER.z0) / TER.cell);
    if (ix >= 0 && iz >= 0 && ix < TER.nx && iz < TER.nz) { const d = TER.deck[iz * TER.nx + ix]; if (d === d) return d; }
  }
  return hTerreno(x, z);
}
// la altura del suelo, sin puentes (para los pilares y el agua de abajo)
export function hTerreno(x, z) {
  if (!TER) return 0;
  const fx = (x - TER.x0) / TER.cell, fz = (z - TER.z0) / TER.cell;
  if (!(fx >= 0 && fz >= 0 && fx < TER.nx - 1 && fz < TER.nz - 1)) return 0;
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, n = TER.nx, H = TER.h;
  const a = H[iz * n + ix], b = H[iz * n + ix + 1], c = H[(iz + 1) * n + ix], d = H[(iz + 1) * n + ix + 1];
  if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
  return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
}
// la muestra de la pista más cercana a ese lugar (para saber el bioma)
export function nearT(x, z) {
  if (!TER) return -1;
  const ix = Math.round((x - TER.x0) / TER.cell), iz = Math.round((z - TER.z0) / TER.cell);
  if (ix < 0 || iz < 0 || ix >= TER.nx || iz >= TER.nz) return -1;
  return TER.near[iz * TER.nx + ix];
}
function hash2(i, j, s) {
  let h = (i * 374761393 + j * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j, s), b = hash2(i + 1, j, s), c = hash2(i, j + 1, s), d = hash2(i + 1, j + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// cuánto relieve tiene cada bioma lejos de la calle, y de qué color es la roca
const RELIEVE = { hielo: 320, hardcore: 190, duna: 130, valle: 90, lago: 40, neon: 0 };
const ROCA = { hielo: '#8f9aa6', hardcore: '#3a2a26', duna: '#a4653a', valle: '#7c7466', lago: '#8f9aa6', neon: '#55566a' };
const ROCA_LISTA = Object.values(ROCA), ROCA_KEYS = Object.keys(ROCA);
const ROCA_IDX = (k) => ROCA_KEYS.indexOf(k) + 1 || 4;
function detailTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, 128, 128);
  const rnd = rng(77);
  for (let i = 0; i < 110; i++) {
    const g = 205 + Math.floor(rnd() * 50);
    c.fillStyle = `rgb(${g},${g},${g})`;
    c.beginPath(); c.arc(rnd() * 128, rnd() * 128, 2 + rnd() * 8, 0, TAU); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
export function buildTerrain(T) {
  // (con mundo, el terreno sigue bastante más allá: las montañas del fondo)
  const TR = Tracks, TH = TR.THEMES, b = T.bounds, cell = 70, margin = T.mundo ? 3400 : 1700;
  const x0 = b.minX - margin, z0 = b.minY - margin;
  const nx = Math.ceil((b.maxX - b.minX + 2 * margin) / cell) + 1, nz = Math.ceil((b.maxY - b.minY + 2 * margin) / cell) + 1;
  const N = T.N, alt = T.alt || new Float32Array(N);
  const keyOf = (i) => (T.biome ? T.biomeKeys[T.biome[i]] : T.themeKey);
  // muestras en cubetas, para encontrar rápido la más cercana
  const B = 360, bnx = Math.ceil((nx * cell) / B) + 1, bnz = Math.ceil((nz * cell) / B) + 1;
  const cub = new Array(bnx * bnz);
  for (let i = 0; i < N; i++) {
    const bx = Math.floor((T.xs[i] - x0) / B), bz = Math.floor((T.ys[i] - z0) / B);
    const k = bz * bnx + bx;
    (cub[k] || (cub[k] = [])).push(i);
  }
  const cerca = (x, z) => {
    const bx = Math.floor((x - x0) / B), bz = Math.floor((z - z0) / B);
    let bi = 0, bd = Infinity;
    for (let r = 0; r < 40; r++) {
      for (let j = bz - r; j <= bz + r; j++) {
        if (j < 0 || j >= bnz) continue;
        for (let i = bx - r; i <= bx + r; i++) {
          if (i < 0 || i >= bnx || (Math.abs(i - bx) !== r && Math.abs(j - bz) !== r)) continue;
          const L = cub[j * bnx + i];
          if (!L) continue;
          for (const k of L) { const d = (T.xs[k] - x) ** 2 + (T.ys[k] - z) ** 2; if (d < bd) { bd = d; bi = k; } }
        }
      }
      if (bd < (r * B) ** 2) break;
    }
    return [bi, Math.sqrt(bd)];
  };
  // dónde la calle va por una cornisa: al costado, un precipicio
  // (y si va por la ladera, de qué lado está el vacío: del otro, la pared de roca)
  const corn = new Float32Array(N), cornLado = new Int8Array(N);
  for (const f of T.feats || []) {
    if (f.t !== 'zone' || f.k !== 'cornisa') continue;
    for (let i = 0; i < N; i++) { const d = spanAt(T, T.cum[i], f); if (d >= 0 && zoneK(f, d) > 0.5) { corn[i] = f.edge; cornLado[i] = f.both ? 0 : f.side; } }
  }
  // y dónde va encajonada entre rocas: a los costados se levantan paredes
  const caja = new Float32Array(N);
  for (const f of T.feats || []) {
    if (f.t !== 'narrow' || f.k !== 'roca') continue;
    for (let i = 0; i < N; i++) { const d = spanAt(T, T.cum[i], f); if (d >= 0) caja[i] = Math.max(caja[i], narrowHalf(f, d) + 70); }
  }
  // el color del piso de cada muestra, mezclado con las vecinas (los biomas se funden)
  const gcol = [];
  for (let i = 0; i < N; i++) gcol.push(new THREE.Color(TH[keyOf(i)].ground));
  const gmix = [];
  for (let i = 0; i < N; i++) {
    const c = new THREE.Color(0, 0, 0);
    for (let k = -30; k <= 30; k += 3) c.add(gcol[(i + k + N) % N]);
    gmix.push(c.multiplyScalar(1 / 21));
  }
  const cauces = (T.relieve ? [] : (T.feats || []).filter((f) => f.band)).map((f) => f.band);
  // (con relieve, los puentes y viaductos van en el aire: abajo queda el terreno
  // como es —la quebrada, el cañón, el canal— y la calle se apoya en el tablero)
  // (enPuente 2: el tramo angosto de un puente, donde abajo hay agua o vacío)
  const enPuente = new Uint8Array(N);
  if (T.relieve) for (const f of T.feats || []) {
    if (f.t !== 'bridge' && f.t !== 'viaducto' && f.t !== 'levadizo') continue;
    const angosto = f.t === 'bridge' ? { s0: f.s0 + BRIDGE_FUNNEL - 20, len: f.len - 2 * BRIDGE_FUNNEL + 40 } : null;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0) enPuente[i] = angosto && spanAt(T, T.cum[i], angosto) >= 0 ? 2 : 1;
  }
  // (el corte de un salto, y el agua al costado del aterrizaje: abajo, el cauce
  // de verdad, hondo; la calle de los dos lados queda como tablero)
  if (T.relieve) for (const f of T.feats || []) {
    if (f.t !== 'water' || f.k === 'techo' || f.solo) continue;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0 || (f.pad && spanAt(T, T.cum[i], f.pad) >= 0)) enPuente[i] = 2;
  }
  // (enPuente 3: arriba de los techos —la parte plana de la zona—: el suelo queda
  // abajo, a nivel de la calle, y los edificios lo tapan)
  if (T.relieve) for (const f of T.feats || []) {
    if (f.t !== 'zone' || f.k !== 'techos') continue;
    let top = -Infinity;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0) top = Math.max(top, alt[i]);
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0 && alt[i] >= top - 2) enPuente[i] = 3;
    f._top = top;
  }
  T._enPuente = enPuente;
  // muestras salteadas para la altura lejos de la calle
  const ci = [];
  for (let i = 0; i < N; i += 6) ci.push(i);
  const H = new Float32Array(nx * nz), near = new Int32Array(nx * nz), rocaV = new Uint8Array(nx * nz);
  const minas = T.relieve ? (T.mundo || []).filter((m) => m.t === 'mina') : [];
  const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
  const c = new THREE.Color(), roca = new THREE.Color(), nieve = new THREE.Color('#f4f8fb');
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = x0 + ix * cell, z = z0 + iz * cell, v = iz * nx + ix;
      const [i, dm] = cerca(x, z);
      const a = alt[i], key = keyOf(i), R0 = (T.wmax ? T.wmax[i] : WALL) + 90;
      let sw = 0, sh = 0;
      if (T.relieve) { sw = 1; sh = TR.baseAlto(T, x, z); }
      else for (const k of ci) {
        const d2 = (T.xs[k] - x) ** 2 + (T.ys[k] - z) ** 2;
        const w = 1 / Math.pow(d2 + 250000, 1.5);
        sw += w; sh += w * alt[k];
      }
      // (con mundo, la ladera arranca más suave desde la calle: si no, la montaña es una pared)
      // (con relieve, la calle va cortada en la ladera: a los pocos metros ya manda el
      // terreno, que sube de un lado y baja del otro; así se ven las serpentinas)
      const t = enPuente[i] ? 1 : T.relieve ? smooth01((dm - (T.wmax ? T.wmax[i] : WALL) - 15) / 90) : smooth01((dm - R0) / (T.mundo ? 1100 : 650));
      const amp = T.relieve ? 70 : RELIEVE[key] == null ? 90 : RELIEVE[key];
      const cer = vnoise(x / 950, z / 950, 3) * 0.65 + vnoise(x / 360, z / 360, 9) * 0.35;
      // lejos de la calle manda el mundo: montañas, mesetas, el cañón, el lago, el mar
      let lejos = sh / sw + (cer - 0.3) * amp, cavado = 0;
      if (T.mundo) { const sin = lejos + TR.mundoSuma(T, x, z); lejos = TR.mundoCava(T, x, z, sin); cavado = (sin - lejos) * t; }
      let h = a * (1 - t) + lejos * t;
      if (enPuente[i] === 3) { if (dm < WALL + 320) h = Math.min(h, a - 76); }       // (los techos: abajo, la calle)
      else if (enPuente[i] && dm < WALL + 60) h = Math.min(h, a - (enPuente[i] === 2 ? 110 : 14));    // (que el suelo no asome por el tablero)
      // la ladera: del lado alto de la cornisa, la roca cortada a pique
      const lat = (x - T.xs[i]) * -T.ty[i] + (z - T.ys[i]) * T.tx[i];
      if (corn[i] && cornLado[i] && lat * cornLado[i] < 0) {
        h = Math.max(h, a + 300 * smooth01((dm - TR.ROCA_CORTE - 4) / 130), lejos);
      } else if (corn[i] && dm > corn[i] + 50) {
        // el precipicio: cae de golpe y más allá vuelve a subir el terreno
        // (con mundo, del lado del vacío la ladera sigue bajando hasta el valle: una
        // barranca ancha, no un pozo con paredes)
        // (con relieve, el borde cae y enseguida sigue la ladera de verdad)
        const hondo = a - (T.relieve ? 260 : 360) * smooth01((dm - corn[i] - 50) / 110);
        const vuelve = T.relieve ? smooth01((dm - (corn[i] + 230)) / 260) : T.mundo ? smooth01((dm - (WALL + 700)) / 1100) : smooth01((dm - (WALL + 440)) / 320);
        h = T.relieve ? Math.min(h, hondo) * (1 - vuelve) + h * vuelve : hondo * (1 - vuelve) + Math.max(T.mundo ? Math.min(h, a - 120) : h, hondo) * vuelve;
      }
      if (caja[i] && dm > caja[i]) h = Math.max(h, a + 330 * smooth01((dm - caja[i]) / 170));
      // (sólo afuera de la calle: donde la cruza por un puente, la calle sigue a su altura)
      const fuera = smooth01((dm - (T.wmax ? T.wmax[i] : WALL) - 30) / 90);
      // el cauce, hundido en una zanja de perfil suave (con escalones, las capas
      // del agua y la orilla se pisaban y se veía un mosaico)
      if (fuera > 0) for (const bd of cauces) {
        const dx = x - bd.x, dz = z - bd.y, a = dx * bd.nx + dz * bd.ny;
        if (a < -bd.ext[0] - 60 || a > bd.ext[1] + 60) continue;
        const adentro = bandHalf(bd, a) - Math.abs(dx * bd.ux + dz * bd.uy - bandShift(bd, a));
        // (el fondo ya es parejo en el borde del agua: el talud queda afuera)
        // (y al lado de la calle baja de a poco: una caída de golpe deja asomar el terreno entre el agua)
        if (adentro > -150) { h -= 150 * smooth01((adentro + 150) / 140) * smooth01((dm - (T.wmax ? T.wmax[i] : WALL) - 30) / 260); break; }
      }
      if (T._atajos && T._atajos.length) h = atajoSuelo(T, x, z, h, dm);      // (debajo del salto, el vacío; el camino, parejo)
      const borde = Math.min(ix, iz, nx - 1 - ix, nz - 1 - iz) * cell;
      h *= smooth01(borde / (T.mundo ? 500 : 1300));     // (con mundo, que las montañas lleguen hasta el fondo)
      H[v] = h; near[v] = dm < 4000 ? i : -1;
      // color: el del bioma; roca en los barrancos y en lo alto, nieve en las cumbres
      c.copy(gmix[i]);
      roca.set(ROCA[key] || '#7c7466');
      if (T.relieve) {
        // la montaña entera: pasto abajo, bosque y roca en lo empinado (lo pinta
        // la pasada de la pendiente), nieve de cierta altura para arriba; donde se
        // cortó la ladera para la calle, roca viva; donde se rellenó, tierra
        const nv = T.relieve.nieve || 640;
        if (h > nv) c.lerp(nieve, clamp((h - nv) / 220, 0, 1));
        if (dm < 520 && h > a + 20) c.lerp(roca, clamp((h - a - 20) / 90, 0, 0.9) * (1 - smooth01((dm - 380) / 140)));
        else if (dm < 520 && h < a - 25) c.lerp(new THREE.Color('#7a6650'), clamp((a - h - 25) / 120, 0, 0.6) * (1 - smooth01((dm - 380) / 140)));
        rocaV[v] = ROCA_IDX(key);
        // las mesetas del desierto: roca rojiza a estratos
        if (key === 'duna' && T.mundo) {
          const suma = TR.mundoSuma(T, x, z) * t;
          if (suma > 25) { c.lerp(roca, clamp(suma / 200, 0, 0.55)); c.multiplyScalar(0.84 + 0.16 * Math.sin(h / 16)); }
        }
        // lo que cavó el río (y el tajo de la mina): paredes de roca a franjas
        if (cavado > 30) { c.lerp(roca, clamp(cavado / 160, 0, 0.88)); c.multiplyScalar(0.8 + 0.2 * Math.sin(h / 14)); }
        // la mina: los bancos de dos colores y los taludes oscuros (para que se lea el embudo)
        for (const mn of minas) {
          const d = Math.hypot(x - mn.x, z - mn.y);
          if (d >= mn.r) continue;
          const n = mn.esc || 6, k = (1 - d / mn.r) * n, piso = Math.floor(k);
          c.set(piso % 2 ? '#a8704a' : '#c89060');
          if ((k - piso) * 3 < 1) c.multiplyScalar(0.62);
        }
      } else if (h < a - 30) {
        const k = clamp((a - h) / 220, 0, 1);
        c.lerp(roca, k).multiplyScalar(1 - 0.55 * clamp((a - h) / 360, 0, 1));
      } else if (T.mundo) {
        // una montaña de verdad: abajo sigue el pasto (o la arena), la roca sale
        // donde es empinado (más abajo) y la nieve, de cierta altura para arriba
        const nieveDesde = key === 'hielo' || key === 'lago' ? 420 : key === 'valle' ? 820 : Infinity;
        if (h > nieveDesde) c.lerp(nieve, clamp((h - nieveDesde) / 160, 0, 1));
        // las mesetas y paredes del desierto: estratos de colores
        if ((key === 'duna' || key === 'hardcore') && h > a + 30) c.multiplyScalar(0.86 + 0.14 * Math.sin(h / 17));
        rocaV[v] = ROCA_IDX(key);
        // lo que cavó el río: paredes y fondo de roca, a franjas
        if (cavado > 30) { c.lerp(roca, clamp(cavado / 180, 0, 0.85)); c.multiplyScalar(0.82 + 0.18 * Math.sin(h / 15)); }
      } else if (h > a + 70) {
        c.lerp(roca, clamp((h - a - 70) / 220, 0, 0.75));
        if (key === 'hielo' || key === 'lago') c.lerp(nieve, clamp((h - a - 120) / 160, 0, 1));
      }
      pos[v * 3] = x; pos[v * 3 + 1] = Y_GROUND - 3 + h; pos[v * 3 + 2] = z;
      col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
      uv[v * 2] = x / 340; uv[v * 2 + 1] = z / 340;
    }
  }
  // donde la ladera es empinada asoma la roca (y no se queda la nieve)
  if (T.mundo) {
    const rc = new THREE.Color(), cc = new THREE.Color();
    for (let iz = 1; iz < nz - 1; iz++) {
      for (let ix = 1; ix < nx - 1; ix++) {
        const v = iz * nx + ix;
        if (!rocaV[v]) continue;
        const gx = (H[v + 1] - H[v - 1]) / (2 * cell), gz = (H[v + nx] - H[v - nx]) / (2 * cell);
        const k = clamp((Math.hypot(gx, gz) - 0.55) / 0.6, 0, 0.85);
        if (k <= 0) continue;
        rc.set(ROCA_LISTA[rocaV[v] - 1]);
        cc.setRGB(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]).lerp(rc, k);
        col[v * 3] = cc.r; col[v * 3 + 1] = cc.g; col[v * 3 + 2] = cc.b;
      }
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix, b2 = a + 1, c2 = a + nx, d = c2 + 1;
      idx[k++] = a; idx[k++] = c2; idx[k++] = b2;
      idx[k++] = b2; idx[k++] = c2; idx[k++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, lam({ vertexColors: true, map: detailTexture() }));
  m.matrixAutoUpdate = false;
  // el tablero de los puentes: a esa altura se apoya todo lo que va arriba
  let deck = null;
  if (enPuente.some((v) => v)) {
    deck = new Float32Array(nx * nz).fill(NaN);
    const R = WALL + 25, rc = Math.ceil(R / cell);
    for (let i = 0; i < N; i++) {
      if (!enPuente[i]) continue;
      const cx = Math.round((T.xs[i] - x0) / cell), cz = Math.round((T.ys[i] - z0) / cell);
      for (let jz = cz - rc; jz <= cz + rc; jz++) for (let jx = cx - rc; jx <= cx + rc; jx++) {
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        if ((x0 + jx * cell - T.xs[i]) ** 2 + (z0 + jz * cell - T.ys[i]) ** 2 > R * R) continue;
        const v = jz * nx + jx;
        if (!(deck[v] >= alt[i])) deck[v] = alt[i];
      }
    }
  }
  TER = { x0, z0, cell, nx, nz, h: H, near, T, mesh: m, deck };
  pisoDesdeTerreno();
  return m;
}
// Apoya en el terreno todo lo que ya está armado: las cintas y sólidos (que
// tienen las coordenadas del mundo en los vértices) vértice por vértice, las
// copias una por una y las piezas sueltas por su posición.
const _m4 = new THREE.Matrix4();
// Lo que va pintado en el piso y destruye al tocarlo (un pozo, el hielo roto) se
// CALCA sobre el piso: cada vértice va a la altura del piso que tiene abajo (más
// lo que el objeto lo levantaba), y se dibuja por encima de las capas del piso
// (PISO_OFF). Así nunca queda tapado ni enterrado en una subida o un peralte:
// lo que te destruye siempre se ve. Se marca con userData.calco.
// da vuelta los triángulos de una pieza chata si en conjunto miran para abajo
function mirarArriba(g) {
  const p = g.attributes.position, idx = g.index;
  const n = idx ? idx.count : p.count, at = (k) => (idx ? idx.getX(k) : k);
  let ny = 0;
  for (let k = 0; k + 2 < n; k += 3) {
    const a = at(k), b = at(k + 1), c = at(k + 2);
    const ux = p.getX(b) - p.getX(a), uz = p.getZ(b) - p.getZ(a), vx = p.getX(c) - p.getX(a), vz = p.getZ(c) - p.getZ(a);
    ny += uz * vx - ux * vz;          // (la componente y de u × v)
  }
  if (ny >= 0) return;
  if (idx) { for (let k = 0; k + 2 < n; k += 3) { const b = idx.getX(k + 1); idx.setX(k + 1, idx.getX(k + 2)); idx.setX(k + 2, b); } idx.needsUpdate = true; }
  else { for (let k = 0; k + 2 < n; k += 3) for (const q of ['x', 'y', 'z']) { const G = 'get' + q.toUpperCase(), S = 'set' + q.toUpperCase(), b = p[G](k + 1); p[S](k + 1, p[G](k + 2)); p[S](k + 2, b); } p.needsUpdate = true; }
}
function calcarAlPiso(o) {
  o.updateMatrixWorld(true);
  o.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    if (!g.boundingBox) g.computeBoundingBox();
    const cx = (g.boundingBox.min.x + g.boundingBox.max.x) / 2, cz = (g.boundingBox.min.z + g.boundingBox.max.z) / 2;
    const p = g.attributes.position, hc = hT(cx, cz);
    // (con la misma separación que las capas del piso: en los mapas con terreno
    // van capaK veces más separadas; si no, la calle lo tapaba). Los de material
    // de piso los dobla la placa de video sobre el relieve (respecto de su
    // centro); los demás se doblan acá, vértice por vértice.
    const enPlaca = [].concat(m.material).some((mt) => mt && mt.userData && mt.userData.piso);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), z = p.getZ(k);
      p.setXYZ(k, x - cx, p.getY(k) * capaK + (enPlaca ? 0 : hT(x, z) - hc), z - cz);
    }
    p.needsUpdate = true;
    // (que mire para arriba: si quedó dada vuelta, la cámara —que la ve desde
    // arriba— la descartaba y no se dibujaba)
    mirarArriba(g);
    g.computeVertexNormals();
    g.computeBoundingSphere(); g.computeBoundingBox();
    m.geometry = g;
    m.userData.calcado = [cx, hc, cz];
    for (const mt of [].concat(m.material)) if (mt) Object.assign(mt, PISO_OFF);
  });
  // (cada pieza queda en su centro, sobre el piso: sin moverla más)
  o.traverse((x) => { const c = x.userData.calcado; if (c) x.position.set(c[0], c[1], c[2]); else x.position.set(0, 0, 0); x.rotation.set(0, 0, 0); x.scale.set(1, 1, 1); x.updateMatrix(); });
  o.userData.fijo = true;
}export function applyTerrain(root) {
  const vis = (o) => {
    if (o.userData.calco && !o.userData.fijo) { calcarAlPiso(o); return; }
    if (o.userData.nivelar) {
      // algo que tiene que quedar a nivel (una pileta): se apoya en el punto más
      // alto de su pie, y lo que va hasta el piso se estira hasta el más bajo
      let hmin = Infinity, hmax = -Infinity;
      for (const [x, z] of o.userData.nivelar) { const h = hT(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      o.position.y = hmax;
      const fondo = hmin - hmax - 2;
      for (const ch of o.children) {
        const tope = ch.userData.alPiso;
        if (tope == null) continue;
        ch.scale.y = tope - fondo; ch.position.y = (tope + fondo) / 2;
      }
      o.updateMatrixWorld(true);
      return;
    }
    if (o.userData.fijo) return;
    if (o.isInstancedMesh) {
      const pie = o.userData.pie, cen = o.userData.pieXZ;
      // (lo que no trae su pie: se saca de la caja de la pieza y de su escala)
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox, bx = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x)), bz = Math.max(Math.abs(bb.min.z), Math.abs(bb.max.z));
      // apoyado en una pendiente: que no quede cortado del lado de arriba
      // (como mucho se entierra un quinto) ni flotando del lado de abajo.
      // Vale para todo lo que tenga un pie ancho (una pileta, una plataforma, un
      // galpón), no sólo para el decorado: si no, se apoyaba por el centro y en
      // una ladera quedaba medio enterrado.
      const apoyar = (x, z, R, H) => {
        const hc = hT(x, z);
        if (R < 25 || H < 6) return hc;          // (lo chato, como una raya pintada, sigue al piso por el centro)
        let hmin = hc, hmax = hc;
        for (let j = 0; j < 8; j++) { const a = j * TAU / 8, h = hT(x + Math.cos(a) * R, z + Math.sin(a) * R); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
        return Math.min(Math.max(hc, hmax - 0.2 * H), hmin + 0.45 * H);
      };
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, _m4);
        const e = _m4.elements;
        if (pie) e[13] += apoyar(cen[k * 2], cen[k * 2 + 1], pie[k * 2] * 0.85, pie[k * 2 + 1]);
        else {
          const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
          e[13] += apoyar(e[12], e[14], Math.max(bx * sx, bz * sz) * 0.85, (bb.max.y - bb.min.y) * sy);
        }
        o.setMatrixAt(k, _m4);
      }
      o.instanceMatrix.needsUpdate = true;
      if (o.computeBoundingSphere) o.computeBoundingSphere();
      return;
    }
    const ident = o.position.lengthSq() === 0 && o.rotation.x === 0 && o.rotation.y === 0 && o.rotation.z === 0
      && o.scale.x === 1 && o.scale.y === 1 && o.scale.z === 1;
    if (ident && o.isMesh && !shared.has(o.geometry)) {
      const p = o.geometry.attributes.position;
      for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + hT(p.getX(k), p.getZ(k)));
      p.needsUpdate = true;
      o.geometry.computeBoundingSphere();
      return;
    }
    if (ident && !o.isMesh) { for (const ch of o.children) vis(ch); return; }
    o.position.y += hT(o.position.x, o.position.z);
    o.updateMatrix();
  };
  for (const ch of root.children) vis(ch);
}

// (las variables de este módulo que otros módulos cambian)
export function set_TER(v) { return (TER = v); }
