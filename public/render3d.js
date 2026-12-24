import { VIEW_H, VIEW_W } from '/shared/common.js';
import { WALL, forkHalf, pointAt } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { applyTheme, atmos, biomeAtmos, camH, night, set_camH } from './render/ambiente.js';
import { actualizarSombrasPlanas, makeCar, makeSkids, updateCar, updateSkids } from './render/autos.js';
import { FOV, TAU, TILT, azar, bas, clamp, disposeTree, fogC, lam, mesh, pv } from './render/base.js';
import { trocear, trocearTerreno } from './render/decorado.js';
import { bombasVistas, crateres, prepararFx, spawnHumoCrater, updateFx3d, updateParticles } from './render/efectos.js';
import { buildArenaScene, buildTrackScene, gameRefs } from './render/escena.js';
import { LUZ_P, N_LUCES, SOMBRA, ZONA_P, actualizarLuz, agruparLuces, faroles, lampFx, luces, lucesT, luzCerca, luzFuentes, luzGrupos, nocheK, oscurecerAlPie, set_faroles, set_lampFx, set_lucesT, set_luzCerca, set_luzFuentes, set_luzGrupos, set_sombraSucia, sombraDe, sombraDelMapa, sombraSucia, subirUniformes } from './render/luces.js';
import { set_trackRefs, trackRefs, updateMovers } from './render/moviles.js';
import { lejosCalle } from './render/mundo.js';
import { ESTELA_N, REF_MAL, REF_OK, ballObj, crownObj, makeAntiCrate, makeBall, makeBarrier, makeBomb, makeCrate, makeCrater, makeCrown, makeDebris, makeGeiser, makeHieloBola, makeHook, makeMeteoro, makeMine, makeMissile, makeOil, makePoints, makeRefugio, makeSmoke, makeWave, set_ballObj, set_crownObj, tmpCol, tmpRef } from './render/objetos.js';
import { paredEn } from './render/peligros.js';
import { Pool, pisoDesdeTerreno } from './render/piso.js';
import { composer, prepararAO, prepararReflejos } from './render/post.js';
import { LIQ_NOCHE, LIQ_T } from './render/saltos.js';
import { TER, hT, hTerreno, set_TER } from './render/terreno.js';
import { crateTexture } from './render/texturas.js';
import { fitDistance, makeZone, updateSafe, updateZone } from './render/zona.js';

export let renderer, scene, camera, hemi, sun;
export let cssW = 1, cssH = 1, dpr = 1, dRef = 4000;
export let worldRoot = null;

// ------------------------------------------------------------------ objetos dinámicos
export let dyn, carsGroup, zoneGroup, safeRing, skidMesh, skidGeo;
export let pFire, pSmoke, crateTex;
export const carObjs = new Map();
const pools = {};

export let _S = null;     // (el estado del cliente del cuadro actual: para avisar choques)
export let pistaViva = null, tCarrera = 0;

// ------------------------------------------------------------------ API
export const R3D = {
  ready: false,
  diagShader() {
    const progs = (renderer.info.programs || []).map((q) => q.name + ':' + (renderer.getContext().getShaderSource(q.program && renderer.getContext().getAttachedShaders(q.program)[1]) || '').includes('detalleSup'));
    return { zona: ZONA_P.toArray().map(Math.round), zonaLib: THREE.ShaderLib.lambert.fragmentShader.includes('uZonaV'), msArmar: R3D.msArmar, sombra: sun.shadow.mapSize.x, lib: THREE.ShaderLib.lambert.fragmentShader.includes('detalleSup'), activas: LUZ_P.filter((v) => v.w > 0).length, grupos: luzGrupos.length, nocheK, night, ej: LUZ_P.slice(0, 3).map((v) => [v.x, v.y, v.z, v.w].map(Math.round)), mat: (() => { let r = null; scene.traverse((o) => { if (!r && o.material && o.material.isMeshLambertMaterial && o.material.userData) r = Object.keys(o.material.uniforms || {}).length; }); return r; })() };
  },
  // diagnóstico: las piedras y bolas que ruedan, cuadro a cuadro durante un rato:
  // cuánto quedan despegadas del suelo y cuánto saltan de un cuadro al otro
  diagRocas(seg = 30) {
    const out = [], TR = Tracks;
    if (!trackRefs || !TER) return out;
    for (const m of trackRefs.movers) {
      if (m.kind !== 'roca' && m.kind !== 'bola') continue;
      const objs = m.kind === 'roca' ? m.os : [m.o];
      let aire = 0, salto = 0, vxz = 0, cuadros = 0, donde = null, rapidos = 0, rapido = null;
      const prev = objs.map(() => null);
      for (let t = 0.5; t < seg; t += 1 / 30) {
        updateMovers(t, t);
        objs.forEach((o, k) => {
          if (!o.visible) { prev[k] = null; return; }
          cuadros++;
          const r = m.kind === 'roca' ? m.f.r * 0.85 : m.f.r * 0.9;
          const ai = o.position.y - r * o.scale.x - Math.max(hTerreno(o.position.x, o.position.z), hT(o.position.x, o.position.z));
          if (ai > aire) { aire = ai; donde = { x: Math.round(o.position.x), z: Math.round(o.position.z), y: Math.round(o.position.y), hTer: Math.round(hTerreno(o.position.x, o.position.z)), hT: Math.round(hT(o.position.x, o.position.z)), t: +t.toFixed(2), lejos: Math.round(lejosCalle(TER.T, o.position.x, o.position.z).d) }; }
          const q = prev[k];
          if (q) { salto = Math.max(salto, Math.abs(o.position.y - q.y) * 30); const vh = Math.hypot(o.position.x - q.x, o.position.z - q.z) * 30; vxz = Math.max(vxz, vh); if (vh > 700) { rapidos++; if (!rapido) rapido = { t: +t.toFixed(2), vh: Math.round(vh), d: m.kind === 'bola' && TR.bolaAt(m.f, t) ? Math.round(TR.bolaAt(m.f, t).d) : null }; } }
          prev[k] = o.position.clone();
        });
      }
      out.push({ kind: m.kind, s: Math.round(m.f.s != null ? m.f.s : m.f.s0), aire: Math.round(aire), vz: Math.round(salto), vxz: Math.round(vxz), cuadros, rapidos, rapido });
    }
    return out;
  },

  init(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: (window.devicePixelRatio || 1) < 2.1, powerPreference: 'high-performance' });
    renderer.setClearColor(fogC);
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(fogC.getHex(), 2000, 9000);
    camera = new THREE.PerspectiveCamera(FOV, 1, 40, 60000);
    hemi = new THREE.HemisphereLight(0xffffff, 0x4f9b40, 2.1);
    sun = new THREE.DirectionalLight(0xfff3df, 1.7);
    sun.position.set(-700, 1500, -500);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;     // se pide una vez por cuadro (el sombreado de rincones vuelve a dibujar la escena)
    renderer.shadowMap.type = THREE.PCFShadowMap;   // (en esta versión de three el "soft" ya es este)
    sun.castShadow = true;
    sun.shadow.mapSize.set(SOMBRA, SOMBRA);
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 1.5;
    sun.shadow.camera.near = 1500;
    sun.shadow.camera.far = 9000;
    scene.add(hemi, sun, sun.target);
    for (let k = 0; k < N_LUCES; k++) {
      const l = new THREE.PointLight(0xffd08a, 0, 460, 0);
      l.position.set(0, -9999, 0);
      luces.push(l);
      scene.add(l);
    }
    dyn = new THREE.Group();
    scene.add(dyn);
    try { prepararReflejos(); } catch (e) { console.warn('sin reflejos:', e); }
    crateTex = crateTexture();
    carsGroup = new THREE.Group();
    dyn.add(carsGroup);
    pools.crate = Pool(makeCrate, true);
    pools.acrate = Pool(makeAntiCrate, true);
    pools.hook = Pool(makeHook, true);
    pools.mine = Pool(makeMine, true);
    pools.oil = Pool(makeOil, true);
    pools.missile = Pool(makeMissile, true);
    pools.hieloBola = Pool(makeHieloBola);
    pools.hieloEsq = Pool(() => mesh(['ico', 1, 0], lam({ color: 0xcdeeff, transparent: true, opacity: 0.85, emissive: 0x2a6a90, emissiveIntensity: 0.3, flatShading: true })));
    pools.wave = Pool(makeWave, true);
  pools.waveRoca = Pool(() => mesh(['tetra', 1], lam({ color: 0x6a625a, flatShading: true })));
  pools.waveHumo = Pool(() => mesh(['ico', 1, 1], lam({ color: 0xb4aa9a, transparent: true, depthWrite: false })));
  pools.waveChispa = Pool(() => mesh(['box', 1, 1, 1], bas({ color: 0x9adcff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    pools.barrier = Pool(makeBarrier, true);
    pools.smoke = Pool(makeSmoke, true);
    pools.bomb = Pool(makeBomb, true);
    pools.meteoro = Pool(makeMeteoro);
    pools.crater = Pool(makeCrater, true);
    pools.geiser = Pool(makeGeiser, true);
    set_ballObj(makeBall());
    ballObj.visible = false;
    dyn.add(ballObj);
    pools.refugio = Pool(makeRefugio);
    set_crownObj(makeCrown(1.6)); crownObj.visible = false; dyn.add(crownObj);
    pFire = makePoints(THREE.AdditiveBlending);
    pSmoke = makePoints(THREE.NormalBlending, true);
    dyn.add(pFire, pSmoke);
    dyn.add(makeDebris());
    prepararFx();
    dyn.add(makeSkids());
    zoneGroup = makeZone();
    dyn.add(zoneGroup);
    safeRing = mesh(['ring', 1, 42, 72], bas({ color: 0xff2a2a, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide }));
    safeRing.visible = false;
    dyn.add(safeRing);
    this.ready = true;
    prepararAO();
  },

  resize(w, h, ratio) {
    cssW = Math.max(1, w); cssH = Math.max(1, h); dpr = ratio;
    renderer.setPixelRatio(ratio);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
    const base = Math.min(cssW / VIEW_W, cssH / VIEW_H);
    dRef = fitDistance((cssW / base) / 2, (cssH / base) / 2);
    const uScale = (cssH * ratio) / (2 * Math.tan((FOV * Math.PI) / 360));
    pFire.material.uniforms.uScale.value = uScale;
    pSmoke.material.uniforms.uScale.value = uScale;
    if (composer) { composer.setPixelRatio(Math.min(ratio, 1.5)); composer.setSize(cssW, cssH); }
  },

  // desc: { key, kind:'track'|'arena', map, decor }
  setScene(desc) {
    if (worldRoot) { scene.remove(worldRoot); disposeTree(worldRoot); worldRoot = null; }
    for (const g of carObjs.values()) { carsGroup.remove(g); disposeTree(g); }
    carObjs.clear();
    set_trackRefs({ movers: [] });
    set_TER(null); atmos.key = null; pisoDesdeTerreno();
    set_faroles([]); set_lampFx([]); set_lucesT(0);
    for (const l of luces) { l.intensity = 0; l.position.y = -9999; }
    if (!desc) return;
    applyTheme(desc.map.theme);
    set_luzFuentes([]); set_luzGrupos([]); set_luzCerca([]);
    const _t0 = performance.now();
    pistaViva = desc.kind === 'arena' ? null : desc.map;
    ZONA_P.z = 1e9;
    worldRoot = desc.kind === 'arena' ? buildArenaScene(desc.map) : buildTrackScene(desc.map, desc.decor);
    R3D.msArmar = Math.round(performance.now() - _t0);
    agruparLuces(desc.kind !== 'arena' ? desc.map : null);
    // sombras: todo las recibe; las tiran las cosas con volumen (no las cintas del piso ni lo transparente)
    worldRoot.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material, gt = o.geometry.type;
      o.receiveShadow = !(m.blending === THREE.AdditiveBlending);
      o.castShadow = !o.geometry.userData.plano && !m.transparent && m.blending !== THREE.AdditiveBlending && gt !== 'PlaneGeometry' && gt !== 'CircleGeometry' && gt !== 'RingGeometry';
    });
    if (TER && TER.mesh) oscurecerAlPie(worldRoot);
    // lo que se mueve (trenes, pistones, barreras, rocas, grúas) no entra en las
    // sombras guardadas: tira su sombra proyectada
    trackRefs.sombras = [];
    for (const mv of trackRefs.movers || []) {
      for (const o of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o, mv.A, mv.B, ...(mv.vs || []), ...(mv.os || [])]) {
        if (!o) continue;
        o.traverse((m) => {
          if (!m.isMesh) return;
          m.castShadow = false;
          if (m.isInstancedMesh || m.material.transparent) return;
          const sh = sombraDe(m.geometry);
          worldRoot.add(sh);
          trackRefs.sombras.push({ src: m, sh });
        });
      }
    }
    worldRoot.traverse((o) => { if (o.userData.esSombra) { o.castShadow = false; o.receiveShadow = false; } });
    // (las partes que se mueven de lo que se ve a lo lejos tampoco: su sombra quedaría quieta)
    for (const h of trackRefs.hitos || []) for (const o of h.mueve || []) o.traverse((m) => { if (m.isMesh) m.castShadow = false; });
    worldRoot.traverse((o) => { if (o.userData.vivo) o.castShadow = false; });
    trocearTerreno();
    trocear(worldRoot);
    scene.add(worldRoot);
    sombraDelMapa(desc);
    // los shaders de todo el mapa se preparan ahora, en segundo plano: si no, se
    // compilaban la primera vez que cada cosa entraba en pantalla (un tirón en carrera)
    if (renderer.compileAsync) renderer.compileAsync(scene, camera).catch(() => {});
  },

  frame(S, time) {
    _S = S;
    LIQ_T.value = time;
    LIQ_NOCHE.value = nocheK;
    const zoom = (S.cam && S.cam.zoom) || 1;
    const d = dRef * zoom;
    const sh = S.shake * 14;
    const cx = S.cam.x + (Math.random() - 0.5) * sh, cz = S.cam.y + (Math.random() - 0.5) * sh;
    if (TER) set_camH(camH + ((hT(S.cam.x, S.cam.y) - camH) * 0.08)); else set_camH(0);
    camera.position.set(cx, d * Math.sin(TILT) + camH, cz + d * Math.cos(TILT));
    camera.lookAt(cx, camH, cz);
    if (TER) biomeAtmos(S.cam.x, S.cam.y);
    scene.fog.near = d * 1.05;
    scene.fog.far = d * 3.0;
    // el rango de profundidad justo para lo que se ve (más allá de la niebla no
    // hay nada que dibujar): con un rango enorme, las capas del piso separadas por
    // décimas (calle, banquina, agua, marcas) se pelean y parpadean
    const nr = Math.max(40, d * 0.25), fr = d * 3.4;
    if (Math.abs(camera.near - nr) > 1 || Math.abs(camera.far - fr) > 1) { camera.near = nr; camera.far = fr; camera.updateProjectionMatrix(); }
    actualizarLuz(cx, cz, d);

    // autos
    const seen = new Set();
    for (const c of S.cars.values()) {
      if (!c.alive) continue;
      seen.add(c.id);
      let g = carObjs.get(c.id);
      if (!g) { g = makeCar(); carObjs.set(c.id, g); carsGroup.add(g); }
      updateCar(g, c, time, c.id === S.me.id);
    }
    for (const [id, g] of carObjs) if (!seen.has(id)) g.visible = false;

    const W = S.world;
    for (const k in pools) pools[k].begin();
    if (W) {
      for (const b of W.boxes) {
        if (!b.active) continue;
        const o = pools.crate.get();
        o.position.set(b.x, 0, b.y);
        const bob = Math.sin(time * 4 + b.ph);
        o.userData.box.position.y = 28 + bob * 6;
        o.userData.box.rotation.y = time * 1.4 + b.ph;
        o.userData.box.rotation.x = 0.3;
      }
      for (const b of W.abox) {
        if (!b.active) continue;
        const o = pools.acrate.get();
        o.position.set(b.x, 0, b.y);
        const bob = Math.sin(time * 3.4 + b.ph);
        o.userData.ball.position.y = o.userData.edge.position.y = 28 + bob * 7;
        o.userData.ball.rotation.y = o.userData.edge.rotation.y = -time * 1.1 + b.ph;
        o.userData.edge.rotation.x = time * 0.7;
      }
      for (const hk of S.hooks) {
        const o = pools.hook.get();
        const dx = hk.b.x - hk.a.x, dz = hk.b.y - hk.a.y;
        const len = Math.hypot(dx, dz) || 1;
        o.position.set((hk.a.x + hk.b.x) / 2, 17, (hk.a.y + hk.b.y) / 2);
        o.rotation.y = -Math.atan2(dz, dx);
        o.userData.rope.scale.x = len;
        o.userData.claw.position.x = len / 2 - 4;
        // la cadena es gris y gruesa, sin garra; el gancho, soga clara con garra
        o.userData.claw.visible = !hk.chain;
        o.userData.rope.material.color.set(hk.chain ? 0x9aa0aa : 0xd8c08a);
        o.userData.rope.scale.y = o.userData.rope.scale.z = hk.chain ? 2.4 : 1;
        o.position.y = 17 + ((hk.a.z || 0) + (hk.b.z || 0)) / 2;
      }
      for (const m of S.mines) {
        const o = pools.mine.get();
        o.position.set(m.x, m.z || 0, m.y);
        o.userData.led.material.color.set(Math.sin(time * (m.fast ? 20 : 8) + m.id) > 0 ? '#ff3030' : '#661010');
      }
      for (const o2 of S.oils) {
        const o = pools.oil.get();
        o.position.set(o2.x, 1.6 + (o2.z || 0), o2.y);
        o.scale.set(o2.r, 1, o2.r);
        o.material.opacity = Math.min(1, o2.life) * 0.9;
      }
      for (const m of S.missiles) {
        const o = pools.missile.get();
        o.position.set(m.x, 14 + (m.z || 0), m.y);
        o.rotation.y = -m.a;
        const k = 0.7 + Math.random() * 0.6;
        o.userData.fire.scale.set(k, k, k);
      }
      for (const hb of S.hielos || []) {
        const o = pools.hieloBola.get(), u = o.userData;
        o.position.set(hb.x, 18 + (hb.z || 0), hb.y);
        u.b.rotation.set(hb.age * 9, hb.age * 6, 0);
        u.halo.scale.setScalar(1 + 0.15 * Math.sin(time * 20 + hb.id));
      }
      for (const b of S.barriers || []) {
        const o = pools.barrier.get();
        o.position.set(b.x, b.z || 0, b.y);
        o.rotation.y = -b.a;
        // titila cuando está por desaparecer
        o.visible = b.life > 1.2 || Math.floor(time * 10) % 2 === 0;
        o.userData.luz.material.color.set(Math.sin(time * 9 + b.id) > 0 ? 0xffd23f : 0x6a4a00);
      }
      for (const s of S.smokes || []) {
        const o = pools.smoke.get();
        o.position.set(s.x, s.z || 0, s.y);
        const k = Math.min(1, s.life / 1.5 + 0.4);         // se disipa al final
        o.userData.mat.opacity = 0.85 * Math.min(1, s.life / 1.2);
        o.userData.bolas.forEach((m, i) => {
          const a = i * 0.9 + time * 0.35 * (i % 2 ? 1 : -1);
          const r = i === 0 ? 0 : 70;
          m.position.set(Math.cos(a) * r * k, 30 + (i % 3) * 14, Math.sin(a) * r * k);
          const sc = (i === 0 ? 85 : 60) * k * (1 + 0.06 * Math.sin(time * 2 + i));
          m.scale.set(sc, sc * 0.75, sc);
        });
      }
      // ---- lo que se mueve en la pista, según el tiempo de carrera
      tCarrera = W.phase === 'intro' ? 0 : W.rt || 0;
      if (trackRefs.movers.length) updateMovers(tCarrera, time);
      // ---- minijuegos
      const gs = S.gs;
      // sumo: los chorros de vapor que avisan (el disco de adentro crece hasta llenar el círculo)
      for (const [gx, gy, gr, falta] of (gs && gs.gy) || []) {
        const o = pools.geiser.get(), u = o.userData;
        o.position.set(gx, 0, gy);
        o.scale.set(gr, 1, gr);
        const k = 1 - falta;
        u.lleno.scale.set(Math.max(0.02, k), 1, Math.max(0.02, k));
        u.borde.material.opacity = 0.55 + 0.45 * Math.sin(time * (10 + 14 * k));
      }
      ballObj.visible = !!S.ball;
      if (S.ball) {
        const u = ballObj.userData;
        const dx = S.ball.x - u.px, dz = S.ball.y - u.pz, d = Math.hypot(dx, dz);
        // que ruede: gira sobre el eje perpendicular a por donde va
        if (d > 0.01 && d < 300) u.bola.rotateOnWorldAxis(new THREE.Vector3(dz / d, 0, -dx / d), d / 46);
        u.px = S.ball.x; u.pz = S.ball.y;
        ballObj.position.set(S.ball.x, 0, S.ball.y);
      }
      if (gameRefs.plat && gs && gs.r) gameRefs.plat.scale.set(gs.r, 1, gs.r);
      // refugios: el color va de verde a rojo y el anillo blanco se cierra
      if (gs && gs.rf) {
        const [est, dec, T, , , hayLava] = gs.rf, frac = est === 1 && T ? clamp(dec / 10 / T, 0, 1) : 0;
        // la plataforma sube del piso en medio segundo
        const sube = est === 1 && T ? clamp((T - dec / 10) / 0.5, 0, 1) : 1;
        for (const [zx, zy, zr0] of gs.rf[4]) {
          const o = pools.refugio.get(), u = o.userData, zr = zr0 * (0.3 + 0.7 * sube);
          o.position.set(zx, 0, zy);
          o.scale.set(zr, 1, zr);
          u.luz.scale.y = 180; u.baranda.scale.y = 18;
          // con lava no hay baranda: el borde brilla al rojo, porque se está desarmando
          const conLava = est === 2 && hayLava;
          u.baranda.visible = conLava && dec > 40; u.tope.visible = conLava;
          if (u.baranda.visible) u.baranda.material.opacity = 0.32 + 0.12 * Math.sin(time * 6);
          if (conLava) u.tope.material.color.setHex(Math.sin(time * 14) > 0 ? 0xff5a1a : 0xffb030);
          u.luz.visible = est === 1;
          // verde mientras hay tiempo; en los últimos 3 segundos se pone rojo y late
          const urge = est === 1 && dec <= 30;
          tmpRef.copy(urge ? REF_MAL : REF_OK);
          u.disco.material.color.copy(tmpRef); u.borde.material.color.copy(tmpRef); u.luz.material.color.copy(tmpRef);
          u.borde.material.opacity = urge ? 0.55 + 0.45 * Math.sin(time * 18) : 0.95;
          u.disco.material.opacity = est === 2 ? 0.25 : 0.16 + (urge ? 0.1 * Math.sin(time * 18) : 0);
          u.luz.material.opacity = est === 2 ? 0.05 : 0.1 + 0.05 * Math.sin(time * 4);
          u.reloj.visible = est === 1;
          const rr = Math.max(0.02, frac);                         // (relativo: el grupo ya tiene el radio)
          u.reloj.scale.set(rr, 1, rr);
        }
      }
      // la caldera: las grietas brillan más a medida que se acaba la cuenta,
      // y cuando revienta la lava sube rápido (y baja enseguida al terminar)
      if (gameRefs.lava) {
        const L = gameRefs.lava, rf = gs && gs.rf;
        const dtl = L.last ? clamp(time - L.last, 0, 0.1) : 0; L.last = time;
        const hay = rf && rf[0] === 2 && rf[5] ? 1 : 0;
        L.k += (hay - L.k) * Math.min(1, dtl * (hay ? 6 : 3.5));
        L.mesh.visible = L.k > 0.01;
        L.mesh.material.opacity = Math.min(1, L.k * 1.2);
        L.mesh.position.y = -4 + 7 * L.k;                 // (las plataformas quedan apenas más arriba)
        L.tex.offset.set(time * 0.02, time * 0.013);
        const apuro = rf && rf[0] === 1 && rf[2] ? 1 - rf[1] / 10 / rf[2] : 0;
        // (abajo de la lava no se ven)
        L.grietas.opacity = (0.15 + 0.8 * apuro * apuro) * (0.85 + 0.15 * Math.sin(time * (6 + 10 * apuro))) * (1 - L.k);
      }
      // la corona tirada en el piso
      crownObj.visible = !!(gs && gs.cr);
      if (gs && gs.cr) { crownObj.position.set(gs.cr[0], 22 + Math.sin(time * 3) * 5, gs.cr[1]); crownObj.rotation.y = time * 1.5; }
      if (gameRefs.paint && gs && gs.pg && gs.pg !== gameRefs.paint.last) {
        const P = gameRefs.paint, order = W.carOrder || [];
        for (let i = 0; i < gs.pg.length; i++) {
          const v = gs.pg.charCodeAt(i) - 48;
          const x = i % P.pw, y = Math.floor(i / P.pw);
          const k = ((P.ph - 1 - y) * P.pw + x) * 4;          // la textura tiene el origen abajo
          if (!v) { P.data[k + 3] = 0; continue; }
          const car = S.cars.get(order[v - 1]);
          tmpCol.set(car ? car.color.hex : '#888888');
          P.data[k] = tmpCol.r * 255; P.data[k + 1] = tmpCol.g * 255; P.data[k + 2] = tmpCol.b * 255; P.data[k + 3] = 200;
        }
        P.tex.needsUpdate = true; P.last = gs.pg;
      }
      const vivas = new Set();
      for (const b of S.bombs || []) {
        vivas.add(b.id);
        bombasVistas.set(b.id, { x: b.x, y: b.y, z: b.z || 0, r: b.r });
        const o = pools.bomb.get();
        o.position.set(b.x, b.z || 0, b.y);
        const u = o.userData, f = clamp(1 - b.t / 1.4, 0, 1);    // 0 recién avisada, 1 cae
        u.aviso.scale.set(b.r, 1, b.r);
        // el calor en el piso: del mismo tamaño siempre, cada vez más encendido y titilando
        u.fondo.scale.set(b.r * 1.3, 1, b.r * 1.3);
        u.fondo.material.opacity = (0.15 + 0.6 * f * f) * (0.8 + 0.2 * Math.sin(time * 23 + b.id));
        u.aviso.material.opacity = 0.5 + 0.45 * Math.sin(time * (10 + f * 26));
        // el meteorito entra en diagonal (cada uno de un lado), cada vez más rápido
        const k = clamp((f - 0.3) / 0.7, 0, 1);
        u.sombra.scale.setScalar(b.r * (1.3 - 0.7 * k));          // (se achica y oscurece: la roca baja)
        u.sombra.material.opacity = 0.7 * k;
        if (k > 0) {
          const m = pools.meteoro.get(), mu = m.userData;
          const an = (b.id * 2.399) % TAU, dx = Math.cos(an) * 0.55, dz = Math.sin(an) * 0.55;
          const H = 1150, q = Math.pow(k, 1.7), alto = 18 + (1 - q) * H;
          m.position.set(b.x + dx * (1 - q) * H, (b.z || 0) + alto, b.y + dz * (1 - q) * H);
          mu.roca.rotation.set(time * 3.1 + b.id, time * 2.3, time * 1.7);
          mu.halo.material.opacity = 0.7 + 0.3 * Math.sin(time * 30 + b.id);
          // la estela: para atrás del camino, más larga cuanto más rápido va
          const L = Math.hypot(dx, 1, dz), ex = dx / L, ey = 1 / L, ez = dz / L, paso = 12 + 26 * k;
          mu.estela.forEach((s, j) => {
            const t = (j + 1) / ESTELA_N, d = paso * (j + 1);
            s.position.set(ex * d + Math.sin(time * 9 + j) * 3 * t, ey * d, ez * d + Math.cos(time * 7 + j) * 3 * t);
            s.scale.setScalar(t < 0.55 ? 64 * (1 - t) + 16 : 30 + 70 * t);
          });
        }
      }
      // las que ya no están, reventaron: queda el cráter
      for (const [id, b] of bombasVistas) if (!vivas.has(id)) { crateres.push({ x: b.x, y: b.y, z: b.z, r: b.r, t0: time }); bombasVistas.delete(id); }
      for (let i = crateres.length - 1; i >= 0; i--) {
        const c = crateres[i], e = time - c.t0;
        if (e > 6 || e < 0) { crateres.splice(i, 1); continue; }
        const o = pools.crater.get(), u = o.userData;
        o.position.set(c.x, c.z, c.y);
        // brasas desparramadas (cada cráter las suyas), cada una se apaga a su tiempo
        u.brasas.forEach((b, j) => {
          const h1 = azar(c.x + c.y, j, 31), h2 = azar(c.x + c.y, j, 32), h3 = azar(c.x + c.y, j, 33);
          const an = h1 * TAU, d = c.r * (0.15 + 0.75 * h2), vida = 1.8 + 3 * h3;
          b.position.x = Math.cos(an) * d; b.position.z = Math.sin(an) * d;
          b.scale.setScalar(6 + 14 * h3);
          b.material.opacity = 0.9 * Math.max(0, 1 - e / vida) * (0.6 + 0.4 * Math.sin(time * (9 + 7 * h1) + j));
        });
        // (el humo que sigue saliendo, de a poco)
        if (e < 3 && Math.random() < 0.25) spawnHumoCrater(c);
      }
      for (const w of S.waves) {
        // el borde de la onda levanta pedazos de piso y polvo, y chispas azules
        // corren por el frente
        const a = clamp(w.life / 0.45, 0, 1), N = Math.min(64, Math.max(18, Math.round(w.r / 9)));
        for (let j = 0; j < N; j++) {
          const an = (j / N) * TAU + (w.x + w.y) * 0.01, x = w.x + Math.cos(an) * w.r, z = w.y + Math.sin(an) * w.r;
          const p = (w.hielo ? pools.hieloEsq : pools.waveRoca).get(), sal = Math.sin((j * 1.7 + w.r * 0.05)) * 0.5 + 0.5;
          p.position.set(x, 4 + sal * 18 * a, z);
          p.rotation.set(j + w.r * 0.03, j * 2.3, w.r * 0.02);
          p.scale.setScalar((5 + 6 * sal) * (0.4 + 0.6 * a));
          const h = pools.waveHumo.get();
          h.position.set(x - Math.cos(an) * 14, 10 + 12 * (1 - a), z - Math.sin(an) * 14);
          h.scale.setScalar(12 + 10 * (1 - a));
          h.material.opacity = 0.45 * a;
          if (j % 2 === 0) {
            const c = pools.waveChispa.get();
            c.position.set(x, 10 + 14 * sal, z);
            c.rotation.set(0, -an, 0);
            c.scale.set(4, 2, 18 + 14 * a);
            c.material.opacity = 0.9 * a;
          }
        }
      }
    }
    for (const k in pools) pools[k].end();
    if (TER) for (const k in pools) pools[k].alTerreno();
    // en la pantalla de inicio (pista de fondo) también se mueven
    if (!W && trackRefs.movers.length) updateMovers(time, time);
    if (trackRefs.hitos) for (const h of trackRefs.hitos) if (h.anim) h.anim(time);
    if (trackRefs.vivos) for (const f of trackRefs.vivos) f(time);

    updateParticles(S);
    updateSkids(S);
    updateZone(S, time);
    updateSafe(S, time);
    actualizarSombrasPlanas();
    updateFx3d(S, time);
    if (sombraSucia) { renderer.shadowMap.needsUpdate = true; set_sombraSucia(false); }
    renderer.info.autoReset = false; renderer.info.reset();   // (para medir el cuadro entero, con todas sus pasadas)
    subirUniformes();
    if (composer) composer.render(); else renderer.render(scene, camera);
  },

  // (depuración) qué hay dibujado a menos de r de (x, z): pieza, color, centro y tamaño
  // (para revisar: las mallas sueltas cerca de (x, z))
  mallasEn(x, z, r) {
    const out = [];
    if (worldRoot) worldRoot.traverse((o) => { if (!o.isMesh || o.isInstancedMesh) return; const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); const c = g.boundingSphere.center.clone().applyMatrix4(o.matrixWorld); if ((c.x - x) ** 2 + (c.z - z) ** 2 < r * r && g.boundingSphere.radius < 400) out.push(o); });
    return out;
  },
  inspeccionar(x, z, r) {
    const out = [], m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), col = new THREE.Color(), v = new THREE.Vector3();
    if (!worldRoot) return out;
    worldRoot.updateMatrixWorld(true);
    worldRoot.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const g = o.geometry, tipo = g.type + (g.parameters ? ':' + JSON.stringify(g.parameters).slice(0, 80) : '');
      if (o.isInstancedMesh) {
        for (let k = 0; k < o.count; k++) {
          o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4); const e = w.elements;
          if ((e[12] - x) ** 2 + (e[14] - z) ** 2 > r * r) continue;
          if (o.instanceColor) o.getColorAt(k, col); else col.copy(o.material.color || col);
          out.push({ tipo, c: col.getHexString(), p: [e[12], e[13], e[14]].map(Math.round), s: [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])].map((q) => +q.toFixed(1)), po: o.material.polygonOffset ? o.material.polygonOffsetUnits : 0, side: o.material.side });
        }
      } else {
        o.getWorldPosition(v);
        if (!g.boundingSphere) g.computeBoundingSphere();
        const c = g.boundingSphere.center.clone().applyMatrix4(o.matrixWorld);
        if ((c.x - x) ** 2 + (c.z - z) ** 2 > (r + g.boundingSphere.radius) ** 2 || g.boundingSphere.radius > 3000) return;
        out.push({ tipo, c: o.material.color ? o.material.color.getHexString() : '', p: [v.x, v.y, v.z].map(Math.round), radio: Math.round(g.boundingSphere.radius), y: (g.computeBoundingBox(), [Math.round(g.boundingBox.min.y + v.y), Math.round(g.boundingBox.max.y + v.y)]), po: o.material.polygonOffset ? o.material.polygonOffsetUnits : 0, ro: o.renderOrder });
      }
    });
    return out;
  },

  // (depuración) cuánto cuesta dibujar un cuadro
  stats() {
    const r = renderer.info.render, m = renderer.info.memory;
    let mallas = 0, inst = 0, instN = 0;
    if (worldRoot) worldRoot.traverse((o) => { if (o.isInstancedMesh) { inst++; instN += o.count; } else if (o.isMesh) mallas++; });
    return { calls: r.calls, tri: r.triangles, geo: m.geometries, tex: m.textures, prog: renderer.info.programs.length, mallas, inst, instN, ao: !!composer, sombra: SOMBRA };
  },

  // (depuración) lo que está dibujado adentro de lo manejable: forma#color @% de la vuelta
  auditar(T) {
    const out = {}, m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), col = new THREE.Color();
    const mira = (x, z, h, tag) => {
      if (h < 10) return;
      const pr = Tracks.projectGlobal(T, x, z);
      const lim = (T.wmax ? T.wmax[pr.seg] : WALL) - 14;
      if (Math.abs(pr.lat) > lim) return;
      const k = tag + ' @' + Math.round((((pr.s - T.cum[T.startIdx]) % T.L + T.L) % T.L) / T.L * 100) + '% lat' + Math.round(pr.lat / 50) * 50;
      out[k] = (out[k] || 0) + 1;
    };
    worldRoot.traverse((o) => {
      if (!o.isMesh || !o.castShadow) return;
      const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
      const gh = g.boundingBox.max.y - g.boundingBox.min.y;
      if (o.isInstancedMesh) {
        for (let k = 0; k < o.count; k++) {
          o.getMatrixAt(k, m4); m4.decompose(p, q, s);
          if (o.instanceColor) o.getColorAt(k, col); else col.copy(o.material.color);
          mira(p.x, p.z, gh * s.y, g.type.replace('Geometry', '') + '#' + col.getHexString());
        }
      } else if (o.matrixAutoUpdate !== false || o.position.lengthSq() > 0) {
        o.updateWorldMatrix(true, false); p.setFromMatrixPosition(o.matrixWorld);
        mira(p.x, p.z, gh, g.type.replace('Geometry', '') + '#' + (o.material.color ? o.material.color.getHexString() : '?'));
      }
    });
    return out;
  },

  // (chequeo) Compara lo que se choca (Tracks.solidos, la misma lista que usa la
  // simulación) con lo que está dibujado, en varios momentos de la carrera:
  //   invisibles: lugares donde hay algo sólido y no se ve nada a la altura del auto
  //   fantasmas:  algo dibujado a la altura del auto, adentro de lo manejable, que no se choca
  // Devuelve { invisibles: {cosa@%: puntos}, fantasmas: {...} }.
  auditarChoques(T, opts) {
    const TR = Tracks, o = Object.assign({ tiempos: 24, paso: 14, alto: [10, 18, 28], margen: 7 }, opts || {});
    const RAIZ = o.root || worldRoot; if (!RAIZ) return null;
    RAIZ.updateMatrixWorld(true);
    const where = (x, z) => { const pr = TR.projectGlobal(T, x, z); return { pr, pct: Math.round((((pr.s - T.cum[T.startIdx]) % T.L + T.L) % T.L) / T.L * 100) }; };
    // lugares donde lo manejable no es la calle común (saltos, agua, puentes
    // levadizos, desvíos, angostos, atajos): ahí no se puede decidir sólo con esto
    const RARO = new Set(['jump', 'water', 'loma', 'levadizo', 'atajo', 'desvio', 'narrow', 'hole', 'hielofino', 'gap']);
    const raros = (T.feats || []).filter((f) => RARO.has(f.t)).map((f) => ({ s0: (f.s0 != null ? f.s0 : f.s) - 160, len: (f.len || 0) + 320 }));
    const zonas = (T.feats || []).filter((f) => f.t === 'zone');
    // (la pared es la de la simulación: en un lugar, la del lugar)
    const limite = (pr) => {
      let lim = T.wmax ? T.wmax[pr.seg] : WALL;
      for (const z of zonas) { const d = TR.spanAt(T, pr.s, z); if (d >= 0) lim = TR.zoneWall(z, d, pr.lat < 0 ? -1 : 1); }   // (la última, como en la simulación)
      return lim;
    };
    const manejable = (pr) => {
      if (Math.abs(pr.lat) > limite(pr) - 14) return false;
      if (TR.elevAt && TR.elevAt(T, pr.s) > 3) return false;
      for (const r of raros) if (TR.spanAt(T, pr.s, r) >= 0) return false;
      return true;
    };
    // lo dibujado: cada instancia / malla con su caja (en su espacio) y su inversa
    const movil = new Map();
    for (const mv of trackRefs.movers || []) for (const ob of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o, ...(mv.vs || []), ...(mv.os || [])]) if (ob) ob.traverse((m) => movil.set(m, mv.f));
    const CEL = 200, celda = (x, z) => Math.floor(x / CEL) + ',' + Math.floor(z / CEL);
    const pies = new Map();             // (las piezas de un mismo decorado comparten su pie: se sacan juntas)
    const juntar = (soloMoviles) => {
      const lista = [], hash = new Map(), m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), v = new THREE.Vector3();
      let malla = null, idx = -1;
      const meter = (mw, bb, tag, f) => {
        const e = mw.elements, sy = Math.hypot(e[4], e[5], e[6]);
        if (sy < 1e-4 || Math.hypot(e[0], e[1], e[2]) < 1e-4) return;          // (sacadas por sinSolapes)
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (let k = 0; k < 8; k++) {
          v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(mw);
          x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
        }
        if (x1 - x0 > 1500 || z1 - z0 > 1500 || y1 - y0 < 4) return;          // (superficies del mundo, o chatas)
        const g0 = hT((x0 + x1) / 2, (z0 + z1) / 2);
        if (y1 < g0 + o.alto[0] || y0 > g0 + o.alto[o.alto.length - 1]) return; // (no está a la altura del auto)
        const it = { m: malla, k: idx, inv: mw.clone().invert(), bb, tag, f, x0, x1, z0, z1, redondo: /(^|\/)(Sphere|Dodecahedron|Icosahedron|Octahedron|Tetrahedron)/.test(tag) ? 2 : /(^|\/)Cylinder/.test(tag) ? 1 : 0 };
        lista.push(it);
        for (let cx = Math.floor(x0 / CEL); cx <= Math.floor(x1 / CEL); cx++) for (let cz = Math.floor(z0 / CEL); cz <= Math.floor(z1 / CEL); cz++) {
          const k = cx + ',' + cz; if (!hash.has(k)) hash.set(k, []); hash.get(k).push(it);
        }
      };
      RAIZ.traverse((m) => {
        // (adorno: va pegado sobre una forma que ya cuenta, como las marcas de la bola)
        if (!m.isMesh || !m.visible || m.userData.esSombra || m.userData.adorno) return;
        const mt = m.material, gt = m.geometry.type;
        if (m.geometry.userData.plano || mt.transparent || mt.blending === THREE.AdditiveBlending || gt === 'PlaneGeometry' || gt === 'CircleGeometry' || gt === 'RingGeometry') return;
        let vis = true; for (let p = m.parent; p; p = p.parent) if (!p.visible) vis = false;
        if (!vis) return;
        const f = movil.get(m) || null;
        if (!!f !== !!soloMoviles) return;
        const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox();
        const col = m.material.color ? m.material.color.getHexString() : '?';
        malla = m;
        if (m.userData.decor && m.userData.pie) { if (!pies.has(m.userData.pie)) pies.set(m.userData.pie, new Set()); pies.get(m.userData.pie).add(m); }
        if (m.isInstancedMesh) {
          for (let k = 0; k < m.count; k++) { idx = k; m.getMatrixAt(k, m4); w.multiplyMatrices(m.matrixWorld, m4); meter(w, g.boundingBox, g.type.replace('Geometry', '') + '#' + (m.instanceColor ? '*' : col), f); }
        } else {
          idx = -1;
          if (!f && m.matrixWorld.equals(new THREE.Matrix4())) return;              // (horneado en el mundo: calles, paredes)
          meter(m.matrixWorld, g.boundingBox, (f ? f.t + '/' : '') + g.type.replace('Geometry', '') + '#' + col, f);
        }
      });
      return { lista, hash };
    };
    const P = new THREE.Vector3();
    const tapa = (D, x, z) => {                       // ¿qué dibujado hay en (x, z) a la altura del auto?
      const c = D.hash.get(celda(x, z)); if (!c) return null;
      const g = hT(x, z);
      for (const it of c) {
        if (x < it.x0 || x > it.x1 || z < it.z0 || z > it.z1) continue;
        for (const h of o.alto) {
          P.set(x, g + h, z).applyMatrix4(it.inv);
          if (!it.bb.containsPoint(P)) continue;
          if (it.redondo) {
            // (redondos: adentro de la esfera / del cilindro, no de su caja)
            const b = it.bb, cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2, cz = (b.min.z + b.max.z) / 2;
            const ex = (P.x - cx) / ((b.max.x - b.min.x) / 2), ey = (P.y - cy) / ((b.max.y - b.min.y) / 2), ez = (P.z - cz) / ((b.max.z - b.min.z) / 2);
            if (ex * ex + ez * ez + (it.redondo === 2 ? ey * ey : 0) > 1) continue;
          }
          return it;
        }
      }
      return null;
    };
    const dentro = (S, x, y, m) => {                  // ¿(x, y) adentro de la forma, agrandada m?
      if (S.k === 'cil') return (x - S.x) ** 2 + (y - S.y) ** 2 < (S.r + m) ** 2;
      if (S.k === 'caja') { const ca = Math.cos(S.a), sa = Math.sin(S.a), dx = x - S.x, dy = y - S.y; return Math.abs(dx * ca + dy * sa) < S.hx + m && Math.abs(-dx * sa + dy * ca) < S.hz + m; }
      const pr = TR.projectGlobal(T, x, y);
      if (S.k === 'isla') { const d = TR.spanAt(T, pr.s, S); return d >= 0 && Math.abs(pr.lat - S.off) < forkHalf(S.fk, d) + m; }
      return TR.spanAt(T, pr.s, { s0: S.s0 - m, len: S.len + 2 * m }) >= 0 && pr.lat > S.la - m && pr.lat < S.lb + m;
    };
    // puntos adentro de una forma (para ver si se ve)
    const puntos = (S) => {
      const out = [], q = o.paso, m = o.margen;
      if (S.k === 'cil') { for (let a = 0; a < 8; a++) out.push([S.x + Math.cos(a * 0.785) * (S.r - m) * 0.7, S.y + Math.sin(a * 0.785) * (S.r - m) * 0.7]); out.push([S.x, S.y]); return out; }
      if (S.k === 'caja') {
        const ca = Math.cos(S.a), sa = Math.sin(S.a);
        for (let u = -S.hx + m; u <= S.hx - m + 0.1; u += q) for (let v = -S.hz + m; v <= S.hz - m + 0.1; v += q) out.push([S.x + u * ca - v * sa, S.y + u * sa + v * ca]);
        return out;
      }
      // (la isla es un cantero con su cordón: se ve aunque sea bajo; lo que se
      // revisa es que lo que tiene arriba quede adentro)
      if (S.k === 'isla') return out;
      // (contra la pared puede quedar un hueco más chico que un auto: no cuenta)
      const sm = S.s0 + S.len / 2, la = Math.max(S.la, -paredEn(T, sm, -1) + 40) + m, lb = Math.min(S.lb, paredEn(T, sm, 1) - 40) - m;
      for (let d = m; d <= S.len - m + 0.1; d += q) { const p = pointAt(T, S.s0 + d); for (let l = la; l <= lb; l += q) out.push([p.x + p.nx * l, p.y + p.ny * l]); }
      return out;
    };
    const res = { invisibles: {}, fantasmas: {}, ej: {}, sacados: 0 };
    // (arreglar: lo chico que se ve sin chocarse se saca; el decorado, entero: tronco y copa)
    const cero = new THREE.Matrix4().makeScale(0, 0, 0), sacado = new Set();
    const sacar = (it) => {
      if (!it.m || it.x1 - it.x0 > 170 || it.z1 - it.z0 > 170 || it.m.userData.decor === 'lamp') return false;
      const clave = it.m.uuid + ':' + it.k;
      if (sacado.has(clave)) return true;
      sacado.add(clave);
      if (it.k < 0) it.m.visible = false;
      else {
        const grupo = it.m.userData.decor && pies.get(it.m.userData.pie);
        for (const mm of grupo || [it.m]) { mm.setMatrixAt(it.k, cero); mm.instanceMatrix.needsUpdate = true; }
      }
      res.sacados++;
      return true;
    };
    const mm4 = new THREE.Matrix4();
    const correr = (it, malos) => {
      if (!it.m) return false;
      const cx = (it.x0 + it.x1) / 2, cz = (it.z0 + it.z1) / 2, pc = TR.projectGlobal(T, cx, cz), sg = pc.lat < 0 ? -1 : 1;
      let D = 0;
      for (const [, , w] of malos) D = Math.max(D, limite(w.pr) - 14 - Math.abs(w.pr.lat));
      D += o.paso;                                     // (lo que no se midió entre punto y punto)
      if (D > 90) return false;                        // (eso no está cruzado: está adentro)
      const dx = pc.nx * sg * D, dz = pc.ny * sg * D, dy = hT(cx + dx, cz + dz) - hT(cx, cz);
      if (it.k < 0) { it.m.position.x += dx; it.m.position.y += dy; it.m.position.z += dz; it.m.updateMatrix(); }
      else {
        const grupo = it.m.userData.decor && pies.get(it.m.userData.pie);
        for (const mm of grupo || [it.m]) {
          mm.getMatrixAt(it.k, mm4); const e = mm4.elements; e[12] += dx; e[13] += dy; e[14] += dz;
          mm.setMatrixAt(it.k, mm4); mm.instanceMatrix.needsUpdate = true;
        }
      }
      res.corridos = (res.corridos || 0) + 1;
      return true;
    };
    const anota = (que, k, x, z, it) => {
      res[que][k] = (res[que][k] || 0) + 1;
      if (!res.ej[k]) { const w = where(x, z); res.ej[k] = { x: Math.round(x), z: Math.round(z), lat: Math.round(w.pr.lat), lim: Math.round(limite(w.pr)), caja: it ? [it.x1 - it.x0, it.z1 - it.z0].map(Math.round) : null }; }
    };
    const chocan = (T.feats || []).filter((f) => TR.CHOCAN.has(f.t));
    const revisar = (D, feats, t, fondo) => {
      const S = []; for (const f of feats) for (const s of TR.solidos(T, f, t)) { s.f = f; S.push(s); }
      // 1) lo sólido tiene que verse
      for (const s of S) for (const [x, y] of puntos(s)) {
        const w = where(x, y); if (!manejable(w.pr)) continue;
        if (!tapa(D, x, y)) {
          const k = s.f.t + (s.f.k ? ':' + s.f.k : '') + ' @' + w.pct + '%';
          anota('invisibles', k, x, y);
          if (!res.ej[k].forma) res.ej[k].forma = { t: +t.toFixed(2), k: s.k, x: Math.round(s.x), y: Math.round(s.y), a: s.a != null ? +s.a.toFixed(2) : null };
        }
      }
      // 2) lo que se ve (a la altura del auto, adentro de lo manejable) tiene que chocarse
      for (const it of D.lista) {
        const q = o.paso;
        // (lejos de la calle: ni se mira)
        const c = TR.projectGlobal(T, (it.x0 + it.x1) / 2, (it.z0 + it.z1) / 2), rr = Math.hypot(it.x1 - it.x0, it.z1 - it.z0) / 2;
        if (Math.abs(c.lat) - rr > (T.wmax ? T.wmax[c.seg] : WALL)) continue;
        let dentroN = 0;
        const malos = [];
        for (let x = it.x0 + q / 2; x < it.x1; x += q) for (let z = it.z0 + q / 2; z < it.z1; z += q) {
          if (tapa({ hash: new Map([[celda(x, z), [it]]]) }, x, z) !== it) continue;
          let ok = false; for (const s of S) if (dentro(s, x, z, o.margen + 4)) { ok = true; break; }
          if (!ok && fondo) for (const s of fondo) if (dentro(s, x, z, o.margen + 4)) { ok = true; break; }
          if (ok) { dentroN++; continue; }
          const w = where(x, z); if (!manejable(w.pr)) { dentroN++; continue; }
          malos.push([x, z, w]);
        }
        if (!malos.length) continue;
        // (se saca sólo si casi todo lo que se ve de eso está en lo manejable sin chocarse:
        // una piedra de un derrumbe que asoma un poco no)
        if (o.arreglar && !it.f && malos.length > dentroN && sacar(it)) continue;
        // (lo que está cruzado sobre la pared, se corre para afuera lo que asoma)
        if (o.arreglar && !it.f && correr(it, malos)) continue;
        for (const [x, z, w] of malos) {
          const k = it.tag + ' @' + w.pct + '% lat' + Math.round(w.pr.lat / 50) * 50;
          anota('fantasmas', k, x, z, it);
          if (it.f && !res.ej[k].t) { res.ej[k].t = +t.toFixed(2); res.ej[k].sol = TR.solidos(T, it.f, t).map((s) => [s.k, Math.round(s.x), Math.round(s.y), s.r]); }
        }
      }
    };
    // lo quieto, una vez; lo que se mueve, en varios momentos
    const estat = juntar(false);
    const movFeats = [...new Set(movil.values())].filter((f) => TR.CHOCAN.has(f.t));
    const quietas = chocan.filter((f) => !movFeats.includes(f));
    revisar(estat, quietas, 0);
    const fondo = []; for (const f of quietas) for (const s of TR.solidos(T, f, 0)) fondo.push(s);
    const ciclo = 30;
    for (let i = 0; i < o.tiempos && movFeats.length; i++) {
      const t = 0.5 + (ciclo * i) / o.tiempos + 0.137 * i;
      updateMovers(t, t); RAIZ.updateMatrixWorld(true);
      const D = juntar(true);
      res.dbg = (res.dbg || 0) + D.lista.length;
      revisar(D, movFeats, t, fondo);
    }
    return res;
  },

  // mundo 2D -> pantalla (px CSS). Devuelve [x, y, visible]
  project(x, y, h) {
    pv.set(x, (h || 0) + hT(x, y), y).project(camera);
    return [(pv.x * 0.5 + 0.5) * cssW, (-pv.y * 0.5 + 0.5) * cssH, pv.z < 1];
  },

  // (para depurar: qué hay en ese punto de la pantalla)
  pick(px, py) {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px / cssW) * 2 - 1, -(py / cssH) * 2 + 1), camera);
    return rc.intersectObjects(worldRoot ? [worldRoot] : [], true).slice(0, 4).map((h) => ({
      tipo: h.object.type, color: h.object.material && h.object.material.color ? '#' + h.object.material.color.getHexString() : null,
      y: Math.round(h.point.y * 10) / 10, x: Math.round(h.point.x), z: Math.round(h.point.z), hT: Math.round(hT(h.point.x, h.point.z) * 10) / 10,
      verts: h.object.geometry && h.object.geometry.attributes.position ? h.object.geometry.attributes.position.count : 0,
    }));
  },

  // px CSS por unidad de mundo cerca de ese punto
  scaleAt(x, y) {
    const a = this.project(x, y, 0), b = this.project(x, y, 120);
    return Math.abs(a[1] - b[1]) / 120;
  },
};

window.R3D = R3D;
window.dispatchEvent(new Event('r3d-ready'));

// (las variables de este módulo que otros módulos cambian)
export function set_skidGeo(v) { return (skidGeo = v); }
export function set_skidMesh(v) { return (skidMesh = v); }
