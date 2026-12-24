// El mundo alrededor de la calle: pueblos, montañas, ríos, el mar, y el relleno
// de lo que queda vacío.

import { ROAD, WALL, pointAt, spanAt, zoneK, zoneWall } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { TAU, at, bas, flatGeometry, inst, lam, pushQuad, rail, rng } from './base.js';
import { NEON, buildDecor } from './decorado.js';
import { HITOS } from './hitos.js';
import { MARGEN_DECOR } from './luces.js';
import { libre, parcela, vaciarBolsa } from './lugares.js';
import { instVivo, ponerInst, trackRefs } from './moviles.js';
import { Y_GROUND } from './piso.js';
import { liquido } from './saltos.js';
import { TER, applyTerrain, hT, hTerreno, nearT, vnoise } from './terreno.js';

export function lejosCalle(T, x, z) {
  let bd = Infinity, bi = 0;
  for (let i = 0; i < T.N; i += 3) { const d = (T.xs[i] - x) ** 2 + (T.ys[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  const key = T.biome ? T.biomeKeys[T.biome[bi]] : T.themeKey;
  return { d: Math.sqrt(bd) - (T.wmax ? T.wmax[bi] - WALL : 0), i: bi, key };
}
// ventanas: una grilla en la pared, según dónde está en el mundo (así no se
// estiran con el tamaño del edificio); algunas prendidas
export function ventanas(mat, noche) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  mat4 mW = modelMatrix;\n  #ifdef USE_INSTANCING\n  mW = modelMatrix * instanceMatrix;\n  #endif\n  vWP = (mW * vec4(position, 1.0)).xyz; vWN = normalize(mat3(mW) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;\nfloat hv(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (abs(vWN.y) < 0.5) {
    float u = (abs(vWN.x) > 0.5 ? vWP.z : vWP.x) / 13.0, v = vWP.y / 16.0;
    vec2 c = floor(vec2(u, v)), f = fract(vec2(u, v));
    float marco = step(0.18, f.x) * step(f.x, 0.82) * step(0.25, f.y) * step(f.y, 0.8) * step(1.0, c.y);
    float h = hv(c + floor(vWP.xz / 97.0) * 7.0);
    vec3 luz = h > 0.93 ? vec3(0.4, 0.9, 1.0) : vec3(1.0, 0.8, 0.45);
    float prendida = step(${noche ? '0.55' : '0.8'}, h);
    totalEmissiveRadiance += marco * (prendida * luz * ${noche ? '0.75' : '0.35'} + (1.0 - prendida) * vec3(0.03, 0.04, 0.07));
    diffuseColor.rgb *= 1.0 - marco * 0.45;
  }`);
  };
}
// los detalles de una casa (puerta con escalón y alero, ventanas con marco y
// postigos, zócalo, chimenea), para las de la calle principal y las del pueblo
export function detallesCasa(T, boxes, rnd, s, lat, A, dep, h, c, seco) {
    const sgn = Math.sign(lat) || 1, fr = lat - sgn * (dep / 2 + 0.8), osc = new THREE.Color(c).multiplyScalar(0.72).getHex();
    boxes.push(at(T, s, lat, 2.5, { sx: A + 2, sy: 5, sz: dep + 2, c: osc }));
    const pu = (rnd() - 0.5) * A * 0.4;
    boxes.push(at(T, s + pu, fr, 12, { sx: 15, sy: 24, sz: 1.6, c: [0x5a3a22, 0x2a4a6a, 0x6a2a22, 0x3a5a3a][Math.floor(rnd() * 4)] }));
    boxes.push(at(T, s + pu, lat - sgn * (dep / 2 + 4), 1, { sx: 22, sy: 2, sz: 8, c: 0x9a9690 }));
    if (rnd() < 0.5) boxes.push(at(T, s + pu, lat - sgn * (dep / 2 + 6), 27, { sx: 26, sy: 2, sz: 12, c: osc }));
    const nv = Math.max(1, Math.floor(A / 36)), vidrio = seco ? 0x4a5a6a : 0x6a8aa8;
    for (let k = 0; k < nv; k++) {
      const u = -A / 2 + (A * (k + 0.5)) / nv;
      if (Math.abs(u - pu) < 18) continue;
      boxes.push(at(T, s + u, fr - sgn * 0.2, h * 0.55, { sx: 15, sy: 15, sz: 1.2, c: 0xf4f0e8 }));       // el marco
      boxes.push(at(T, s + u, fr - sgn * 0.6, h * 0.55, { sx: 11, sy: 11, sz: 1.2, c: vidrio }));
      if (!seco && rnd() < 0.5) for (const q of [-1, 1]) boxes.push(at(T, s + u + q * 11, fr - sgn * 0.4, h * 0.55, { sx: 6, sy: 15, sz: 1.2, c: 0x3a6a4a }));
    }
    for (const q of [-1, 1]) {
      // una ventana en cada costado
      const ls = lat + (rnd() - 0.5) * dep * 0.3;
      boxes.push(at(T, s + q * (A / 2 + 0.8), ls, h * 0.55, { sx: 1.2, sy: 13, sz: 13, c: 0xf4f0e8 }));
      boxes.push(at(T, s + q * (A / 2 + 1.2), ls, h * 0.55, { sx: 1.2, sy: 9, sz: 9, c: vidrio }));
    }
    // la chimenea (en los techos a dos aguas)
    if (!seco && rnd() < 0.6) boxes.push(at(T, s + (rnd() - 0.5) * A * 0.5, lat + sgn * dep * 0.15, h + 22, { sx: 9, sy: 22, sz: 9, c: 0x8a5a44 }));
}
// El pueblo, más allá de las casas que dan a la calle principal: manzanas con
// casas de techo a dos aguas, calles que salen para los costados, jardines y
// árboles, y la iglesia con su campanario frente a la plaza. (Se arma con
// alturas relativas y después se apoya en el terreno.)
function buildPueblo(T, f, rnd) {
  const g = new THREE.Group(), TR = Tracks;
  const boxes = [], prisms = [], decor = [], bolsa = new Map();
  // en el desierto, el pueblo es de adobe: techos planos con pretil, tanques de
  // agua arriba y cactus en los patios
  const seco = TR.biomeAt(T, f.s0 + f.len / 2) === 'duna';
  const techos = [0x9a4a32, 0x7a3a2a, 0x6a6a72, 0x8a6a4a, 0x4a5a6a];
  const paredes = seco ? [0xd8a878, 0xc89060, 0xe0b890, 0xb87850, 0xe8c8a0, 0xc8a080] : [0xf2e6d0, 0xe8d8b8, 0xd8c8a8, 0xf4efe6, 0xcfd8dc, 0xe6c8a0, 0xb8d0c0];
  const rios = (T.mundo || []).filter((m) => m.t === 'canon');
  const mojado = (x, z) => rios.some((m) => TR.distPoliZ(m.pts, x, z).d < m.w * 0.45);
  const casa = (s, lat, A, dep, h) => {
    const p = pointAt(T, s), x = p.x + p.nx * lat, z = p.y + p.ny * lat;
    if (!libre(T, x, z, s, WALL + 60 + dep / 2) || mojado(x, z)) return false;
    const c = paredes[Math.floor(rnd() * paredes.length)];
    boxes.push(at(T, s, lat, h / 2, { sx: A, sy: h, sz: dep, c }));
    detallesCasa(T, boxes, rnd, s, lat, A, dep, h, c, seco);
    if (seco) {
      boxes.push(at(T, s, lat, h + 3, { sx: A + 4, sy: 6, sz: dep + 4, c: new THREE.Color(c).multiplyScalar(0.85).getHex() }));
      if (rnd() < 0.4) boxes.push(at(T, s + (rnd() - 0.5) * A * 0.5, lat, h + 14, { sx: 18, sy: 18, sz: 18, c: 0x8a8e94 }));
    } else prisms.push(at(T, s, lat, h + 11, { sx: (dep + 8) / 1.732, sy: A + 6, sz: 22, rz: Math.PI / 2, rx: -Math.PI / 2, c: techos[Math.floor(rnd() * techos.length)] }));
    return true;
  };
  for (const sg of [-1, 1]) {
    // las calles que salen para el costado, cada tres o cuatro casas
    const calles = (f._calles && f._calles[sg]) || [];
    for (const c of calles) {
      const w = zoneWall(f, c, sg), lo = sg > 0 ? [w - 4, 980] : [-980, -(w - 4)];
      parcela(T, f.s0 + c - 34, f.s0 + c + 34, lo[0], lo[1], 0.8, '#5c5a58', bolsa);
    }
    // las manzanas, de a filas hacia afuera
    for (let fila = 0; fila < 4; fila++) {
      const l = WALL + 130 + fila * 175;
      let d2 = 30 + rnd() * 40;
      while (d2 < f.len - 40) {
        const A = 90 + rnd() * 50;
        const cerca = calles.some((c) => Math.abs(d2 + A / 2 - c) < 34 + A / 2 + 6);
        if (!cerca && zoneK(f, d2) > 0.3 && rnd() < 0.86 - fila * 0.1) {
          const dep = 80 + rnd() * 30, h = 38 + rnd() * 24 - fila * 3;
          if (casa(f.s0 + d2 + A / 2, sg * (l + rnd() * 16), A, dep, h)) {
            // el jardín de atrás, con un árbol
            if (rnd() < 0.6) {
              const p = pointAt(T, f.s0 + d2 + A / 2), ll = sg * (l + dep / 2 + 30);
              decor.push({ x: p.x + p.nx * ll, y: p.y + p.ny * ll, type: seco ? (rnd() < 0.6 ? 'cactus' : 'rock') : rnd() < 0.7 ? 'tree' : 'bush', s: 0.6 + rnd() * 0.4, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
            }
          }
        }
        d2 += A + 10 + rnd() * 16;
      }
    }
  }
  // la iglesia frente a la plaza: la nave, el campanario y la aguja
  if (f.k === 'plaza') {
    const s = f.s0 + f.len / 2, sg = -1, l = sg * (zoneWall(f, f.len / 2, sg) + 120);
    const p = pointAt(T, s), x = p.x + p.nx * l, z = p.y + p.ny * l;
    if (libre(T, x, z, s, WALL + 160)) {
      boxes.push(at(T, s, l, 40, { sx: 120, sy: 80, sz: 190, c: 0xeee6d6 }));
      prisms.push(at(T, s, l, 80 + 20, { sx: 132 / 1.732, sy: 196, sz: 40, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0x6a2a22 }));
      boxes.push(at(T, s, l - sg * -70, 85, { sx: 50, sy: 170, sz: 50, c: 0xe2d8c4 }));
      boxes.push(at(T, s, l - sg * -70, 150, { sx: 52, sy: 14, sz: 52, c: 0x3a3a40 }));
      const cono = at(T, s, l - sg * -70, 205, { sx: 30, sy: 90, sz: 30, c: 0x4a4a52 });
      g.add(inst(['cone', 1, 1, 4], [cono]));
    }
  }
  vaciarBolsa(bolsa, g);
  g.add(inst(['box', 1, 1, 1], boxes));
  g.add(inst(['cyl', 1, 1, 1, 3], prisms));
  if (decor.length) buildDecor(decor, g);
  applyTerrain(g);
  return g;
}
export function buildMundo(T, root) {
  const TR = Tracks, M = T.mundo || [], vivos = [], rnd = rng(T.N * 7 + 3);
  // con relieve, los pueblos son pueblos: manzanas detrás de la calle principal
  if (T.relieve) for (const f of T.feats || []) if (f.t === 'zone' && (f.k === 'pueblo' || f.k === 'plaza')) root.add(buildPueblo(T, f, rnd));
  // los puentes y viaductos en el aire: pilares hasta el fondo, el canto del
  // tablero y, en los viaductos, el parapeto de hormigón
  if (T.relieve) {
    const piezas = [];
    const piedra = T.themeKey === 'duna' ? 0xa07850 : 0xa8a49a;
    // (los tramos que faltan —saltos— no tienen tablero ni baranda)
    const huecos = (T.feats || []).filter((w) => w.t === 'water');
    const enHueco = (s, m) => huecos.some((w) => spanAt(T, s, { s0: w.s0 - (m || 0), len: w.len + 2 * (m || 0) }) >= 0);
    for (const f of T.feats || []) {
      if (f.t !== 'bridge' && f.t !== 'viaducto') continue;
      // el tablero visto de costado: un cajón de hormigón debajo de la calle
      const ancho = f.t === 'viaducto' ? WALL - 4 : f.w;
      for (let d = 30; d < f.len - 29; d += 30) {
        const s = f.s0 + d, p = pointAt(T, s), top = hT(p.x, p.y);
        if (enHueco(s, 15)) continue;
        piezas.push(at(T, s, 0, top - 22, { sx: 32, sy: 26, sz: ancho * 2, c: 0x8e8a82 }));
      }
      // en la punta de cada tramo cortado, los hierros que quedaron al aire
      for (const w of huecos) {
        if (spanAt(T, w.s0, f) < 0) continue;
        for (const [s, dir] of [[w.s0, 1], [w.s0 + w.len, -1]]) {
          for (let lat = -ROAD; lat <= ROAD; lat += 28) {
            const p = pointAt(T, s), top = hT(p.x - p.ux * dir * 30, p.y - p.uy * dir * 30);
            piezas.push(at(T, s + dir * 12, lat, top - 10, { sx: 30, sy: 2.5, sz: 2.5, c: 0x7a4a2a }));
          }
        }
      }
      for (let d = 160; d < f.len - 100; d += 200) {
        const s = f.s0 + d, p = pointAt(T, s), top = hT(p.x, p.y);
        for (const lat of f.t === 'viaducto' ? [-(ROAD - 40), ROAD - 40] : [0]) {
          const x = p.x + p.nx * lat, z = p.y + p.ny * lat, base = hTerreno(x, z) - 20, alto = top - 18 - base;
          if (alto < 40) continue;
          piezas.push(at(T, s, lat, base + alto / 2, { sx: 46, sy: alto, sz: f.t === 'viaducto' ? 60 : 90, c: piedra }));
        }
      }
      if (f.t === 'viaducto') {
        const lista = [];
        for (const sg of [-1, 1]) rail(T, f.s0, f.s0 + f.len, () => sg * (WALL + 6), 22, 14, [0xc8c4bc, 0xb8b4ac], lista, 40);
        for (const b of lista) { if (enHueco(T.cum[lejosCalle(T, b.x, b.z).i], 20)) continue; b.y += hT(b.x, b.z); piezas.push(b); }
      }
    }
    // los techos: debajo del camino, una fila de edificios (cada uno con su
    // fachada, ventanas, tanques y antenas); entre uno y otro, el pasillo vacío
    for (const f of T.feats || []) {
      if (f.t !== 'zone' || f.k !== 'techos' || f._top == null) continue;
      const ep = T._enPuente, rnd2 = rng(Math.round(f.s0) + 5);
      const pal = [0xb8ae9c, 0xa89e8c, 0xc8b8a0, 0x9a8a7a, 0x8a96a0, 0xb0a090];
      const ventanas = [];
      let d = 0;
      while (d < f.len) {
        const s = f.s0 + d, i = pointAt(T, s).seg;
        if (ep[i] !== 3 || enHueco(s, 4)) { d += 10; continue; }
        // de acá hasta el próximo hueco (o el final de los techos), un edificio
        let e = d;
        while (e < f.len && ep[pointAt(T, f.s0 + e).seg] === 3 && !enHueco(f.s0 + e, 4)) e += 10;
        const largo = e - d, sm = f.s0 + (d + e) / 2, p = pointAt(T, sm), top = hT(p.x, p.y);
        const ancho = 2 * (WALL + 40), alto = 76;
        const c = pal[Math.floor(rnd2() * pal.length)];
        piezas.push(at(T, sm, 0, top - alto / 2 - 1, { sx: largo, sy: alto, sz: ancho, c }));
        // el borde del techo (pretil) y, al costado del paso, lo que hay en un techo
        for (const sg of [-1, 1]) piezas.push(at(T, sm, sg * (WALL + 34), top + 5, { sx: largo, sy: 10, sz: 8, c: 0x8a8680 }));
        for (let q = 30; q < largo - 30; q += 90) {
          const sq = f.s0 + d + q, sg = rnd2() < 0.5 ? -1 : 1, k = rnd2();
          if (k < 0.4) piezas.push(at(T, sq, sg * (WALL + 14), top + 18, { sx: 24, sy: 36, sz: 22, c: 0x6a6e76 }));           // tanque de agua
          else if (k < 0.75) piezas.push(at(T, sq, sg * (WALL + 12), top + 7, { sx: 30, sy: 14, sz: 20, c: 0xc8ccd2 }));      // equipo de aire
          else piezas.push(at(T, sq, sg * (WALL + 20), top + 30, { sx: 3, sy: 60, sz: 3, c: 0x2a2a30 }));                     // antena
        }
        // ventanas en las dos fachadas
        for (let q = 20; q < largo - 20; q += 26) for (let y = 16; y < alto - 10; y += 22) for (const sg of [-1, 1]) {
          ventanas.push(at(T, f.s0 + d + q, sg * (WALL + 40.5), top - alto + y, { sx: 14, sy: 12, sz: 1, c: rnd2() < 0.45 ? 0xffd88a : 0x2a3040 }));
        }
        d = e + 10;
      }
      if (ventanas.length) { const m = inst(['box', 1, 1, 1], ventanas, true); m.userData.fijo = true; root.add(m); }
    }
    if (piezas.length) { const m = inst(['box', 1, 1, 1], piezas); m.userData.fijo = true; root.add(m); }
  }
  const nivel = (h) => Y_GROUND - 3 + h;      // altura del dibujo para una altura del terreno
  const noche = T.themeKey === 'neon';
  // ---- el agua: lagos (helados en la nieve), el mar y el río del fondo del cañón
  for (const f of M) {
    if (f.t === 'presa') {
      // el paredón de hormigón del lado del valle, con sus contrafuertes, y el
      // agua que sale por el aliviadero
      const [ax, az] = f.a, [bx, bz] = f.b, L = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz * f.lado, nz = ux * f.lado;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, tope = hT(mx, mz) + 4, ry = -Math.atan2(uz, ux);
      const piezas = [{ x: mx + nx * 215, y: tope - 170, z: mz + nz * 215, ry, sx: L + 120, sy: 340, sz: 70, c: 0xb8b4aa }];
      for (let d = -L / 2; d <= L / 2; d += 190) {
        piezas.push({ x: mx + ux * d + nx * 265, y: tope - 200, z: mz + uz * d + nz * 265, ry, sx: 46, sy: 330, sz: 60, c: 0xa8a49a });
      }
      // el coronamiento: una vereda angosta del lado del valle
      piezas.push({ x: mx + nx * 178, y: tope - 2, z: mz + nz * 178, ry, sx: L + 120, sy: 10, sz: 16, c: 0xd0ccc2 });
      const m = inst(['box', 1, 1, 1], piezas); m.userData.fijo = true; root.add(m);
      const agua = new THREE.Mesh(new THREE.PlaneGeometry(90, 330), lam({ color: 0xdff0fa, transparent: true, opacity: 0.85 }));
      agua.position.set(mx + nx * 252, tope - 165, mz + nz * 252); agua.rotation.set(0, ry + Math.PI / 2, 0);
      agua.rotation.order = 'YXZ'; agua.rotation.x = -0.12;
      liquido(agua.material, 'agua'); agua.userData.fijo = true; root.add(agua);
    } else if (f.t === 'lago') {
      const hel = f.hielo;
      const m = new THREE.Mesh(new THREE.CircleGeometry(f.r * 1.05, 48), lam({ color: hel ? 0xcfe6f2 : 0x3a86c8 }));
      m.rotation.x = -Math.PI / 2; m.position.set(f.x, nivel((f.nivel || 0) - f.prof + 22), f.y);
      if (!hel) liquido(m.material, 'agua');
      root.add(m);
      if (hel) {
        // en el hielo, gente que patina y carpas de pesca
        const carpas = [];
        for (let k = 0; k < 7; k++) { const a = rnd() * TAU, r = rnd() * f.r * 0.7; carpas.push({ x: f.x + Math.cos(a) * r, y: nivel((f.nivel || 0) - f.prof + 22) + 9, z: f.y + Math.sin(a) * r, sx: 22, sy: 18, sz: 22, ry: rnd(), c: [0xd8333a, 0xf2c230, 0x3a7bd5][k % 3] }); }
        root.add(inst(['cone', 1, 1, 4], carpas));
        const pat = instVivo(['box', 1, 1, 1], 10, lam({ color: 0xffffff }));
        const cols = [0xd8333a, 0x3a7bd5, 0x2a2a30, 0xf2c230, 0x3f8f4a];
        for (let k = 0; k < 10; k++) pat.setColorAt(k, new THREE.Color(cols[k % 5]));
        const ps = Array.from({ length: 10 }, () => ({ r: f.r * (0.2 + rnd() * 0.55), v: (0.12 + rnd() * 0.15) * (rnd() < 0.5 ? -1 : 1), f: rnd() * TAU }));
        root.add(pat);
        vivos.push((t) => { ps.forEach((p, k) => { const a = p.f + t * p.v; ponerInst(pat, k, f.x + Math.cos(a) * p.r, nivel((f.nivel || 0) - f.prof + 22) + 7, f.y + Math.sin(a) * p.r, -a, 5, 14, 5); }); pat.instanceMatrix.needsUpdate = true; });
      }
    } else if (f.t === 'mar') {
      const B = TER, w = B.nx * B.cell, hgt = B.nz * B.cell;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.5, hgt * 1.5, 1, 1), lam({ color: 0x2a6fae }));
      m.rotation.x = -Math.PI / 2;
      // el plano entero, corrido hacia el lado del mar (lo de tierra lo tapa el terreno)
      m.position.set(B.x0 + w / 2 + f.nx * w * 0.5, nivel(-40), B.z0 + hgt / 2 + f.ny * hgt * 0.5);
      liquido(m.material, 'agua');
      root.add(m);
    } else if (f.t === 'canon') {
      // el río, sólo donde no lo tapa la calle
      const pos = [], idx = [];
      // (la normal de cada punto es el promedio de sus dos tramos: el agua dobla
      // en curva, sin cuñas ni huecos en los quiebres)
      const nrm = f.pts.map((p, k) => {
        const a = f.pts[Math.max(0, k - 1)], b = f.pts[Math.min(f.pts.length - 1, k + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        return [-dy / l, dx / l];
      });
      for (let k = 0; k < (f.seco ? 0 : f.pts.length - 1); k++) {
        const [ax, ay, az] = f.pts[k], [bx, by, bz] = f.pts[k + 1], L = Math.hypot(bx - ax, by - ay), n = Math.ceil(L / 60);
        const ar = f.rio || f.w * 0.17;      // (el ancho del agua: el cañón puede ser mucho más ancho que el río)
        // (el ancho respira un poco: un río no es una cinta pareja)
        const anchoEn = (u) => ar * (0.85 + 0.3 * vnoise((ax + (bx - ax) * u) / 700, (ay + (by - ay) * u) / 700, 5));
        const nAt = (u) => { const n0 = nrm[k], n1 = nrm[k + 1], x = n0[0] + (n1[0] - n0[0]) * u, y = n0[1] + (n1[1] - n0[1]) * u, l = Math.hypot(x, y) || 1, w = anchoEn(u); return [x / l * w, y / l * w]; };
        // (si el cauce baja de la montaña, el agua baja con él)
        const zAt = (u) => (az == null ? f.d : az + (bz - az) * u);
        for (let j = 0; j < n; j++) {
          const x0 = ax + (bx - ax) * (j / n), y0 = ay + (by - ay) * (j / n), x1 = ax + (bx - ax) * ((j + 1) / n), y1 = ay + (by - ay) * ((j + 1) / n);
          const z0 = zAt(j / n), z1 = zAt((j + 1) / n);
          // (sólo donde de verdad está cavado: cerca de la calle el fondo sube a su altura)
          // (al lado de la calle se dibuja igual: lo tapa el terraplén y pasa por debajo)
          const lc = lejosCalle(T, (x0 + x1) / 2, (y0 + y1) / 2).d;
          if (T.relieve ? hTerreno((x0 + x1) / 2, (y0 + y1) / 2) > (z0 + z1) / 2 + 50 && lc > 450 : lc < WALL + 120 || hT((x0 + x1) / 2, (y0 + y1) / 2) > (z0 + z1) / 2 + 50) continue;
          const h0 = nivel(z0 + 14), h1 = nivel(z1 + 14);
          // pegado a la calle, el agua sólo si la calle pasa bien por arriba (un
          // puente): si no, quedaba a la altura del asfalto y se metía en la calle
          // (se mide desde la punta más cercana del pedazo de agua, no desde su centro)
          if (T.relieve && lc - ar - 35 < WALL + 60) {
            const ic = lejosCalle(T, (x0 + x1) / 2, (y0 + y1) / 2).i;
            // (donde la carrera cruza el río a propósito —arriba del puente o en el
            // salto mismo— el agua sigue; en las cabeceras, donde la calle ya está al
            // nivel del suelo, no)
            const cruce = (T.feats || []).some((g) => (g.t === 'bridge' || g.t === 'water' || g.t === 'viaducto' || g.t === 'levadizo') && spanAt(T, T.cum[ic], { s0: g.s0 - 20, len: g.len + 40 }) >= 0);
            if (!cruce && hT(T.xs[ic], T.ys[ic]) < Math.max(h0, h1) + 30) continue;
          }
          const [ax0, ay0] = nAt(j / n), [ax1, ay1] = nAt((j + 1) / n);
          pushQuad(pos, idx, 0, [x0 - ax0, y0 - ay0, h0], [x0 + ax0, y0 + ay0, h0], [x1 + ax1, y1 + ay1, h1], [x1 - ax1, y1 - ay1, h1]);
        }
      }
      // (un río de lava brilla solo: sin luz, con sus vetas que laten)
      if (pos.length) { const m = new THREE.Mesh(flatGeometry(pos, idx), f.lava ? bas({ color: 0xff6a1a }) : lam({ color: 0x3a86c8 })); m.userData.fijo = true; liquido(m.material, f.lava ? 'lava' : 'agua'); root.add(m); }
      // donde el río pasa por debajo de la calle (y no es un cruce de la carrera),
      // un puente de piedra: los parapetos a los costados
      if (T.relieve) {
        const cruces = (T.feats || []).filter((g) => g.band);
        const lista = [];
        let run = null;
        const cerrar = () => {
          if (!run) return;
          const sA = T.cum[run[0]] - 90, sB = T.cum[run[1]] + 90;
          for (const sg of [-1, 1]) rail(T, sA, sB, () => sg * (ROAD + 18), 26, 14, [0xa09684, 0x8e8472], lista, 24);
          run = null;
        };
        for (let i = 0; i < T.N; i++) {
          const P = TR.distPoliZ(f.pts, T.xs[i], T.ys[i]);
          const sobre = P.d < f.w * 0.3 && !cruces.some((g) => Math.hypot(g.band.x - T.xs[i], g.band.y - T.ys[i]) < 900);
          if (sobre) { if (run) run[1] = i; else run = [i, i]; } else cerrar();
        }
        cerrar();
        if (lista.length) {
          for (const b of lista) b.y += hT(b.x, b.z);
          const m = inst(['box', 1, 1, 1], lista); m.userData.fijo = true; root.add(m);
        }
      }
    }
  }
  // ---- la ciudad: cuadras con edificios, más altos hacia el centro, y autos
  const ciudad = M.find((f) => f.t === 'ciudad');
  if (ciudad) {
    const P = ciudad.paso || 460, cuadra = P - 120;
    const hitos = (trackRefs.hitos || []).map((h) => ({ x: h.g.position.x, z: h.g.position.z, r: h.r }));
    // el centro: donde la calle pasa por la ciudad, promediado
    let cx = 0, cz = 0, n = 0;
    for (let i = 0; i < T.N; i += 5) if (!T.biome || T.biomeKeys[T.biome[i]] === 'neon') { cx += T.xs[i]; cz += T.ys[i]; n++; }
    cx /= n || 1; cz /= n || 1;
    const B = TER, i0 = Math.ceil(B.x0 / P), i1 = Math.floor((B.x0 + B.nx * B.cell) / P), j0 = Math.ceil(B.z0 / P), j1 = Math.floor((B.z0 + B.nz * B.cell) / P);
    const hay = new Set(), cuerpos = [], losas = [], techos = [], tanques = [], galpones = [], luces = [];
    const FACH = [0x1d1a30, 0x24203a, 0x2b2738, 0x302b45, 0x1f2533], FACH_IND = [0x6a6e76, 0x7a6a5a, 0x5a6066, 0x8a8478];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const x = i * P, z = j * P;
      const L = lejosCalle(T, x, z);
      if (L.d < WALL + 520 || (L.key !== 'neon' && L.key !== 'hardcore')) continue;
      if (TR.sceneryAt(T, x, z, 260) || hT(x, z) < -15) continue;
      if (hitos.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < (h.r + 300) ** 2)) continue;
      // (cuanto más lejos del todo, más ralo: la ciudad se termina en las afueras)
      const borde = Math.min(x - B.x0, B.x0 + B.nx * B.cell - x, z - B.z0, B.z0 + B.nz * B.cell - z);
      if (borde < 600 || rnd() < 0.08) continue;
      hay.add(i + ',' + j);
      const y0 = hT(x, z);
      losas.push({ x, y: y0 + 2, z, sx: cuadra + 30, sy: 5, sz: cuadra + 30, c: 0x4a4658 });
      if (L.key === 'hardcore') {
        // la zona de fábricas: galpones largos con techo de chapa y algún tanque
        const ancho = cuadra * (0.6 + rnd() * 0.3), hh = 50 + rnd() * 40, rot = rnd() < 0.5 ? 0 : Math.PI / 2;
        galpones.push({ x, y: y0 + hh / 2, z, sx: ancho, sy: hh, sz: cuadra * 0.55, ry: rot, c: FACH_IND[Math.floor(rnd() * 4)] });
        techos.push({ x, y: y0 + hh + 3, z, sx: ancho + 6, sy: 6, sz: cuadra * 0.55 + 6, ry: rot, c: [0x8a3a2a, 0x5a6a7a, 0x9a9a92][Math.floor(rnd() * 3)] });
        if (rnd() < 0.5) tanques.push({ x: x + cuadra * 0.32, y: y0 + 35, z: z + cuadra * 0.3, sx: 34, sy: 70, sz: 34, c: 0xb8bcc4 });
        continue;
      }
      const dc = Math.hypot(x - cx, z - cz), hmax = 80 + 600 * Math.exp(-((dc / 3600) ** 2));
      const lotes = rnd() < 0.35 ? [[0, 0, 1]] : [[-1, -1, 0.5], [1, -1, 0.5], [-1, 1, 0.5], [1, 1, 0.5]];
      for (const [ox, oz, fr] of lotes) {
        if (fr < 1 && rnd() < 0.15) continue;
        const lado = cuadra * fr * (0.72 + rnd() * 0.18), hh = Math.max(36, hmax * (0.35 + rnd() * 0.65) * (fr < 1 ? 0.7 : 1));
        const bx = x + ox * cuadra / 4, bz = z + oz * cuadra / 4;
        cuerpos.push({ x: bx, y: y0 + hh / 2, z: bz, sx: lado, sy: hh, sz: lado * (0.8 + rnd() * 0.2), c: FACH[Math.floor(rnd() * FACH.length)] });
        techos.push({ x: bx, y: y0 + hh + 2, z: bz, sx: lado * 0.5, sy: 6, sz: lado * 0.4, c: 0x3a3650 });
        // los altos: el borde del techo con neón y la luz roja de la antena
        if (hh > 260) {
          const nc = NEON[Math.floor(rnd() * 3)];
          for (const [dx, dz, sx, sz] of [[0, lado / 2, lado, 2], [0, -lado / 2, lado, 2], [lado / 2, 0, 2, lado * 0.9], [-lado / 2, 0, 2, lado * 0.9]]) luces.push({ x: bx + dx, y: y0 + hh - 3, z: bz + dz * 0.9, sx, sy: 3, sz, c: nc });
          luces.push({ x: bx, y: y0 + hh + 40, z: bz, sx: 5, sy: 5, sz: 5, c: 0xff2a2a });
          tanques.push({ x: bx, y: y0 + hh + 20, z: bz, sx: 2, sy: 40, sz: 2, c: 0x5a5a62 });
        }
      }
    }
    const matEdif = lam({ color: 0xffffff }); ventanas(matEdif, noche);
    const ed = inst(['box', 1, 1, 1], cuerpos, false); if (ed.material) { ed.material.dispose(); ed.material = matEdif; }
    root.add(ed, inst(['box', 1, 1, 1], losas), inst(['box', 1, 1, 1], techos), inst(['cyl', 1, 1, 1, 10], tanques), inst(['box', 1, 1, 1], galpones), inst(['box', 1, 1, 1], luces, true));
    // las calles entre cuadras, en tramos seguidos, y los autos que andan por ellas
    const tramos = [];
    for (const eje of [0, 1]) {
      for (let a = (eje ? j0 : i0) - 1; a <= (eje ? j1 : i1); a++) {
        let ini = null;
        for (let b = (eje ? i0 : j0) - 1; b <= (eje ? i1 : j1) + 1; b++) {
          // la calle entre la fila a y la a+1 tiene cuadra de algún lado
          const k1 = eje ? b + ',' + a : a + ',' + b, k2 = eje ? b + ',' + (a + 1) : (a + 1) + ',' + b;
          const sigue = hay.has(k1) || hay.has(k2);
          if (sigue && ini == null) ini = b;
          if ((!sigue || b === (eje ? i1 : j1) + 1) && ini != null) {
            if (b - ini >= 3) tramos.push({ eje, c: (a + 0.5) * P, d0: (ini - 0.5) * P, d1: (b - 0.5) * P });
            ini = null;
          }
        }
      }
    }
    const autos = [];
    for (const tr of tramos) {
      const n = Math.floor((tr.d1 - tr.d0) / 700) + 1;
      for (let k = 0; k < n; k++) autos.push({ tr, u: rnd(), v: 110 + rnd() * 90, dir: rnd() < 0.5 ? -1 : 1, c: [0xd8333a, 0xf2f2f2, 0x2a2a30, 0x3a7bd5, 0xf2c230, 0x7a8290][Math.floor(rnd() * 6)] });
    }
    if (autos.length) {
      const NA = autos.length;
      const cuerpo = instVivo(['box', 1, 1, 1], NA, lam({ color: 0xffffff }));
      const faros = instVivo(['box', 1, 1, 1], NA, bas({ color: 0xfff2c0 }));
      const cola = instVivo(['box', 1, 1, 1], NA, bas({ color: 0xff2a1a }));
      // (con cabina de vidrio, techo del color del auto y cuatro ruedas)
      const cabina = instVivo(['box', 1, 1, 1], NA, lam({ color: 0x2a3440 }));
      const techo = instVivo(['box', 1, 1, 1], NA, lam({ color: 0xffffff }));
      const ruedas = instVivo(['box', 1, 1, 1], NA * 4, lam({ color: 0x18181a }));
      autos.forEach((a, k) => { cuerpo.setColorAt(k, new THREE.Color(a.c)); techo.setColorAt(k, new THREE.Color(a.c)); });
      root.add(cuerpo, faros, cola, cabina, techo, ruedas);
      vivos.push((t) => {
        autos.forEach((a, k) => {
          const L = a.tr.d1 - a.tr.d0, d = a.tr.d0 + ((((a.u * L + t * a.v * a.dir) % L) + L) % L);
          const off = a.dir * 22;
          const x = a.tr.eje ? d : a.tr.c + off, z = a.tr.eje ? a.tr.c + off : d;
          const ry = a.tr.eje ? (a.dir > 0 ? 0 : Math.PI) : (a.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
          const fx = Math.cos(ry), fz = -Math.sin(ry), y = hT(x, z);
          ponerInst(cuerpo, k, x, y + 7, z, ry, 34, 9, 17);
          ponerInst(cabina, k, x - fx * 2, y + 14.5, z - fz * 2, ry, 18, 7, 15);
          ponerInst(techo, k, x - fx * 2, y + 18.5, z - fz * 2, ry, 15, 1.5, 14);
          for (let r = 0; r < 4; r++) {
            const lo = r < 2 ? 11 : -11, la = r % 2 ? 8.6 : -8.6;
            ponerInst(ruedas, k * 4 + r, x + fx * lo - fz * la, y + 4, z + fz * lo + fx * la, ry, 9, 8, 3);
          }
          ponerInst(faros, k, x + fx * 17.5, Math.max(y, hT(x + fx * 17.5, z + fz * 17.5)) + 9, z + fz * 17.5, ry, 1.5, 4, 14);
          ponerInst(cola, k, x - fx * 17.5, Math.max(y, hT(x - fx * 17.5, z - fz * 17.5)) + 9, z - fz * 17.5, ry, 1.5, 4, 14);
        });
        cuerpo.instanceMatrix.needsUpdate = faros.instanceMatrix.needsUpdate = cola.instanceMatrix.needsUpdate = true;
        cabina.instanceMatrix.needsUpdate = techo.instanceMatrix.needsUpdate = ruedas.instanceMatrix.needsUpdate = true;
      });
    }
  }
  // ---- el telesilla: torres por la ladera, el cable y las sillas que suben y bajan
  for (const f of M) {
    if (f.t !== 'telesilla') continue;
    const [ax, az] = f.a, [bx, bz] = f.b, L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(L / 340));
    const ux = (bx - ax) / L, uz = (bz - az) / L, px = -uz, pz = ux, ALTO = 70;
    const tops = [], torres = [];
    for (let k = 0; k <= n; k++) {
      const x = ax + (bx - ax) * (k / n), z = az + (bz - az) * (k / n), y = hT(x, z);
      tops.push([x, y + ALTO, z]);
      torres.push({ x, y: y + ALTO / 2, z, sx: 7, sy: ALTO, sz: 7, c: 0x5a5a62 });
      torres.push({ x, y: y + ALTO, z, sx: 6, sy: 6, sz: 52, ry: Math.atan2(ux, uz) + Math.PI / 2, c: 0x3a3a42 });
    }
    // las estaciones de abajo y de arriba
    for (const [x, z] of [f.a, f.b]) torres.push({ x, y: hT(x, z) + 22, z, sx: 90, sy: 44, sz: 70, ry: -Math.atan2(uz, ux), c: 0x8a3a2a });
    root.add(inst(['box', 1, 1, 1], torres));
    // el cable: tramos rectos entre torre y torre, a cada lado
    const cables = [];
    for (const sg of [-1, 1]) for (let k = 0; k < n; k++) {
      const [x0, y0, z0] = tops[k], [x1, y1, z1] = tops[k + 1], len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      cables.push({ x: (x0 + x1) / 2 + px * sg * 22, y: (y0 + y1) / 2, z: (z0 + z1) / 2 + pz * sg * 22, sx: 1.2, sy: 1.2, sz: len, ry: Math.atan2(ux, uz), rx: -Math.atan2(y1 - y0, Math.hypot(x1 - x0, z1 - z0)), c: 0x202024 });
    }
    root.add(inst(['box', 1, 1, 1], cables));
    const enCable = (u) => {        // u en [0, n): punto del cable
      const k = Math.min(n - 1, Math.floor(u)), t = u - k, [x0, y0, z0] = tops[k], [x1, y1, z1] = tops[k + 1];
      return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - 4 * Math.sin(t * Math.PI) - 12, z0 + (z1 - z0) * t];
    };
    const NS = Math.round(L / 110);
    const sillas = instVivo(['box', 1, 1, 1], NS, lam({ color: 0xffffff }));
    for (let k = 0; k < NS; k++) sillas.setColorAt(k, new THREE.Color(k % 2 ? 0x3a7bd5 : 0xd8333a));
    root.add(sillas);
    // esquiadores que bajan haciendo eses al costado del telesilla
    // (en la ciudad es un teleférico: no hay nieve ni esquiadores)
    const NE = f.esqui === false ? 0 : 9, esq = instVivo(['box', 1, 1, 1], NE, lam({ color: 0xffffff }));
    for (let k = 0; k < NE; k++) esq.setColorAt(k, new THREE.Color([0xd8333a, 0xf2c230, 0x3a7bd5, 0x2a2a30, 0x3f8f4a][k % 5]));
    root.add(esq);
    vivos.push((t) => {
      for (let k = 0; k < NS; k++) {
        const u = ((k / NS) * 2 * n + t * 0.05) % (2 * n), sube = u < n, [x, y, z] = enCable(sube ? u : 2 * n - u), sg = sube ? 1 : -1;
        ponerInst(sillas, k, x + px * sg * 22, y, z + pz * sg * 22, Math.atan2(ux, uz), 16, 9, 12);
      }
      for (let k = 0; k < NE; k++) {
        const u = ((k / NE) + t * 0.018) % 1, d = L * (1 - u);
        const lat = 160 + Math.sin(u * 40 + k) * 90 + k * 14;
        const x = ax + ux * d + px * lat, z = az + uz * d + pz * lat;
        ponerInst(esq, k, x, hT(x, z) + 7, z, Math.atan2(ux, uz) + Math.cos(u * 40 + k) * 0.6, 5, 13, 5);
      }
      sillas.instanceMatrix.needsUpdate = esq.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- la mina: camiones amarillos que suben y bajan por los bancos del tajo
  for (const f of M) {
    if (f.t !== 'mina') continue;
    const n = f.esc || 6, NC = 7, cam = instVivo(['box', 1, 1, 1], NC * 2, lam({ color: 0xffffff }));
    for (let k = 0; k < NC; k++) { cam.setColorAt(k * 2, new THREE.Color(0xf2b230)); cam.setColorAt(k * 2 + 1, new THREE.Color(0x8a6a4a)); }
    root.add(cam);
    const cs = Array.from({ length: NC }, (_, k) => ({ banco: 1 + (k % (n - 1)), f: rnd() * TAU, v: (0.05 + rnd() * 0.04) * (k % 2 ? 1 : -1) }));
    vivos.push((t) => {
      cs.forEach((c, k) => {
        // en el medio de cada banco (los bancos van de afuera hacia adentro)
        const r = f.r * (1 - (c.banco + 0.67) / n), a = c.f + t * c.v;
        const x = f.x + Math.cos(a) * r, z = f.y + Math.sin(a) * r, ry = -a + (c.v > 0 ? 0 : Math.PI), y = hT(x, z);
        ponerInst(cam, k * 2, x, y + 20, z, ry, 44, 32, 80);
        ponerInst(cam, k * 2 + 1, x, y + 42, z, ry, 46, 14, 54);
      });
      cam.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- hitos puestos a mano (el faro de la punta)
  for (const f of M) {
    if (f.t !== 'hito' || !HITOS[f.k]) continue;
    const h = HITOS[f.k](rnd);
    h.g.position.set(f.x, hT(f.x, f.y), f.y);
    h.g.scale.setScalar(f.s || 1);
    root.add(h.g);
    if (h.anim) vivos.push(h.anim);
  }
  // ---- el tren de carga que cruza el mapa de punta a punta
  for (const f of M) {
    if (f.t !== 'via') continue;
    const [ax, az] = f.a, [bx, bz] = f.b, L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
    const ry = Math.atan2(ux, uz);
    const dur = [], rieles = [];
    for (let d = 0; d < L; d += 40) {
      const x = ax + ux * d, z = az + uz * d, y = hT(x, z);
      dur.push({ x, y: y + 3, z, sx: 34, sy: 3, sz: 9, ry: ry + Math.PI / 2, c: 0x5a4030 });
      for (const sg of [-1, 1]) rieles.push({ x: x - uz * sg * 9, y: y + 6, z: z + ux * sg * 9, sx: 1.6, sy: 2, sz: 41, ry, c: 0x3a3a40 });
    }
    root.add(inst(['box', 1, 1, 1], dur), inst(['box', 1, 1, 1], rieles));
    const NV = 16, LV = 70;
    const vag = instVivo(['box', 1, 1, 1], NV, lam({ color: 0xffffff }));
    for (let k = 0; k < NV; k++) vag.setColorAt(k, new THREE.Color(k === 0 ? 0xd8b030 : [0x8a3a2a, 0x5a6a7a, 0x3f6f4a, 0x9a7a4a][k % 4]));
    root.add(vag);
    const total = L + NV * LV, v = f.v || 260;
    vivos.push((t) => {
      const cab = ((t * v) % total) - NV * LV * 0.1;
      for (let k = 0; k < NV; k++) {
        const d = Math.max(-500, Math.min(L + 500, cab - k * LV)), x = ax + ux * d, z = az + uz * d;
        ponerInst(vag, k, x, hT(x, z) + 24, z, ry, 26, k === 0 ? 34 : 28, LV - 8);
      }
      vag.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- barcos en el mar, que van despacio a lo largo de la costa
  const mar = M.find((f) => f.t === 'mar');
  if (mar) {
    const NB = 4, bar = instVivo(['box', 1, 1, 1], NB * 2, lam({ color: 0xffffff }));
    for (let k = 0; k < NB; k++) { bar.setColorAt(k * 2, new THREE.Color([0x2a4a6a, 0x8a3a2a, 0x3a3a42, 0x2f6db5][k])); bar.setColorAt(k * 2 + 1, new THREE.Color(0xf2f2f0)); }
    root.add(bar);
    const tx = -mar.ny, tz = mar.nx;          // a lo largo de la costa
    const bs = Array.from({ length: NB }, (_, k) => ({ off: mar.c + 700 + k * 450, f: rnd() * 20000, v: (60 + rnd() * 50) * (k % 2 ? 1 : -1) }));
    vivos.push((t) => {
      bs.forEach((b, k) => {
        const along = ((b.f + t * b.v) % 24000 + 24000) % 24000 - 12000;
        const x = mar.nx * b.off + tx * along, z = mar.ny * b.off + tz * along, ry = Math.atan2(tx, tz) + (b.v < 0 ? Math.PI : 0);
        ponerInst(bar, k * 2, x, nivel(-40) + 10, z, ry, 70, 22, 260);
        ponerInst(bar, k * 2 + 1, x - tx * 60 * Math.sign(b.v), nivel(-40) + 32, z - tz * 60 * Math.sign(b.v), ry, 50, 26, 60);
      });
      bar.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- bandadas de pájaros que dan vueltas (y en el cañón, águilas)
  {
    const NF = 5, PB = 7, alas = instVivo(['box', 1, 1, 1], NF * PB * 2, lam({ color: 0x2a2a30 }));
    root.add(alas);
    const fl = Array.from({ length: NF }, () => { const i = Math.floor(rnd() * T.N); return { x: T.xs[i] + (rnd() - 0.5) * 2400, z: T.ys[i] + (rnd() - 0.5) * 2400, r: 300 + rnd() * 500, v: (0.08 + rnd() * 0.08) * (rnd() < 0.5 ? -1 : 1), f: rnd() * TAU, h: 260 + rnd() * 200 }; });
    vivos.push((t) => {
      fl.forEach((b, i) => {
        const a = b.f + t * b.v, cx = b.x + Math.cos(a) * b.r, cz = b.z + Math.sin(a) * b.r, ry = -a + (b.v > 0 ? 0 : Math.PI);
        const base = hT(cx, cz) + b.h;
        for (let k = 0; k < PB; k++) {
          // en V: cada uno un poco atrás y al costado
          const fila = Math.ceil(k / 2), sg = k % 2 ? 1 : -1, bx = cx - Math.cos(-ry) * 0 + (Math.sin(a) * fila * 26) * (b.v > 0 ? 1 : -1) + Math.cos(a) * fila * 18 * sg, bz = cz - (Math.cos(a) * fila * 26) * (b.v > 0 ? 1 : -1) + Math.sin(a) * fila * 18 * sg;
          const aleteo = Math.sin(t * 9 + k * 1.3 + i) * 0.6;
          for (const w of [-1, 1]) ponerInst(alas, (i * PB + k) * 2 + (w > 0 ? 1 : 0), bx + Math.cos(-ry + Math.PI / 2) * w * 6, base + Math.sin(fila) * 6, bz + Math.sin(-ry + Math.PI / 2) * w * 6, ry, 12, 1, 4, 0, w * aleteo);
        }
      });
      alas.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- vacas pastando en el campo (se mueven muy despacio)
  {
    const vacas = [];
    for (let k = 0; k < 200 && vacas.length < 36; k++) {
      const i = Math.floor(rnd() * T.N), sg = rnd() < 0.5 ? -1 : 1, lat = WALL + 380 + rnd() * 600;
      const x = T.xs[i] - T.ty[i] * lat * sg, z = T.ys[i] + T.tx[i] * lat * sg;
      const L = lejosCalle(T, x, z);
      if (L.key !== 'valle' || L.d < WALL + 330 || TR.sceneryAt(T, x, z, 80) || hT(x, z) < -10) continue;
      for (let j = 0; j < 4 && vacas.length < 36; j++) vacas.push({ x: x + (rnd() - 0.5) * 160, z: z + (rnd() - 0.5) * 160, f: rnd() * TAU, ry: rnd() * TAU });
    }
    if (vacas.length) {
      const cu = instVivo(['box', 1, 1, 1], vacas.length * 2, lam({ color: 0xffffff }));
      vacas.forEach((v, k) => { const c = new THREE.Color(k % 3 ? 0xf2f0ea : 0x4a3428); cu.setColorAt(k * 2, c); cu.setColorAt(k * 2 + 1, c); });
      root.add(cu);
      vivos.push((t) => {
        vacas.forEach((v, k) => {
          const x = v.x + Math.sin(t * 0.03 + v.f) * 40, z = v.z + Math.cos(t * 0.025 + v.f) * 40, ry = v.ry + Math.sin(t * 0.05 + v.f) * 0.8, y = hT(x, z);
          const fx = Math.sin(ry), fz = Math.cos(ry), baja = Math.max(0, Math.sin(t * 0.4 + v.f)) * 5;
          ponerInst(cu, k * 2, x, y + 13, z, ry, 15, 14, 30);
          ponerInst(cu, k * 2 + 1, x + fx * 18, y + 15 - baja, z + fz * 18, ry, 10, 10, 12);
        });
        cu.instanceMatrix.needsUpdate = true;
      });
    }
  }
  return vivos;
}

// ---- Relleno de los alrededores
// Después de armar todo, se mira qué lugar quedó ocupado (cualquier cosa con
// volumen, el agua, los lugares) y lo que quedó libre alrededor de la pista
// (hasta MARGEN_DECOR) se llena según el bioma de la calle más cercana: bosques y
// caseríos en el campo, cactus y peñascos en el desierto, pinos y cabañas en la
// nieve, edificios en la ciudad, galpones en la zona de fábricas, agujas en el volcán.
function ocupacionDe(root) {
  const C = 40, x0 = TER.x0, z0 = TER.z0, nx = Math.ceil(((TER.nx - 1) * TER.cell) / C) + 1, nz = Math.ceil(((TER.nz - 1) * TER.cell) / C) + 1;
  const occ = new Uint8Array(nx * nz);
  const marca = (ax, az, bx, bz) => {
    const i0 = Math.max(0, Math.floor((ax - x0) / C)), i1 = Math.min(nx - 1, Math.floor((bx - x0) / C));
    const j0 = Math.max(0, Math.floor((az - z0) / C)), j1 = Math.min(nz - 1, Math.floor((bz - z0) / C));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) occ[j * nx + i] = 1;
  };
  const m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o === TER.mesh || !o.geometry) return;
    const g = o.geometry, m = o.material;
    if (m && m.transparent && !m.depthWrite) return;           // (charcos de luz, marcas)
    if (o.isInstancedMesh) {
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4);
        const e = w.elements;
        const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
        if ((bb.max.y - bb.min.y) * sy < 3) continue;                // (chato: no ocupa)
        const r = Math.max(Math.abs(bb.max.x), Math.abs(bb.min.x)) * sx, rz = Math.max(Math.abs(bb.max.z), Math.abs(bb.min.z)) * sz, R = Math.max(r, rz);
        marca(e[12] - R, e[14] - R, e[12] + R, e[14] + R);
      }
      return;
    }
    const p = g.attributes.position, idx = g.index;
    if (!p) return;
    const n = idx ? idx.count : p.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
      va.fromBufferAttribute(p, a).applyMatrix4(o.matrixWorld); vb.fromBufferAttribute(p, b).applyMatrix4(o.matrixWorld); vc.fromBufferAttribute(p, c).applyMatrix4(o.matrixWorld);
      const ax = Math.min(va.x, vb.x, vc.x), bx = Math.max(va.x, vb.x, vc.x), az = Math.min(va.z, vb.z, vc.z), bz = Math.max(va.z, vb.z, vc.z);
      if ((bx - ax) * (bz - az) > 4e6) continue;                   // (fondos enormes)
      marca(ax, az, bx, bz);
    }
  });
  return { C, x0, z0, nx, nz, occ,
    libre(x, z, r) {
      const i0 = Math.floor((x - r - x0) / C), i1 = Math.floor((x + r - x0) / C), j0 = Math.floor((z - r - z0) / C), j1 = Math.floor((z + r - z0) / C);
      if (i0 < 0 || j0 < 0 || i1 >= nx || j1 >= nz) return false;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (occ[j * nx + i]) return false;
      return true;
    },
    ocupar(x, z, r) { marca(x - r, z - r, x + r, z + r); },
  };
}
export function buildRelleno(T, root) {
  if (!TER) return;
  const TR = Tracks, O = ocupacionDe(root), rnd = rng(T.N * 13 + 7), list = [];
  const esCiudad = (T.mundo || []).some((f) => f.t === 'ciudad');
  const keyOf = (i) => (T.biomeKeys ? T.biomeKeys[T.biome[i]] : T.themeKey);
  const ruido = (x, z, k) => TR.vn(x / k + 31.7, z / k - 12.3);
  let calleAng = 0;   // (las construcciones, derechas respecto de la calle más cercana)
  const CONSTR = { building: 1, galpon: 1, house: 1, cabin: 1 };
  const poner = (x, z, type, sc, r) => {
    if (!O.libre(x, z, r + 6)) return false;
    list.push({ x, y: z, type, s: sc, r: CONSTR[type] ? calleAng + Math.floor(rnd() * 4) * Math.PI / 2 : rnd() * TAU, c: Math.floor(rnd() * 3) });
    O.ocupar(x, z, r);
    return true;
  };
  const PASO = 92, x1 = TER.x0 + (TER.nx - 1) * TER.cell, z1 = TER.z0 + (TER.nz - 1) * TER.cell;
  for (let z = TER.z0 + 250; z < z1 - 250; z += PASO) {
    for (let x = TER.x0 + 250; x < x1 - 250; x += PASO) {
      const px = x + (rnd() - 0.5) * PASO * 0.9, pz = z + (rnd() - 0.5) * PASO * 0.9;
      const i = nearT(px, pz);
      if (i < 0) continue;
      const dm = Math.hypot(px - T.xs[i], pz - T.ys[i]);
      const borde = (T.wmax ? T.wmax[i] : WALL) + 80;
      if (dm < borde || dm > MARGEN_DECOR) continue;
      if (TR.sceneryAt(T, px, pz, 40)) continue;
      const h = hT(px, pz);
      if (h < -12) continue;                                            // (cauces y orillas)
      const pend = Math.abs(hT(px + 30, pz) - hT(px - 30, pz)) + Math.abs(hT(px, pz + 30) - hT(px, pz - 30));
      calleAng = -Math.atan2(T.ty[i], T.tx[i]);
      const key = keyOf(i), bosque = ruido(px, pz, 700), pueblo = ruido(px, pz, 2300), u = rnd();
      if (pend > 70) {                                                    // (barranco: sólo piedras)
        if (u < 0.12) poner(px, pz, key === 'hardcore' ? 'spire' : 'rock', 0.8 + rnd() * 1.4, 30);
        continue;
      }
      if (key === 'neon' || (key === 'hardcore' && esCiudad) || key === 'fabrica') {
        // ciudad: manzanas de edificios (y galpones en la zona de fábricas), algún parque
        if (key === 'neon' && bosque > 0.68) { if (u < 0.6) poner(px, pz, rnd() < 0.8 ? 'tree' : 'bush', 0.7 + rnd() * 0.5, 30); continue; }
        if (key === 'neon') { const sc = 0.4 + rnd() * 1.0; if (u < 0.5) poner(px, pz, 'building', sc, (90 * sc + 44) * 0.75); }
        else if (u < 0.35) poner(px, pz, 'galpon', 0.8 + rnd() * 0.5, 75);
        else if (u < 0.42) poner(px, pz, 'rock', 0.6 + rnd() * 0.5, 20);
        continue;
      }
      if (key === 'duna') {
        if (bosque > 0.66) { if (u < 0.45) poner(px, pz, 'rock', 1.2 + rnd() * 2.2, 55); }     // peñascos
        else if (u < 0.09) poner(px, pz, 'cactus', 0.7 + rnd() * 0.8, 18);
        else if (u < 0.15) poner(px, pz, 'rock', 0.5 + rnd() * 0.9, 25);
        else if (u < 0.155) poner(px, pz, 'skull', 0.8 + rnd() * 0.5, 14);
        continue;
      }
      if (key === 'hielo') {
        if (pueblo > 0.74 && u < 0.3) { poner(px, pz, 'cabin', 0.9 + rnd() * 0.4, 36); continue; }
        if (bosque > 0.5) { if (u < 0.75) poner(px, pz, 'pine', 0.7 + rnd() * 0.7, 26); }
        else if (u < 0.08) poner(px, pz, 'pine', 0.6 + rnd() * 0.6, 26);
        else if (u < 0.12) poner(px, pz, 'ice', 0.5 + rnd() * 0.5, 28);
        else if (u < 0.124) poner(px, pz, 'snowman', 0.8, 20);
        continue;
      }
      if (key === 'hardcore') {
        // volcán: agujas de roca y piedras oscuras
        if (bosque > 0.62) { if (u < 0.45) poner(px, pz, 'spire', 0.7 + rnd() * 1.1, 26); }
        else if (u < 0.12) poner(px, pz, 'rock', 0.6 + rnd() * 1.2, 30);
        else if (u < 0.17) poner(px, pz, 'spire', 0.5 + rnd() * 0.7, 22);
        continue;
      }
      // campo (valle, lago y lo demás): bosques, arboledas, caseríos y flores
      if (pueblo > 0.72 && u < 0.3) { poner(px, pz, 'house', 0.9 + rnd() * 0.5, 40); continue; }
      if (bosque > 0.5) { if (u < 0.85) poner(px, pz, rnd() < (key === 'lago' ? 0.6 : 0.25) ? 'pine' : 'tree', 0.7 + rnd() * 0.6, 28); }
      else if (u < 0.16) poner(px, pz, 'tree', 0.6 + rnd() * 0.6, 28);
      else if (u < 0.25) poner(px, pz, 'bush', 0.7 + rnd() * 0.6, 22);
      else if (u < 0.31) poner(px, pz, 'flowers', 0.8 + rnd() * 0.6, 12);
      else if (u < 0.315) poner(px, pz, 'house', 0.9 + rnd() * 0.4, 40);
    }
  }
  if (!list.length) return;
  const g = new THREE.Group();
  buildDecor(list, g);
  applyTerrain(g);
  root.add(g);
}
