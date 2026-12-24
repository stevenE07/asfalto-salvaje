// Armar la escena de una pista o de una arena (y sus minijuegos).

import { CURB, ROAD, WALL } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import Common from '/shared/common.js';
import { R3D } from '../render3d.js';
import { atajoHueco, atajosDe, buildAtajosVista, buildOverpass, despejarAtajos, puenteAbierto } from './atajos.js';
import { TAU, bas, capaK, flatGeometry, inst, lam, mesh, pushQuad, ribbon, rng, set_capaK, stripBoxes } from './base.js';
import { buildDecor, sinSolapes } from './decorado.js';
import { buildHitos } from './hitos.js';
import { buildLugares } from './lugares.js';
import { buildMovers, set_trackRefs, trackRefs } from './moviles.js';
import { buildMundo, buildRelleno } from './mundo.js';
import { buildHazards, trackCuts, zoneWeights } from './peligros.js';
import { Y_GROUND, pisoDesdeTerreno } from './piso.js';
import { DECK } from './saltos.js';
import { TER, applyTerrain, buildTerrain, set_TER } from './terreno.js';
import { groundTexture, lavaTexture, stripeTexture } from './texturas.js';

// ------------------------------------------------------------------ escena estática
export function buildTrackScene(T, decor) {
  set_capaK(T.terreno ? 2.5 : 1);
  T._atajos = atajosDe(T);
  const root = new THREE.Group();
  const th = T.theme, b = T.bounds, pad = 3000;
  const gw = b.maxX - b.minX + pad * 2, gh = b.maxY - b.minY + pad * 2;
  const tex = groundTexture(th);
  tex.repeat.set(gw / 340, gh / 340);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), lam({ map: tex }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((b.minX + b.maxX) / 2, T.terreno ? Y_GROUND - 700 : Y_GROUND, (b.minY + b.maxY) / 2);
  if (T.terreno) ground.userData.fijo = true;
  root.add(ground);
  set_TER(null);
  pisoDesdeTerreno();

  // donde pasa el cauce no hay calle; donde la ruta cruza el cauce en otra
  // parte de la vuelta, la banquina se vuelve un puente común
  const { gap, deck } = trackCuts(T);
  // en los otros lugares (pueblo, túnel...) la ruta común se apaga de a poco
  const Z = zoneWeights(T);
  const hay = (i) => !gap[i] && Z.k[i] < 0.5;
  const ruta = (i) => !gap[i] && Z.k[i] < 0.15;
  const sinMuro = (i) => {
    for (let k = 0; k < 3; k++) { const j = (i + k) % T.N; if (gap[j] || Z.en[j]) return true; }
    return false;
  };
  // arriba de un puente la banquina es el tablero de hormigón
  const alto = (i) => T.elev && (T.elev[i] > 8 || T.elev[(i + 1) % T.N] > 8);
  if (deck.some((v) => v) || T.ups.length) root.add(ribbon(T, -(WALL + 10), WALL + 10, 0.4, DECK[T.themeKey] || '#9a9ca6', (i) => hay(i) && (deck[i] || alto(i))));
  if (T.ups.length) buildOverpass(T, root, th);
  // (en los mapas grandes, cada bioma con sus colores de calle, cordón y pared)
  // (los mapas grandes son lugares: su calle, sus bordes y lo que hay al costado)
  if (T.terreno) buildLugares(T, root, Z, gap, deck, alto);
  const claves = T.terreno ? [] : T.biome ? T.biomeKeys : [T.themeKey];
  for (const key of claves) {
    const tb = T.biome ? Tracks.THEMES[key] : th;
    const de = T.biome ? (fn) => (i) => T.biomeKeys[T.biome[i]] === key && fn(i) : (fn) => fn;
    root.add(ribbon(T, -(WALL + 10), WALL + 10, 0.4, tb.runoff, de((i) => hay(i) && !deck[i] && !alto(i))));
    root.add(ribbon(T, -(ROAD + CURB), ROAD + CURB, 1.0, tb.road, de(hay)));
    root.add(ribbon(T, -(ROAD - 14), -(ROAD - 10), 1.5, tb.edge || '#ffffff', de(ruta)));
    root.add(ribbon(T, ROAD - 14, ROAD - 10, 1.5, tb.edge || '#ffffff', de(ruta)));
    root.add(ribbon(T, -3, 3, 1.5, tb.line || '#ffffff', de((i) => ruta(i) && Math.floor(i / 3) % 2 === 0)));
    const nada = de(() => true);
    root.add(stripBoxes(T, [-(ROAD + CURB / 2), ROAD + CURB / 2], 1, 1, 4, CURB, 2, [tb.curbA || '#d8333a', tb.curbB || '#f5f5f5'], false, (i) => !ruta(i) || !nada(i)));
    // (cada lado aparte: el hueco de un atajo es de un solo lado)
    for (const sg of [-1, 1]) root.add(stripBoxes(T, [sg * (WALL + 8)], 3, 2, 58, 16, 29, sg > 0 ? [tb.wallB, tb.wallA] : [tb.wallA, tb.wallB], false, (i) => sinMuro(i) || !nada(i) || puenteAbierto(T, i) || puenteAbierto(T, (i + 2) % T.N) || atajoHueco(T, T.cum[i] + 30, sg)));
  }

  // línea de largada (en los mapas mega, una en cada lugar donde larga una ronda)
  const sq = (ROAD * 2) / 12, pos = [], col = [], idx = [];
  const c = new THREE.Color();
  for (const i0 of T.largadas || [T.startIdx]) {
    const ux = T.tx[i0], uy = T.ty[i0], nx = -uy, ny = ux;
    const wp = (lx, ly) => [T.xs[i0] + ux * lx + nx * ly, T.ys[i0] + uy * lx + ny * ly];
    for (let r = 0; r < 2; r++) for (let k = 0; k < 12; k++) {
      const x0 = -sq + r * sq, y0 = -ROAD + k * sq;
      pushQuad(pos, idx, 1.6, wp(x0, y0), wp(x0 + sq, y0), wp(x0 + sq, y0 + sq), wp(x0, y0 + sq));
      c.set((r + k) % 2 ? 0x15161a : 0xfafafa);
      for (let q = 0; q < 4; q++) col.push(c.r, c.g, c.b);
    }
  }
  // (la calle va adelantada en profundidad para ganarle al terreno; la línea
  // tiene que ganarle a la calle, si no según la distancia aparecía y desaparecía)
  root.add(new THREE.Mesh(flatGeometry(pos, idx, col), lam({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -60 })));

  if (T.feats && T.feats.length) buildHazards(T, root, th);
  buildAtajosVista(T, root);
  set_trackRefs({ movers: [] });
  if (decor) buildDecor(decor, root);
  if (T.props && T.props.length) {
    const r = rng(T.props.length + 11);
    buildDecor(T.props.map((p) => ({ x: p.x, y: p.y, type: p.k, s: p.sc, r: r() * TAU, c: Math.floor(r() * 3) })), root);
  }
  if (T.terreno) {
    // (los hitos sueltos son para los mapas sin relieve: en la montaña, lo que se
    // ve lo pone el mundo)
    trackRefs.hitos = T.relieve ? [] : buildHitos(T, root);
    const piso = buildTerrain(T);
    applyTerrain(root);
    root.add(piso);
    if (T.mundo) trackRefs.vivos = buildMundo(T, root);
    buildRelleno(T, root);
  }
  // (lo que se mueve, después del terreno: las piedras calculan su camino sobre el suelo)
  trackRefs.movers = buildMovers(T, root, th);
  despejarAtajos(T, root);
  // (lo que se mueve no cuenta como fijo: se marca antes de buscar solapes)
  for (const mv of trackRefs.movers || []) for (const o of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o, mv.A, mv.B, ...(mv.vs || []), ...(mv.os || [])]) if (o) o.traverse((m) => { m.userData.vivo = true; });
  R3D.sacadosPorSolape = sinSolapes(root);
  // lo chico que quedó a la altura del auto adentro de lo manejable sin chocarse
  // (un arbusto, una piedra, un cajón): se saca. Usa la misma lista de lo que se
  // choca que la simulación (Tracks.solidos).
  try { R3D.sacadosPorFantasma = R3D.auditarChoques(T, { root, arreglar: true, tiempos: 0 }).sacados; } catch (e) { console.warn('auditarChoques', e); }
  return root;
}

// Lo que cambia en la cancha mientras se juega (plataforma, piso pintado)
export let gameRefs = {};

export function buildArenaScene(A) {
  set_capaK(1);
  const root = new THREE.Group();
  const th = A.theme;
  gameRefs = {};
  if (A.game === 'sumo') return buildSumoScene(A, root);
  const tex = groundTexture(th);
  tex.repeat.set(A.w / 300, A.h / 300);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(A.w, A.h), lam({ map: tex }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(A.w / 2, 0, A.h / 2);
  root.add(floor);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(A.w + 9000, A.h + 9000), lam({ color: A.game === 'futbol' ? 0x2a6a30 : 0x191a1e }));  outer.rotation.x = -Math.PI / 2;
  outer.position.set(A.w / 2, -8, A.h / 2);
  root.add(outer);

  const wallMat = lam({ color: 0x2a2c31 }), topMat = lam({ color: th.wallA });
  // paredes: en la cancha de fútbol, las de los costados tienen la boca del arco
  const walls = [[A.w / 2, -24, A.w + 96, 48], [A.w / 2, A.h + 24, A.w + 96, 48]];
  if (A.goal) {
    const seg = (A.h - A.goal) / 2 + 48;
    for (const x of [-24, A.w + 24]) { walls.push([x, seg / 2 - 48, 48, seg]); walls.push([x, A.h + 48 - seg / 2, 48, seg]); }
  } else walls.push([-24, A.h / 2, 48, A.h + 96], [A.w + 24, A.h / 2, 48, A.h + 96]);
  for (const [x, z, w, d] of walls) {
    const m = mesh(['box', w, 86, d], wallMat);
    m.position.set(x, 43, z); root.add(m);
    const t = mesh(['box', w + 6, 10, d + 6], topMat);
    t.position.set(x, 90, z); root.add(t);
  }
  if (A.game === 'futbol') buildPitch(A, root);
  if (A.game === 'pintura') buildPaintLayer(A, root);
  if (A.game === 'refugio') buildCaldera(A, root);
  if (A.game === 'corona') {
    // las almenas del castillo arriba de las paredes
    for (let x = 40; x < A.w; x += 120) for (const z of [-24, A.h + 24]) { const m = mesh(['box', 50, 24, 50], lam({ color: 0x9a8f7a })); m.position.set(x, 104, z); root.add(m); }
  }
  const tk = A.themeKey;
  const pMat = lam({ color: tk === 'castillo' ? 0x8a8270 : tk === 'hardcore' ? 0x2a1c1c : 0x24262b }), rimMat = lam({ color: th.wallA });
  for (const k of A.circles) {
    const m = mesh(['cyl', k.r, k.r, 74, 24], pMat);
    m.position.set(k.x, 37, k.y); root.add(m);
    const r = mesh(['cyl', k.r + 4, k.r + 4, 9, 24], rimMat);
    r.position.set(k.x, 76, k.y); root.add(r);
  }
  const cols = tk === 'castillo' ? [0x8a8270, 0x7d7564, 0x948c7a] : [0xb5452f, 0x2f6db5, 0x3f8f4a];
  A.rects.forEach((q, i) => {
    const m = mesh(['box', q.w, 58, q.h], lam({ color: cols[i % 3] }));
    m.position.set(q.x + q.w / 2, 29, q.y + q.h / 2);
    root.add(m);
  });
  dressArena(A, root);
  return root;
}
function dressArena(A, root) {
  const rnd = rng(A.w * 7 + A.h * 13 + A.name.length * 101);
  const tk = A.themeKey, W = A.w, H = A.h;
  const add = (o) => { root.add(o); return o; };
  // algo pintado en el piso (adentro o afuera)
  const decal = (spec, color, op, x, z, ry, sx, sz, y) => {
    const m = mesh(spec, bas({ color, transparent: op < 1, opacity: op, depthWrite: false }));
    m.position.set(x, y == null ? 0.4 : y, z); m.rotation.y = ry || 0; m.scale.set(sx || 1, 1, sz || 1);
    return add(m);
  };
  // un punto afuera de las paredes, entre d0 y d1 de distancia, sin pisar lo ya puesto
  const usados = [];
  const afuera = (d0, d1, r, lados) => {
    for (let n = 0; n < 30; n++) {
      const lado = lados ? lados[Math.floor(rnd() * lados.length)] : Math.floor(rnd() * 4);
      const d = 48 + d0 + rnd() * (d1 - d0);
      let x, z;
      if (lado === 0) { x = -300 + rnd() * (W + 600); z = -d; }
      else if (lado === 1) { x = -300 + rnd() * (W + 600); z = H + d; }
      else if (lado === 2) { x = -d; z = -300 + rnd() * (H + 600); }
      else { x = W + d; z = -300 + rnd() * (H + 600); }
      if (usados.some((u) => Math.hypot(u[0] - x, u[1] - z) < u[2] + r)) continue;
      usados.push([x, z, r]);
      return [x, z];
    }
    return null;
  };
  // paneles pegados a la cara de adentro de las paredes
  const paneles = (cada, ancho, alto, y, colores, lados = [0, 1, 2, 3]) => {
    const L = [];
    for (const lado of lados) {
      const largo = lado < 2 ? W : H;
      for (let s = cada / 2, i = 0; s < largo; s += cada, i++) {
        if (A.goal && lado >= 2 && Math.abs(s - H / 2) < A.goal / 2 + ancho) continue;   // la boca del arco
        const c = colores[i % colores.length];
        if (lado === 0) L.push({ x: s, y, z: 1.5, sx: ancho, sy: alto, sz: 3, c });
        if (lado === 1) L.push({ x: s, y, z: H - 1.5, sx: ancho, sy: alto, sz: 3, c });
        if (lado === 2) L.push({ x: 1.5, y, z: s, sx: 3, sy: alto, sz: ancho, c });
        if (lado === 3) L.push({ x: W - 1.5, y, z: s, sx: 3, sy: alto, sz: ancho, c });
      }
    }
    add(inst(['box', 1, 1, 1], L));
  };
  // franja a rayas al pie de las paredes
  const franjaPeligro = (a, b, ancho) => {
    for (const [x, z, w, d] of [[W / 2, ancho / 2, W, ancho], [W / 2, H - ancho / 2, W, ancho], [ancho / 2, H / 2, ancho, H], [W - ancho / 2, H / 2, ancho, H]]) {
      const t = stripeTexture(a, b);
      t.repeat.set(Math.max(w, d) / 64, 1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bas({ map: t, transparent: true, opacity: 0.85, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      if (d > w) m.rotation.z = Math.PI / 2;
      m.scale.set(Math.max(w, d), ancho, 1);
      m.position.set(x, 0.5, z);
      add(m);
    }
  };
  // torres de luz en las esquinas
  const torresLuz = (alto, color) => {
    const L = [], P = [], F = [];
    for (const [x, z] of [[-110, -110], [W + 110, -110], [-110, H + 110], [W + 110, H + 110]]) {
      usados.push([x, z, 90]);
      L.push({ x, y: alto / 2, z, sx: 1, sy: alto, sz: 1, c: 0x3a3c44 });
      const ry = Math.atan2(x - W / 2, z - H / 2);
      P.push({ x, y: alto, z, ry, sx: 120, sy: 60, sz: 14, c: 0x2a2c33 });
      F.push({ x: x - Math.sin(ry) * 8, y: alto, z: z - Math.cos(ry) * 8, ry, sx: 108, sy: 48, sz: 4, c: color });
    }
    add(inst(['cyl', 9, 13, 1, 8], L));
    add(inst(['box', 1, 1, 1], P));
    add(inst(['box', 1, 1, 1], F, true));
  };
  const decor = [];
  const sembrar = (n, tipos, d0, d1, s0, s1) => {
    for (let i = 0; i < n; i++) {
      const p = afuera(d0, d1, 40 * s1);
      if (!p) continue;
      decor.push({ x: p[0], y: p[1], type: tipos[Math.floor(rnd() * tipos.length)], s: s0 + rnd() * (s1 - s0), r: rnd() * TAU, c: Math.floor(rnd() * 3) });
    }
  };

  if (tk === 'fabrica') {
    // un galpón / chatarrería: contenedores apilados, tambores, cubiertas, autos hechos pelota
    franjaPeligro('#f2c230', '#1d1e22', 36);
    paneles(150, 110, 34, 40, ['#f2c230', '#26282c']);
    for (let i = 0; i < 26; i++) decal(['circ', 1, 18], 0x15161a, 0.28 + rnd() * 0.2, 80 + rnd() * (W - 160), 80 + rnd() * (H - 160), rnd() * TAU, 30 + rnd() * 60, 18 + rnd() * 40);
    // las líneas de los boxes del galpón
    for (let x = 300; x < W - 200; x += 300) { decal(['box', 6, 0.5, 160], 0xf2f2f2, 0.35, x, 60 + 80); decal(['box', 6, 0.5, 160], 0xf2f2f2, 0.35, x, H - 140); }
    if (A.game === 'papa') {
      // una diana pintada en el medio, chamuscada de tanto bombazo
      decal(['ring', 230, 250, 64], 0xd93a3a, 0.5, W / 2, H / 2);
      decal(['ring', 330, 342, 64], 0xf2c230, 0.45, W / 2, H / 2);
      for (let i = 0; i < 9; i++) decal(['circ', 1, 14], 0x0d0d0f, 0.35, 150 + rnd() * (W - 300), 150 + rnd() * (H - 300), 0, 40 + rnd() * 70, 40 + rnd() * 70, 0.6);
    }
    torresLuz(260, 0xfff1c2);
    const cont = [], acan = [], tamb = [], tapas = [], cub = [], autos = [];
    const CC = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xe07a1f, 0x8a8f99];
    for (let i = 0; i < 16; i++) {
      const p = afuera(40, 420, 150); if (!p) continue;
      const ry = rnd() < 0.5 ? 0 : Math.PI / 2, pisos = 1 + Math.floor(rnd() * 3), c = CC[Math.floor(rnd() * CC.length)];
      for (let k = 0; k < pisos; k++) {
        const cc = k ? CC[Math.floor(rnd() * CC.length)] : c, r2 = ry + (rnd() - 0.5) * 0.15;
        cont.push({ x: p[0], y: 45 + k * 90, z: p[1], ry: r2, sx: 240, sy: 88, sz: 96, c: cc });
        // las costillas de la chapa
        for (let j = -5; j <= 5; j++) acan.push({ x: p[0] + Math.cos(r2) * j * 20, y: 45 + k * 90, z: p[1] - Math.sin(r2) * j * 20, ry: r2, sx: 6, sy: 84, sz: 100, c: new THREE.Color(cc).multiplyScalar(0.8).getHex() });
      }
    }
    for (let i = 0; i < 14; i++) {
      const p = afuera(30, 380, 70); if (!p) continue;
      const n = 2 + Math.floor(rnd() * 4), c = [0xc0392b, 0x2f6db5, 0x3f8f4a, 0xd8a21f][Math.floor(rnd() * 4)];
      for (let k = 0; k < n; k++) {
        const x = p[0] + (rnd() - 0.5) * 80, z = p[1] + (rnd() - 0.5) * 80;
        tamb.push({ x, y: 24, z, c }); tapas.push({ x, y: 48.5, z, c: 0x2a2c31 });
      }
    }
    for (let i = 0; i < 12; i++) {
      const p = afuera(30, 380, 40); if (!p) continue;
      const n = 2 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) cub.push({ x: p[0] + (rnd() - 0.5) * 4, y: 6 + k * 12, z: p[1] + (rnd() - 0.5) * 4, c: 0x1c1c20 });
    }
    for (let i = 0; i < 10; i++) {
      const p = afuera(50, 450, 70); if (!p) continue;
      autos.push({ x: p[0], y: 16 + rnd() * 6, z: p[1], ry: rnd() * TAU, rz: (rnd() - 0.5) * 0.4, rx: (rnd() - 0.5) * 0.3, sx: 88, sy: 30, sz: 48, c: CC[Math.floor(rnd() * CC.length)] });
    }
    add(inst(['box', 1, 1, 1], cont)); add(inst(['box', 1, 1, 1], acan)); add(inst(['box', 1, 1, 1], autos));
    add(inst(['cyl', 20, 20, 48, 12], tamb)); add(inst(['cyl', 20.5, 20.5, 2, 12], tapas));
    add(inst(['cyl', 28, 28, 12, 14], cub));
    sembrar(14, ['rock', 'bush'], 300, 900, 0.7, 1.2);
  }

  if (tk === 'cancha') {
    // el estadio: pasto cortado a franjas, carteles de publicidad, tribunas llenas y torres de luz
    const n = 14;
    for (let i = 0; i < n; i += 2) decal(['box', W / n, 0.5, H], 0xffffff, 0.06, (i + 0.5) * (W / n), H / 2, 0, 1, 1, 0.3);
    paneles(160, 140, 34, 40, ['#ffffff', '#2f6db5', '#d93a3a', '#f2c230'], [0, 1]);
    torresLuz(340, 0xfff6d8);
    const grada = [], gente = [], caras = [];
    const T = Common.TEAMS, GC = [new THREE.Color(T[0].hex).getHex(), new THREE.Color(T[1].hex).getHex(), 0xf5f5f5, 0xf2c230, 0x22252b];
    for (const lado of [0, 1]) {
      for (let f = 0; f < 6; f++) {
        const d = 48 + 30 + f * 46, z = lado ? H + d : -d, y = 14 + f * 26;
        grada.push({ x: W / 2, y: y / 2, z, sx: W + 80, sy: y, sz: 46, c: f % 2 ? 0x8d929c : 0x9ca1ab });
        for (let x = 30; x < W; x += 30) {
          if (rnd() < 0.12) continue;
          const xx = x + (rnd() - 0.5) * 8, mitad = xx < W / 2 ? 0 : 1;
          const c = rnd() < 0.7 ? GC[mitad] : GC[2 + Math.floor(rnd() * 3)];
          gente.push({ x: xx, y: y + 12, z: z + (lado ? 4 : -4), sx: 16, sy: 20, sz: 12, c });
          caras.push({ x: xx, y: y + 27, z: z + (lado ? 4 : -4), c: [0xf1c7a0, 0xc8956a, 0x8d5a3b][Math.floor(rnd() * 3)] });
        }
      }
      // el techo de la tribuna
      grada.push({ x: W / 2, y: 260, z: lado ? H + 380 : -380, sx: W + 120, sy: 10, sz: 200, c: 0xd8dbe0 });
    }
    for (const lado of [0, 1]) for (let x = 0; x <= W; x += W / 6) grada.push({ x, y: 130, z: lado ? H + 470 : -470, sx: 14, sy: 260, sz: 14, c: 0x6a6e78 });
    add(inst(['box', 1, 1, 1], grada)); add(inst(['box', 1, 1, 1], gente)); add(inst(['sph', 7, 6, 5], caras));
    // detrás de los arcos: banderines y árboles
    for (const x of [-140, W + 140]) for (let z = 80; z < H; z += 200) {
      if (Math.abs(z - H / 2) < A.goal / 2 + 80) continue;
      usados.push([x, z, 60]);
    }
    sembrar(24, ['tree', 'bush', 'tree'], 560, 1000, 0.8, 1.3);   // (más allá de las tribunas)
    // bandera de cada equipo flameando en los costados (la animación la da el viento)
    const banderas = [];
    for (const [x, t] of [[-90, 0], [W + 90, 1]]) for (const z of [H / 2 - A.goal / 2 - 160, H / 2 + A.goal / 2 + 160]) {
      banderas.push({ x, y: 80, z, sx: 1, sy: 160, sz: 1, c: 0xdddddd, poste: 1 });
      banderas.push({ x, y: 145, z: z + 40, sx: 4, sy: 50, sz: 80, c: GC[t] });
    }
    add(inst(['box', 1, 1, 1], banderas.map((b) => (b.poste ? Object.assign({}, b, { sx: 6, sz: 6 }) : b))));
  }

  if (tk === 'lienzo') {
    // un taller de pintura gigante: baldes, pinceles, lápices y manchas de todos los colores
    const PAL = [0xff4d6d, 0x3fa7ff, 0xffd23f, 0x4fd16b, 0xb06bff, 0xff8a3d];
    torresLuz(240, 0xffffff);
    paneles(120, 90, 40, 40, PAL.map((c) => '#' + c.toString(16).padStart(6, '0')));
    for (let i = 0; i < 40; i++) {
      const p = afuera(0, 700, 30); if (!p) continue;
      decal(['circ', 1, 14], PAL[Math.floor(rnd() * PAL.length)], 0.9, p[0], p[1], rnd() * TAU, 20 + rnd() * 70, 20 + rnd() * 50, -7);
    }
    const baldes = [], pintura = [], asas = [], lapiz = [], punta = [], mina = [];
    for (let i = 0; i < 12; i++) {
      const p = afuera(40, 500, 90); if (!p) continue;
      const c = PAL[i % PAL.length], tumbado = rnd() < 0.3;
      if (tumbado) {
        const ry = rnd() * TAU;
        baldes.push({ x: p[0], y: 50, z: p[1], rz: Math.PI / 2, ry, c: 0xe8e8ee });
        // la pintura derramada
        decal(['circ', 1, 20], c, 1, p[0] + Math.cos(ry) * 90, p[1] - Math.sin(ry) * 90, rnd() * TAU, 110, 70, -6.5);
      } else {
        baldes.push({ x: p[0], y: 45, z: p[1], c: 0xe8e8ee });
        pintura.push({ x: p[0], y: 90.5, z: p[1], c });
        asas.push({ x: p[0], y: 100, z: p[1], rx: Math.PI / 2, ry: rnd() * TAU, c: 0x8a8f99 });
      }
    }
    for (let i = 0; i < 8; i++) {
      const p = afuera(60, 500, 180); if (!p) continue;
      const ry = rnd() * TAU, c = PAL[i % PAL.length];
      lapiz.push({ x: p[0], y: 16, z: p[1], ry, rz: Math.PI / 2, sy: 300, c });
      punta.push({ x: p[0] + Math.cos(ry) * 180, y: 16, z: p[1] - Math.sin(ry) * 180, ry, rz: -Math.PI / 2, c: 0xf0d2a0 });
      mina.push({ x: p[0] + Math.cos(ry) * 205, y: 16, z: p[1] - Math.sin(ry) * 205, ry, rz: -Math.PI / 2, c });
    }
    add(inst(['cyl', 55, 45, 90, 16], baldes)); add(inst(['cyl', 52, 52, 1, 16], pintura, true));
    add(inst(['ring', 40, 44, 20], asas, true, { side: THREE.DoubleSide }));
    add(inst(['cyl', 16, 16, 1, 6], lapiz)); add(inst(['cyl', 0.1, 16, 60, 6], punta)); add(inst(['cyl', 0.1, 5, 12, 6], mina));
  }

  if (tk === 'castillo') {
    // el castillo: foso con agua, torres en las esquinas con banderas, estandartes y alfombra al trono
    const foso = new THREE.Mesh(new THREE.PlaneGeometry(W + 640, H + 640), bas({ color: 0x2c6a8f }));
    foso.rotation.x = -Math.PI / 2; foso.position.set(W / 2, -6, H / 2); add(foso);
    const orilla = new THREE.Mesh(new THREE.PlaneGeometry(W + 200, H + 200), lam({ color: 0x7d826d }));
    orilla.rotation.x = -Math.PI / 2; orilla.position.set(W / 2, -5, H / 2); add(orilla);
    const pasto = [];
    for (const [x, z, w, d] of [[W / 2, -900, W + 4000, 1160], [W / 2, H + 900, W + 4000, 1160], [-900, H / 2, 1160, H + 4000], [W + 900, H / 2, 1160, H + 4000]]) pasto.push({ x, y: -4.5, z, sx: w, sy: 1, sz: d, c: 0x4f8a3e });
    add(inst(['box', 1, 1, 1], pasto));
    // el puente levadizo
    add(inst(['box', 1, 1, 1], [{ x: W / 2, y: -3, z: H + 210, sx: 180, sy: 8, sz: 240, c: 0x7a5636 }, { x: W / 2, y: -3, z: -210, sx: 180, sy: 8, sz: 240, c: 0x7a5636 }]));
    const torre = [], almena = [], techo = [], mastil = [], bandera = [];
    for (const [x, z] of [[-150, -150], [W + 150, -150], [-150, H + 150], [W + 150, H + 150]]) {
      torre.push({ x, y: 80, z, c: 0x9a8f7a });
      for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU; almena.push({ x: x + Math.cos(a) * 78, y: 172, z: z + Math.sin(a) * 100, ry: -a, c: 0x9a8f7a }); }
      techo.push({ x, y: 240, z, c: 0x5a4a6a });
      mastil.push({ x, y: 330, z, sx: 4, sy: 70, sz: 4, c: 0x444444 });
      bandera.push({ x: x + 30, y: 350, z, sx: 60, sy: 34, sz: 2, c: 0xc9a227 });
    }
    add(inst(['cyl', 88, 96, 160, 20], torre)); add(inst(['box', 28, 24, 28], almena));
    add(inst(['cone', 104, 120, 20], techo, false, { side: THREE.DoubleSide }));
    add(inst(['box', 1, 1, 1], mastil)); add(inst(['box', 1, 1, 1], bandera, true));
    // estandartes violetas con una franja dorada, colgados de las paredes
    paneles(240, 70, 70, 50, ['#5a4a6a']);
    paneles(240, 70, 8, 22, ['#c9a227']);
    // la alfombra roja hasta el trono del medio y las baldosas
    for (const [x, z, w, d] of [[W / 4, H / 2, W / 2 - 180, 90], [W * 0.75, H / 2, W / 2 - 180, 90], [W / 2, H / 4, 90, H / 2 - 180], [W / 2, H * 0.75, 90, H / 2 - 180]]) {
      decal(['box', w, 0.5, d], 0x9a2230, 0.55, x, z, 0, 1, 1, 0.5);
      decal(['box', w + (w > d ? 0 : 14), 0.5, d + (w > d ? 14 : 0)], 0xc9a227, 0.35, x, z, 0, 1, 1, 0.45);
    }
    const lin = [];
    for (let x = 100; x < W; x += 100) lin.push(x, 0.35, 0, x, 0.35, H);
    for (let z = 100; z < H; z += 100) lin.push(0, 0.35, z, W, 0.35, z);
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(lin, 3));
    add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x6f7462, transparent: true, opacity: 0.6 })));
    // el trono: el pilar del medio con techo en punta
    for (const k of A.circles) add(inst(['cone', k.r + 14, 90, 20], [{ x: k.x, y: 125, z: k.y, c: 0x5a4a6a }], false, { side: THREE.DoubleSide }));
    for (let i = 0; i < 30; i++) { const p = afuera(380, 1100, 50); if (p) decor.push({ x: p[0], y: p[1], type: rnd() < 0.7 ? 'pine' : 'tree', s: 0.9 + rnd() * 0.6, r: rnd() * TAU, c: Math.floor(rnd() * 3) }); }
  }

  if (tk === 'hardcore') {
    // el cráter: roca negra alrededor, ríos de lava afuera, calaveras y columnas de humo
    franjaPeligro('#f2c230', '#1d1517', 30);
    paneles(200, 120, 20, 70, ['#e05a1f', '#1d1517']);
    const rocas = [];
    for (let i = 0; i < 70; i++) {
      const p = afuera(20, 700, 70); if (!p) continue;
      const s = 1.2 + rnd() * 3;
      rocas.push({ x: p[0], y: 10 * s, z: p[1], ry: rnd() * TAU, rx: rnd(), sx: 30 * s, sy: 22 * s * (0.8 + rnd()), sz: 30 * s, c: [0x2b2023, 0x3a2a2a, 0x1e1618][Math.floor(rnd() * 3)] });
    }
    add(inst(['dod', 1], rocas));
    // ríos de lava que bajan del cráter
    const rios = [];
    for (let k = 0; k < 10; k++) {
      let p = afuera(10, 60, 10); if (!p) continue;
      let [x, z] = p, a = Math.atan2(z - H / 2, x - W / 2);
      for (let i = 0; i < 7; i++) {
        const len = 70 + rnd() * 90, nx = x + Math.cos(a) * len, nz = z + Math.sin(a) * len;
        rios.push({ x: (x + nx) / 2, y: -6.5, z: (z + nz) / 2, ry: -a, sx: len + 10, sy: 1, sz: 18 + rnd() * 16 - i * 2, c: i % 2 ? 0xff6a1a : 0xff8a2a });
        x = nx; z = nz; a += (rnd() - 0.5) * 0.9;
      }
    }
    add(inst(['box', 1, 1, 1], rios, true));
    sembrar(18, ['skull', 'rock', 'skull'], 30, 500, 0.8, 1.4);
  }

  if (decor.length) buildDecor(decor, root);
}

// ---- alrededor del sumo: pilares de piedra con braseros y rocas en la lava
function dressSumo(A, root) {
  const rnd = rng(4242), cx = A.w / 2, cz = A.h / 2, R0 = A.round;
  const pil = [], fuego = [], rocas = [], brillo = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + Math.PI / 8, r = R0 + 240;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    pil.push({ x, y: 40, z, c: 0x5a4a3c });
    fuego.push({ x, y: 128, z, c: 0xffa030 });
    brillo.push({ x, y: -38.5, z, sx: 90, sz: 90, c: 0xff8a2a });
  }
  for (let i = 0; i < 46; i++) {
    const a = rnd() * TAU, r = R0 + 380 + rnd() * 1400, s = 1 + rnd() * 3.5;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    rocas.push({ x, y: -40 + 8 * s, z, ry: rnd() * TAU, sx: 30 * s, sy: 20 * s, sz: 30 * s, c: [0x2b2023, 0x3a2a2a, 0x1e1618][Math.floor(rnd() * 3)] });
    brillo.push({ x, y: -38.5, z, sx: 50 * s, sz: 50 * s, c: 0xff6a1a });
  }
  root.add(inst(['cyl', 34, 42, 160, 10], pil));
  root.add(inst(['cyl', 44, 30, 18, 10], pil.map((p) => Object.assign({}, p, { y: 118, c: 0x2a2224 }))));
  root.add(inst(['sph', 22, 8, 6], fuego, true));
  root.add(inst(['dod', 1], rocas));
  root.add(inst(['circ', 1, 20], brillo, true, { transparent: true, opacity: 0.45, depthWrite: false }));
}
function buildCaldera(A, root) {
  let s = 99;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // grietas: tramos finitos que zigzaguean por el piso
  const grietas = bas({ color: 0xff6a1a, transparent: true, opacity: 0.2, depthWrite: false });
  for (let k = 0; k < 26; k++) {
    let x = rnd() * A.w, y = rnd() * A.h, a = rnd() * Math.PI * 2;
    const n = 3 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const len = 50 + rnd() * 90, nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len;
      if (nx < 30 || ny < 30 || nx > A.w - 30 || ny > A.h - 30) break;   // que no se salga de la caldera
      const m = mesh(['box', len, 1, 5 + rnd() * 6], grietas);
      m.position.set((x + nx) / 2, 0.8, (y + ny) / 2); m.rotation.y = -a;
      root.add(m);
      x = nx; y = ny; a += (rnd() - 0.5) * 1.4;
    }
  }
  // la lava: arranca escondida abajo del piso y sube cuando revienta
  const tex = lavaTexture();
  tex.repeat.set(A.w / 380, A.h / 380);
  const lava = new THREE.Mesh(new THREE.PlaneGeometry(A.w, A.h), bas({ map: tex, transparent: true, opacity: 0, depthWrite: false }));
  lava.rotation.x = -Math.PI / 2;
  lava.position.set(A.w / 2, -4, A.h / 2);
  lava.visible = false;
  root.add(lava);
  gameRefs.lava = { mesh: lava, tex, grietas, k: 0, last: 0 };
}

// ---- la cancha: líneas blancas y los dos arcos con su red
function buildPitch(A, root) {
  const line = bas({ color: 0xffffff, transparent: true, opacity: 0.8 });
  const L = (x, z, w, d) => { const m = mesh(['box', w, 1, d], line); m.position.set(x, 1, z); root.add(m); };
  L(A.w / 2, A.h / 2, 8, A.h);                                     // mitad de cancha
  const c = mesh(['ring', 190, 198, 64], line); c.position.set(A.w / 2, 1, A.h / 2); root.add(c);
  const p = mesh(['circ', 10, 16], line); p.position.set(A.w / 2, 1.2, A.h / 2); root.add(p);
  for (const [x0, sg] of [[0, 1], [A.w, -1]]) {
    // área grande
    const aw = 330, ah = A.goal + 320;
    L(x0 + sg * aw, A.h / 2, 8, ah);
    L(x0 + sg * aw / 2, A.h / 2 - ah / 2, aw, 8);
    L(x0 + sg * aw / 2, A.h / 2 + ah / 2, aw, 8);
  }
  // los arcos: palos, travesaño y red, del color de cada equipo
  const T = Common.TEAMS;
  for (const [x0, sg, team] of [[0, -1, 0], [A.w, 1, 1]]) {
    const col = new THREE.Color(T[team].hex).getHex();
    const post = lam({ color: 0xffffff }), net = bas({ color: col, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    const fondo = x0 + sg * 140;
    for (const z of [A.h / 2 - A.goal / 2, A.h / 2 + A.goal / 2]) {
      const m = mesh(['box', 12, 70, 12], post); m.position.set(x0, 35, z); root.add(m);
      const lado = mesh(['box', 140, 60, 4], net); lado.position.set(x0 + sg * 70, 30, z); root.add(lado);
    }
    const trav = mesh(['box', 12, 12, A.goal + 12], post); trav.position.set(x0, 70, A.h / 2); root.add(trav);
    const back = mesh(['box', 4, 60, A.goal], net); back.position.set(fondo, 30, A.h / 2); root.add(back);
    const piso = mesh(['box', 140, 1, A.goal], bas({ color: col, transparent: true, opacity: 0.25 })); piso.position.set(x0 + sg * 70, 0.5, A.h / 2); root.add(piso);
  }
}

// ---- el piso pintable: una textura de una baldosa por pixel
function buildPaintLayer(A, root) {
  const PC = Common.PAINT_CELL;
  const pw = Math.ceil(A.w / PC), ph = Math.ceil(A.h / PC);
  const data = new Uint8Array(pw * ph * 4);
  const tex = new THREE.DataTexture(data, pw, ph, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(pw * PC, ph * PC), bas({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set((pw * PC) / 2, 1.5, (ph * PC) / 2);
  root.add(m);
  // grilla suave para que se lean las baldosas (sólo adentro de la cancha)
  const pts = [];
  for (let i = 0; i <= pw; i++) { const x = Math.min(i * PC, A.w); pts.push(x, 0.8, 0, x, 0.8, A.h); }
  for (let j = 0; j <= ph; j++) { const z = Math.min(j * PC, A.h); pts.push(0, 0.8, z, A.w, 0.8, z); }
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  root.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0xcfc8b8, transparent: true, opacity: 0.5 })));
  gameRefs.paint = { tex, data, pw, ph, last: '' };
}

// ---- el sumo: una plataforma redonda sobre lava, sin paredes
function buildSumoScene(A, root) {
  const cx = A.w / 2, cz = A.h / 2;
  const lava = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000), bas({ color: 0x8a1e08 }));
  lava.rotation.x = -Math.PI / 2; lava.position.set(cx, -40, cz); root.add(lava);
  const brillo = mesh(['circ', 1, 64], bas({ color: 0xff6a1a, transparent: true, opacity: 0.55 }));
  brillo.scale.set(A.round * 1.5, 1, A.round * 1.5); brillo.position.set(cx, -39, cz); root.add(brillo);
  // la plataforma es un cilindro que se escala al radio que va quedando
  const plat = new THREE.Group();
  const cuerpo = mesh(['cyl', 1, 1, 1, 64], lam({ color: 0x6a5a48 }));
  cuerpo.scale.set(1, 40, 1); cuerpo.position.y = -20;
  const tope = mesh(['circ', 1, 64], lam({ color: 0xb9a27a }));
  tope.position.y = 0.5;
  const aro = mesh(['ring', 0.95, 1, 64], bas({ color: 0xe05a1f }));
  aro.position.y = 1.2;
  const dentro = mesh(['ring', 0.28, 0.3, 48], bas({ color: 0x8a6a48 }));
  dentro.position.y = 1;
  plat.add(cuerpo, tope, aro, dentro);
  plat.position.set(cx, 0, cz);
  plat.scale.set(A.round, 1, A.round);
  root.add(plat);
  gameRefs.plat = plat;
  dressSumo(A, root);
  return root;
}
