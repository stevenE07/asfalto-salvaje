// Los autos: el modelo, cómo se apoyan y se mueven, sus faros, sombras y huellas.

import { F } from '/shared/common.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import Common from '/shared/common.js';
import { _S, pistaViva, set_skidGeo, set_skidMesh, skidGeo, skidMesh, tCarrera, worldRoot } from '../render3d.js';
import { night } from './ambiente.js';
import { TAU, bas, clamp, lam, mesh, shared, unirFormas } from './base.js';
import { matSombra, matSombraP, nocheK, sombraDe } from './luces.js';
import { trackRefs } from './moviles.js';
import { makeCrown } from './objetos.js';
import { PISO_OFF, _arriba } from './piso.js';
import { pintura } from './post.js';
import { TER, hT, hTerreno } from './terreno.js';
import { ANTI_ICONS, ITEM_ICONS, hazTexture, iconTexture } from './texturas.js';

let _metal0 = null;
const metal0 = () => _metal0 || (_metal0 = pintura({ color: 0xc8ccd4, roughness: 0.25, metalness: 1, envMapIntensity: 1 }));
let _llantaFondo = null;
const llantaFondo = () => _llantaFondo || (_llantaFondo = lam({ color: 0x1c1d22 }));
export function makeCar() {
  const g = new THREE.Group();
  // pintura con brillo (refleja el cielo y el sol), plásticos y gomas mate
  const body = pintura({ color: 0xffffff, roughness: 0.28, metalness: 0.25 });
  const dark = pintura({ color: 0x24262c, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.5 });
  const u = {};
  u.shadow = mesh(['circ', 28], bas({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }));
  // (una malla con varias filas: cada cuadro se apoya en el piso que tiene
  // abajo, así en una loma o un pozo la luz sigue al suelo en vez de clavarse)
  const gHaz = new THREE.PlaneGeometry(190, 110, 24, 8).rotateX(-Math.PI / 2).translate(24 + 95, 0, 0);
  u.hazBase = Float32Array.from(gHaz.attributes.position.array);
  u.hazCols = 25;
  u.haz = new THREE.Mesh(gHaz, bas({ map: hazTexture(), color: 0xfff1c0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, ...PISO_OFF }));
  u.haz.frustumCulled = false;
  u.haz.visible = false;
  g.add(u.haz);
  u.shadow.position.y = 0.9;
  // carrocería: la parte de abajo redondeada, el capó que baja hacia la trompa
  u.body = mesh(['rbox', 50, 11, 27, 7], body);
  u.body.position.y = 11.5;
  u.nose = mesh(['rbox', 17, 3, 21, 5], body);              // el capó, apenas abombado
  u.nose.position.set(15.5, 17.6, 0);
  // franjas de carrera sobre el capó y el techo
  const franja = bas({ color: 0xffffff });
  u.stripe = new THREE.Group();
  for (const z of [-3.2, 3.2]) {
    const a = mesh(['box', 16, 0.6, 2.4], franja); a.position.set(15.5, 19.2, z);
    const b = mesh(['box', 13, 0.6, 2.4], franja); b.position.set(-4, 29.7, z);
    u.stripe.add(a, b);
  }
  // cabina vidriada (refleja) con el techo del color del auto
  const vidrio = pintura({ color: 0x14202e, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.4 });
  u.cabin = mesh(['cabina', 26, 14, 11, 21], vidrio);
  u.cabin.position.set(-3, 17, 0);
  u.glass = mesh(['rbox', 13.5, 1.6, 19.5, 3], body);        // el techo
  u.glass.position.set(-4, 28.7, 0);                         // (apenas arriba de la cabina: no en el mismo plano)
  // paragolpes, parrilla y difusor oscuros
  const bajo = mesh(['rbox', 52, 3.5, 28, 7], dark); bajo.position.y = 6.2; g.add(bajo);
  const parrilla = mesh(['box', 1.5, 3.2, 14], dark); parrilla.position.set(25.6, 10.5, 0); g.add(parrilla);
  // alerón sobre dos soportes
  u.spoiler = mesh(['rbox', 7, 1.8, 29, 1.5], pintura({ color: 0x24262c, roughness: 0.35, metalness: 0.2 }));   // (del color oscuro del auto)
  u.spoiler.position.set(-22.5, 25, 0);
  for (const z of [-8, 8]) { const p = mesh(['box', 3, 7, 1.6], dark); p.position.set(-22, 20.5, z); g.add(p); }
  // espejos, con el vidrio del lado de atrás
  for (const z of [-11.5, 11.5]) {
    const e = mesh(['rbox', 3.4, 2.6, 4, 0.8], body); e.position.set(6, 19, z); g.add(e);
    const ev = mesh(['box', 0.4, 1.8, 3.2], vidrio); ev.position.set(4.2, 19, z); g.add(ev);
  }
  // zócalos laterales, el labio de la trompa y el difusor con sus aletas
  for (const z of [-14.2, 14.2]) { const zc = mesh(['rbox', 26, 2.4, 1.6, 0.6], dark); zc.position.set(0, 6.6, z); g.add(zc); }
  const labio = mesh(['rbox', 4, 1.4, 27, 0.6], dark); labio.position.set(25.8, 4.7, 0); g.add(labio);
  for (const z of [-6, -2, 2, 6]) { const al = mesh(['box', 5, 2.6, 0.7], dark); al.position.set(-25.4, 5.6, z); g.add(al); }
  // las juntas de las puertas y la manija (líneas finas y oscuras en el costado)
  const junta = bas({ color: 0x15161a });
  for (const z of [-13.62, 13.62]) {
    for (const x of [7.5, -9]) { const j = mesh(['box', 0.5, 9, 0.2], junta); j.position.set(x, 12.5, z); g.add(j); }
    const man = mesh(['box', 3, 0.8, 0.3], metal0()); man.position.set(-5, 14.6, z); g.add(man);
  }
  // patentes
  const chapa = bas({ color: 0xe9ecef });
  const pa = mesh(['box', 0.4, 3.4, 9], chapa); pa.position.set(26.1, 7.4, 0); g.add(pa);
  const pt = mesh(['box', 0.4, 3.4, 9], chapa); pt.position.set(-26.3, 10.2, 0); g.add(pt);
  // las tomas de aire del capó
  for (const z of [-4.5, 4.5]) { const t = mesh(['box', 6, 0.5, 2.6], dark); t.position.set(12.5, 19.3, z); g.add(t); }
  // escapes
  const metal = pintura({ color: 0xb8bcc4, roughness: 0.25, metalness: 1, envMapIntensity: 1 });
  for (const z of [-5, 5]) { const e = mesh(['cyl', 1.6, 1.6, 4, 8], metal); e.rotation.z = Math.PI / 2; e.position.set(-26.5, 7, z); g.add(e); }
  // ruedas: goma, llanta metálica y los pasaruedas oscuros
  const tire = pintura({ color: 0x141518, roughness: 0.85, metalness: 0, envMapIntensity: 0.3 });
  u.wheels = [];
  for (const [x, z] of [[15, 13], [15, -13], [-15, 13], [-15, -13]]) {
    const w = new THREE.Group();
    const m = mesh(['cyl', 7.8, 7.8, 7.5, 16], tire);
    m.rotation.x = Math.PI / 2;
    w.add(m);
    // la llanta de cinco rayos (de los dos lados): el fondo oscuro, el aro, los
    // rayos y el centro (todo apenas afuera de la cara de la goma)
    for (const sz of [-1, 1]) {
      const cara = new THREE.Group(); cara.position.z = sz * 3.8;
      const hueco = mesh(['cyl', 4.5, 4.5, 0.2, 16], llantaFondo()); hueco.rotation.x = Math.PI / 2; cara.add(hueco);
      const aro = mesh(['torus', 4.6, 0.55, 6, 20], metal); aro.position.z = sz * 0.15; cara.add(aro);
      for (let r = 0; r < 5; r++) {
        const ry = mesh(['box', 1.3, 4.2, 0.5], metal); ry.position.z = sz * 0.25;
        const an = (r / 5) * TAU; ry.rotation.z = an; ry.position.x = Math.sin(an) * -2.1; ry.position.y = Math.cos(an) * 2.1;
        cara.add(ry);
      }
      const cubo = mesh(['cyl', 1.3, 1.3, 0.8, 8], metal); cubo.rotation.x = Math.PI / 2; cubo.position.z = sz * 0.4; cara.add(cubo);
      w.add(cara);
    }
    w.position.set(x, 7.8, z);
    g.add(w);
    u.wheels.push(w);
    const arco = mesh(['rbox', 19, 3, 4, 1.5], dark); arco.position.set(x, 15.2, z * 1.02); g.add(arco);
  }
  // faros (de noche brillan) y luces de freno
  u.head = bas({ color: 0xfff6c4 });
  u.brakeMat = bas({ color: 0x5a1010 });
  for (const z of [8.5, -8.5]) {
    const bis = mesh(['rbox', 2.2, 4.6, 8, 1.2], dark); bis.position.set(25, 13.8, z); g.add(bis);
    const h = mesh(['rbox', 2.5, 3.2, 4.2, 1], u.head);
    h.position.set(25.4, 13.8, z + Math.sign(z) * 1.2);
    g.add(h);
    const h2 = mesh(['rbox', 2.5, 2.2, 2, 0.8], u.head);     // la luz de posición, al lado
    h2.position.set(25.4, 13.8, z - Math.sign(z) * 2.4);
    g.add(h2);
    const b = mesh(['rbox', 2.5, 3, 7, 1], u.brakeMat);
    b.position.set(-25.6, 14, z);
    g.add(b);
  }
  // la tira de luz de atrás que une las dos ópticas
  const tira = mesh(['box', 1.6, 0.9, 10], u.brakeMat); tira.position.set(-25.8, 14.6, 0); g.add(tira);
  u.flame = mesh(['cone', 8, 26, 10], bas({ color: 0xffa02a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  u.flame.rotation.z = Math.PI / 2;
  u.flame.position.set(-39, 11, 0);
  u.shield = mesh(['sph', 36, 18, 12], bas({ color: 0x78f0ff, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
  u.shield.position.y = 16;
  u.warn = mesh(['ring', 32, 40], bas({ color: 0xff3232, transparent: true, opacity: 0.8, depthWrite: false }));
  u.warn.position.y = 2.4;
  // imán: anillos violetas que se cierran hacia el auto; rebote: aura rosa que late
  u.magnet = new THREE.Group();
  for (let k = 0; k < 3; k++) { const r = mesh(['ring', 0.92, 1, 48], bas({ color: 0xb98cff, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide })); r.position.y = 3 + k; u.magnet.add(r); }
  u.bumper = mesh(['sph', 34, 14, 10], bas({ color: 0xff5ca7, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }));
  u.bumper.position.y = 14;
  g.add(u.magnet, u.bumper);
  // congelado (bola de hielo): el auto adentro de un bloque de hielo, con esquirlas
  // pegadas y escarcha en el piso alrededor
  u.hielo = new THREE.Group();
  const hieloMat = lam({ color: 0xe2f6ff, transparent: true, opacity: 0.66, depthWrite: false, emissive: 0x3a8ab8, emissiveIntensity: 0.45, flatShading: true });
  const bloque = mesh(['dod', 1], hieloMat); bloque.scale.set(36, 20, 24); bloque.position.y = 16; u.hielo.add(bloque);
  for (let k = 0; k < 7; k++) {
    const an = (k / 7) * TAU, sh = mesh(['cone', 4 + (k % 3), 16 + (k % 4) * 5, 5], hieloMat);
    sh.position.set(Math.cos(an) * 30, 8 + (k % 2) * 10, Math.sin(an) * 18); sh.rotation.set(Math.sin(an) * 1.1, 0, -Math.cos(an) * 1.1); u.hielo.add(sh);
  }
  const escarcha = mesh(['circ', 44, 24], bas({ color: 0xe6f7ff, transparent: true, opacity: 0.45, depthWrite: false, ...PISO_OFF })); escarcha.rotation.x = -Math.PI / 2; escarcha.position.y = 1.5; u.hielo.add(escarcha);
  u.hieloMat = hieloMat; u.hielo.visible = false;
  g.add(u.hielo);
  // aro del equipo (fútbol) y la bomba de la papa caliente
  u.team = mesh(['ring', 30, 37], bas({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
  u.team.position.y = 2.2;
  u.potato = new THREE.Group();
  const pb = mesh(['sph', 14, 12, 9], lam({ color: 0x1a1a1e }));
  const pm = mesh(['cyl', 2, 2, 12, 6], lam({ color: 0xc9a227 })); pm.position.y = 14;
  const pf = mesh(['sph', 5, 8, 6], bas({ color: 0xffb03a })); pf.position.y = 22;
  u.potato.add(pb, pm, pf);
  u.potato.position.y = 70;
  u.potatoFire = pf;
  u.crown = makeCrown(2.1);
  u.crown.position.y = 60;
  g.add(u.team, u.potato, u.crown);
  u.mine = mesh(['ring', 38, 45], bas({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }));
  u.mine.position.y = 2.6;
  u.spin = new THREE.Group();
  const starMat = bas({ color: 0xffe14d });
  for (let i = 0; i < 3; i++) {
    const s = mesh(['sph', 5, 8, 6], starMat);
    s.position.set(Math.cos((i * TAU) / 3) * 30, 0, Math.sin((i * TAU) / 3) * 30);
    u.spin.add(s);
  }
  u.spin.position.y = 44;
  // carteles flotantes: el poder a la izquierda, el anti-poder a la derecha
  u.badges = new THREE.Group();
  u.badges.position.y = 118;
  u.bItem = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  u.bAnti = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  for (const b of [u.bItem, u.bAnti]) { b.scale.set(34, 34, 1); b.visible = false; b.renderOrder = 6; u.badges.add(b); }
  for (const k of ['shadow', 'body', 'nose', 'stripe', 'cabin', 'glass', 'spoiler', 'flame', 'shield', 'warn', 'mine', 'spin', 'badges']) g.add(u[k]);
  // su sombra proyectada (el auto no entra en las sombras guardadas), con la
  // forma de verdad: cabina, alerón y ruedas incluidos. Es igual para todos.
  if (!formaSombraAuto) {
    g.updateMatrixWorld(true);
    formaSombraAuto = unirFormas([u.body, u.nose, u.cabin, u.glass, u.spoiler, bajo, ...u.wheels.map((w) => w.children[0])], g);
    shared.add(formaSombraAuto);
  }
  u.sombraP = sombraDe(formaSombraAuto);
  g.add(u.sombraP);
  g.userData = u;
  return g;
}

// El icono tiene que mirar siempre al mismo lado aunque el auto gire.
function setBadge(sprite, icon, ring) {
  if (!icon) { sprite.visible = false; return; }
  const tex = iconTexture(icon, ring);
  if (sprite.material.map !== tex) { sprite.material.map = tex; sprite.material.needsUpdate = true; }
  sprite.visible = true;
}   // (la pista armada y el tiempo de carrera: para el piso compartido)
// el piso manejable de verdad en (x, z): el terreno (o el tablero) más lo que la
// pista le suma ahí (puentes, rampas, la hoja del levadizo): Tracks.sueloAt, la
// misma cuenta con la que la simulación apoya los autos
export function pisoManejable(x, z, hint) {
  const T = pistaViva;
  if (!T || !T.cum) return { h: hT(x, z), seg: hint };
  const pr = Tracks.project(T, x, z, hint == null ? 0 : hint, hint == null ? T.N : 6);
  const extra = Math.abs(pr.lat) < Tracks.WALL + 400 ? Tracks.sueloAt(T, pr.s, pr.lat, tCarrera) : 0;
  return { h: hT(x, z) + extra, seg: pr.seg };
}
const _nAuto = new THREE.Vector3(), _qAuto = new THREE.Quaternion();
const _mInv = new THREE.Matrix4(), _vHaz = new THREE.Vector3();
// el haz de los faros: cada vértice va al piso que tiene abajo (en coordenadas del mundo)
function apoyarHaz(g, u, c) {
  // en el aire el haz va con el auto (adelante y a su altura), no se queda en el piso
  if (c.f & F.AIR) {
    if (!u.hazLibre) {
      const arr = u.haz.geometry.attributes.position.array, base = u.hazBase;
      for (let i = 0; i < base.length; i += 3) { arr[i] = base[i]; arr[i + 1] = 1.6; arr[i + 2] = base[i + 2]; }
      u.haz.geometry.attributes.position.needsUpdate = true;
      u.hazLibre = true;
    }
    return;
  }
  u.hazLibre = false;
  g.updateWorldMatrix(true, false);
  _mInv.copy(g.matrixWorld).invert();
  const base = u.hazBase, pos = u.haz.geometry.attributes.position, arr = pos.array;
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  // (el piso de la pista, no sólo el terreno: arriba de un puente o de la hoja
  // del levadizo el haz va sobre el tablero, no abajo; cada fila arranca desde
  // el tramo del auto y cada vértice busca cerca del anterior)
  const s0 = pisoManejable(c.x, c.y, u.segHaz).seg;
  u.segHaz = s0;
  const fila = (u.hazCols || (u.hazCols = 15)) * 3;
  let seg = s0;
  for (let i = 0; i < base.length; i += 3) {
    if (i % fila === 0) seg = s0;
    const lx = base[i], lz = base[i + 2];
    const wx = c.x + lx * ca - lz * sa, wz = c.y + lx * sa + lz * ca;
    const p = pisoManejable(wx, wz, seg); seg = p.seg;
    _vHaz.set(wx, p.h + 3, wz).applyMatrix4(_mInv);
    arr[i] = _vHaz.x; arr[i + 1] = _vHaz.y; arr[i + 2] = _vHaz.z;
  }
  pos.needsUpdate = true;
}
export function updateCar(g, c, time, isMe) {
  const u = g.userData;
  const alto = c.z || 0;
  const cae = !!(c.f & F.FALL);
  if (!cae) { u.piso = hT(c.x, c.y); u.estrellado = false; }
  else if (u.piso == null) u.piso = 0;
  // cayendo: baja hasta que toca el piso que tiene abajo; ahí revienta (explosión)
  // y desaparece. Si cae sobre una calle de más abajo, la simulación lo hace
  // aterrizar y sigue (por eso el margen antes de explotar).
  let y = alto + u.piso;
  if (cae) {
    // (el suelo de verdad: en el hueco entre dos techos o donde falta el tablero
    // del viaducto, el piso está abajo, no a la altura del techo)
    const suelo = hTerreno(c.x, c.y);
    if (y < suelo - 22 && !u.estrellado) {
      u.estrellado = true;
      if (_S) {
        (_S.choques || (_S.choques = [])).push({ id: c.id, x: c.x, y: c.y, c: c.color });
      }
    }
    y = Math.max(y, suelo);
  }
  g.position.set(c.x, y, c.y);
  u.cae = cae;
  u.oscuro = 1;
  if (u.estrellado) { g.visible = false; if (u.sombraP) u.sombraP.visible = false; return; }
  // la sombra se queda en el piso en un salto; arriba de un puente el piso es el puente
  const vuelo = c.f & F.AIR ? alto : 0;
  u.shadow.position.y = 0.9 - vuelo;
  const ks = 1 / (1 + vuelo / 70);
  u.shadow.scale.set(ks, 1, ks);
  u.shadow.material.opacity = 0.18 * ks;
  // la sombra proyectada cae sobre el piso que tiene abajo (en un salto, se corre)
  u.sombraP.visible = !cae;
  u.sombraH = u.piso + alto - vuelo + 2;     // (se proyecta al final, con el auto ya girado)
  u.haz.visible = nocheK > 0.05 && !cae;
  if (u.haz.visible) u.haz.material.opacity = 0.42 * nocheK * (1 / (1 + vuelo / 120));
  g.rotation.set(0, -c.a, 0);
  // en una pendiente el auto (y todo lo que lleva pegado: la sombra, el haz de
  // los faros, los anillos) se inclina como el piso; en el aire guarda la última
  if (TER && !cae) {
    if (!u.nPiso) u.nPiso = new THREE.Vector3(0, 1, 0);
    if (!(c.f & F.AIR)) {
      const d = 34, gx = (hT(c.x + d, c.y) - hT(c.x - d, c.y)) / (2 * d), gz = (hT(c.x, c.y + d) - hT(c.x, c.y - d)) / (2 * d);
      // además, lo que sube por algo que no es el terreno (la hoja del levadizo,
      // la rampa de un puente): la pendiente sale de cuánto subió en lo que avanzó
      const mx = c.x - (u.xAnt ?? c.x), mz = c.y - (u.yAnt ?? c.y), m = Math.hypot(mx, mz);
      if (m > 0.5 && m < 40) u.pend = (u.pend || 0) * 0.7 + clamp((alto - (u.zAnt ?? alto)) / m, -1.2, 1.2) * 0.3;
      else if (m >= 40) u.pend = 0;
      const k = u.pend || 0, ux = m > 0.5 ? mx / m : 0, uz = m > 0.5 ? mz / m : 0;
      _nAuto.set(-gx - k * ux, 1, -gz - k * uz).normalize();
      u.nPiso.lerp(_nAuto, 0.25).normalize();
    }
    _qAuto.setFromUnitVectors(_arriba, u.nPiso);
    g.quaternion.premultiply(_qAuto);
  }
  u.xAnt = c.x; u.yAnt = c.y; u.zAnt = alto;
  if (u.haz.visible) apoyarHaz(g, u, c);
  g.visible = true;
  const flash = (c.f & F.FLASH) && Math.floor(time * 20) % 2 === 0;
  u.body.material.color.set(flash ? '#ffffff' : c.color.hex);
  if (u.oscuro < 1) u.body.material.color.multiplyScalar(u.oscuro);
  u.shadow.visible = !cae;
  u.spoiler.material.color.set(c.color.dark);
  const st = -c.steer * 0.5;
  u.wheels[0].rotation.y = st; u.wheels[1].rotation.y = st;
  u.brakeMat.color.set(c.f & F.BRAKE ? '#ff2a2a' : '#5a1010');
  const turbo = !!(c.f & F.TURBO);
  u.flame.visible = turbo;
  if (turbo) {
    const k = 0.8 + Math.random() * 0.5;
    u.flame.scale.set(k, 1 + Math.random() * 0.4, k);
  }
  const sh = !!(c.f & F.SHIELD);
  u.shield.visible = sh;
  if (sh) {
    const a = c.f & F.SHIELD_LOW ? 0.16 + 0.18 * Math.sin(time * 30) : 0.3;
    u.shield.material.opacity = a;
    const k = 1 + Math.sin(time * 8) * 0.04;
    u.shield.scale.set(k, k, k);
  }
  u.magnet.visible = !!(c.f & F.MAGNET);
  if (u.magnet.visible) u.magnet.children.forEach((r, k) => {
    const f = 1 - ((time * 1.2 + k / 3) % 1);            // se cierran hacia el auto
    const R = 60 + f * 560;
    r.scale.set(R, 1, R); r.material.opacity = 0.65 * (1 - f) + 0.05;
  });
  u.hielo.visible = !!(c.f & F.HIELO);
  if (u.hielo.visible) u.hieloMat.opacity = 0.66 + 0.08 * Math.sin(time * 7);
  u.bumper.visible = !!(c.f & F.BUMPER);
  if (u.bumper.visible) { const k = 1 + 0.18 * Math.abs(Math.sin(time * 9)); u.bumper.scale.set(k * 1.15, k * 0.8, k * 1.15); }
  u.warn.visible = !!(c.f & F.WARN);
  if (u.warn.visible) u.warn.material.opacity = 0.45 + 0.45 * Math.sin(time * 18);
  u.spin.visible = false;   // (sin estrellitas: el golpe se ve en cómo sale despedido el auto)
  if (u.spin.visible) u.spin.rotation.y = time * 6;
  u.mine.visible = false;          // (sin círculo alrededor del auto propio)
  u.team.visible = c.team != null;
  if (c.team != null) u.team.material.color.set(Common.TEAMS[c.team].hex);
  u.crown.visible = !!c.crown;
  if (c.crown) { u.crown.rotation.y = c.a + time * 1.2; u.crown.position.y = 60 + Math.sin(time * 4) * 3; }
  u.potato.visible = !!c.potato;
  if (c.potato) {
    u.potato.rotation.y = c.a;                  // no gira con el auto
    // late con cada tic-tac: se infla y la mecha se prende en rojo
    const lat = c.potLatido || 0, k = 1 + 0.35 * lat;
    u.potato.scale.set(k, k, k);
    u.potatoFire.material.color.setHex(lat > 0.3 ? 0xff3020 : 0xffb03a);
    u.potatoFire.scale.setScalar(1 + lat);
  }
  // carteles del poder y del anti-poder
  const ic = c.item === 'roll' ? '❓' : (ITEM_ICONS[c.item] || null);
  const ac = ANTI_ICONS[c.anti] || null;
  setBadge(u.bItem, ic, '#ffd23f');
  setBadge(u.bAnti, ac, '#9a5cf6');
  const both = ic && ac;
  u.bItem.position.x = both ? -19 : 0;
  u.bAnti.position.x = both ? 19 : 0;
  u.badges.visible = !!(ic || ac);
  if (u.badges.visible) {
    u.badges.rotation.y = c.a;                 // cancela el giro del auto
    u.badges.position.y = 118 + Math.sin(time * 3 + c.x * 0.01) * 4;
    const k = c.item === 'roll' ? 1 + Math.sin(time * 18) * 0.12 : 1;
    u.bItem.scale.set(34 * k, 34 * k, 1);
  }
  // aviso de los efectos encima: el auto tiembla un toque si lo embarraron
  if (c.f & F.CHOKE) u.flame.visible = false;
  if (u.sombraP.visible) {
    g.updateMatrixWorld();
    const n = u.nPiso;
    u.sombraP.matrixWorld.multiplyMatrices(n && n.y < 0.999 ? matSombraP(u.sombraH, -n.x / n.y, -n.z / n.y, c.x, c.y) : matSombra(u.sombraH), g.matrixWorld);
  }
}
let formaSombraAuto = null;

// Las sombras proyectadas de lo que se mueve en la pista
export function actualizarSombrasPlanas() {
  const L = trackRefs.sombras;
  if (!L) return;
  for (const { src, sh } of L) {
    let vis = true;
    for (let o = src; o && o !== worldRoot; o = o.parent) if (!o.visible) { vis = false; break; }
    sh.visible = vis;
    if (!vis) continue;
    src.updateWorldMatrix(true, false);
    const e = src.matrixWorld.elements;
    sh.matrixWorld.multiplyMatrices(matSombra(hT(e[12], e[14]) + 2), src.matrixWorld);
  }
}

// ------------------------------------------------------------------ marcas de goma
const SKID_MAX = 1000;
export function makeSkids() {
  set_skidGeo(new THREE.BufferGeometry());
  skidGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SKID_MAX * 4 * 3), 3));
  const nrm = new Float32Array(SKID_MAX * 4 * 3);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  skidGeo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  const idx = new Uint16Array(SKID_MAX * 6);
  for (let i = 0; i < SKID_MAX; i++) {
    const b = i * 4;
    idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
  }
  skidGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  skidGeo.setDrawRange(0, 0);
  set_skidMesh(new THREE.Mesh(skidGeo, bas({ color: 0x14121a, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, ...PISO_OFF })));
  skidMesh.frustumCulled = false;
  return skidMesh;
}

export function updateSkids(S) {
  const arr = S.skids, pos = skidGeo.attributes.position.array;
  const n = Math.min(arr.length, SKID_MAX);
  const w = 4;
  for (let i = 0; i < n; i++) {
    const s = arr[arr.length - n + i];
    const dx = s[2] - s[0], dy = s[3] - s[1];
    const l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * w, ny = (dx / l) * w;
    const b = i * 12, ha = 1.2 + hT(s[0], s[1]), hb = 1.2 + hT(s[2], s[3]);
    pos[b] = s[0] + nx; pos[b + 1] = ha; pos[b + 2] = s[1] + ny;
    pos[b + 3] = s[0] - nx; pos[b + 4] = ha; pos[b + 5] = s[1] - ny;
    pos[b + 6] = s[2] - nx; pos[b + 7] = hb; pos[b + 8] = s[3] - ny;
    pos[b + 9] = s[2] + nx; pos[b + 10] = hb; pos[b + 11] = s[3] + ny;
  }
  skidGeo.attributes.position.needsUpdate = true;
  skidGeo.setDrawRange(0, n * 6);
  skidMesh.material.color.set(night ? 0x2a0a26 : 0x14121a);
}
