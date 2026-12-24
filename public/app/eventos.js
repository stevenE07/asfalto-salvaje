// Lo que pasa en el juego (eventos del servidor): efectos, sonidos, música y avisos.

import SFX from '../sfx.js';
import { COLORS, F, VIEW_H, VIEW_W, WAVE_R } from '/shared/common.js';
import { S, TAU, clamp, pick, rand } from './base.js';
import { time0 } from './controles.js';

// ------------------------------------------------------------------ efectos
function part(o) { if (S.parts.length < 1400) S.parts.push(o); }
// Una explosión en 3D: la bola de fuego, el destello, el humo, la onda y la
// mancha los dibuja el render (S.fx3d); acá van las lenguas de fuego que
// suben, las chispas y los pedazos que vuelan y rebotan.
const FX_HEX = { turbo: 'ff8a1a', missile: 'ff4a3a', mine: 'ff3a3a', oil: 'ffb347', shield: '5fe8ff', barrier: 'ff4d4d', smoke: 'c8c8d0', chain: 'd6dde6', magnet: 'b98cff', bumper: 'ff5ca7', hielo: '9adcff', grapple: 'ffd34d', anti: '9a5cf6' };
// efecto 3D de otro tipo (teletransporte, uso de un poder, agua, vapor, polvo)
function fx3(k, x, y, extra) {
  (S.fx3d || (S.fx3d = [])).push(Object.assign({ k, x, y, t: 0, seed: Math.random() * TAU }, extra));
  if (S.fx3d.length > 30) S.fx3d.shift();
}
export function explosion(x, y, color, big) {
  (S.fx3d || (S.fx3d = [])).push({ x, y, big: !!big, t: 0, seed: Math.random() * TAU });
  if (S.fx3d.length > 30) S.fx3d.shift();
  const n = big ? 30 : 16;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = rand(40, big ? 300 : 200);
    part({ k: 'fire', x, y, z: rand(10, 40), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: rand(60, big ? 320 : 220), g: 120, dragZ: 2, life: rand(0.35, 0.75), max: 0.75, size: rand(12, big ? 30 : 22), drag: 3 });
  }
  for (let i = 0; i < (big ? 26 : 12); i++) {
    const a = Math.random() * TAU, sp = rand(150, 480);
    part({ k: 'spark', x, y, z: 20, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: rand(100, 420), g: 900, life: rand(0.4, 0.9), max: 0.9, size: 3, drag: 1.5, color: '#ffd27a' });
  }
  for (let i = 0; i < n * 0.6; i++) {
    const a = Math.random() * TAU, sp = rand(30, 140);
    part({ k: 'smoke', x, y, z: rand(10, 50), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: rand(40, 120), dragZ: 0.8, life: rand(1, 1.9), max: 1.9, size: rand(16, 32), drag: 1.5, grow: 34 });
  }
  // pedazos: del color del auto si fue un auto, si no chapa y tierra
  for (let i = 0; i < (big ? 18 : 7); i++) {
    const a = Math.random() * TAU, sp = rand(120, big ? 420 : 260);
    part({ k: 'debris', x, y, z: 15, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: rand(180, big ? 560 : 380), g: 1100, life: rand(1.1, 2), max: 2, size: rand(5, big ? 12 : 8), drag: 0.6, color: big && i % 3 ? color : null, k2: i % 3 ? null : 'brasa', rot: Math.random() * TAU, vr: rand(-14, 14) });
  }
}
function sparks(x, y, n, color) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = rand(120, 420);
    part({ k: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.15, 0.4), max: 0.4, size: 3, drag: 4, color: color || '#ffd75a' });
  }
}
function addToast(text, color) { S.toasts.push({ text, color, t: 2.8 }); if (S.toasts.length > 4) S.toasts.shift(); }

export function handleEvent(e) {
  switch (e.e) {
    case 'boom': explosion(e.x, e.y, null, false); SFX.boom(); S.shake = Math.max(S.shake, 0.25); break;
    case 'elim':
      // (el que se cayó y ya reventó contra el piso: la explosión ya se vio)
      if (S.estrellados && S.estrellados.has(e.id)) { S.estrellados.delete(e.id); SFX.elim(); break; }
      explosion(e.x, e.y, e.c, true); SFX.bigBoom(); SFX.elim(); S.shake = Math.max(S.shake, 0.6);
      break;
    case 'spk': sparks(e.x, e.y, e.n, e.c); break;
    case 'lava': SFX.erupt(); SFX.bigBoom(); S.shake = Math.max(S.shake, 0.7); break;   // ¡revienta el volcán!
    case 'quema':
      // se lo tragó la lava: una columna de fuego donde estaba
      for (let i = 0; i < 30; i++) part({ k: 'fire', x: e.x + rand(-30, 30), y: e.y + rand(-30, 30), vx: rand(-60, 60), vy: rand(-60, 60), life: rand(0.6, 1.3), max: 1.3, size: rand(20, 40), drag: 1 });
      fx3('columna', e.x, e.y, { k2: 'fuego' });
      break;
    case 'thud': SFX.thud(e.v); if (e.v > 300) S.shake = Math.max(S.shake, e.v / 3000); break;
    case 'bump': SFX.bump(e.v); break;
    case 'pick':
      SFX.pickup();
      fx3('chispa', e.x, e.y, { k2: 'pick' });
      for (let i = 0; i < 10; i++) part({ k: 'spark', x: e.x, y: e.y, vx: rand(-260, 260), vy: rand(-260, 260), life: 0.4, max: 0.4, size: 3, drag: 3, color: pick(['#ffd34d', '#ff7a1a', '#ffffff']) });
      break;
    case 'hielo': {
      // la bola revienta: un anillo de escarcha que se abre, esquirlas y neblina helada
      S.waves.push({ x: e.x, y: e.y, r: 20, max: e.r || 175, life: 0.4, hielo: true }); SFX.block(); S.shake = Math.max(S.shake, 0.3);
      sparks(e.x, e.y, 26, '#bfefff');
      fx3('chispa', e.x, e.y, { k2: 'block', big: true });
      for (let i = 0; i < 34; i++) {
        const an = (i / 34) * TAU + Math.random() * 0.2, v = (e.r || 175) / 0.5;
        part({ k: 'smoke', x: e.x + Math.cos(an) * 20, y: e.y + Math.sin(an) * 20, z: 6, vx: Math.cos(an) * v * rand(0.6, 1), vy: Math.sin(an) * v * rand(0.6, 1), vz: rand(10, 50), dragZ: 2, life: rand(0.8, 1.4), max: 1.4, size: rand(14, 24), grow: 26, drag: 2.4, light: true, dust: '#d8f2ff' });
      }
      break;
    }
    case 'wave': {
      S.waves.push({ x: e.x, y: e.y, r: 20, max: e.mina ? 230 : WAVE_R, life: 0.45 }); SFX.wave(); S.shake = Math.max(S.shake, e.mina ? 0.6 : 0.35);
      // la onda levanta polvo a su paso
      const v = WAVE_R / 0.45;
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU + Math.random() * 0.1;
        part({ k: 'smoke', x: e.x + Math.cos(a) * 30, y: e.y + Math.sin(a) * 30, z: 6, vx: Math.cos(a) * v * rand(0.85, 1), vy: Math.sin(a) * v * rand(0.85, 1), vz: rand(20, 90), dragZ: 2, life: rand(0.5, 0.9), max: 0.9, size: rand(10, 18), grow: 30, drag: 2.6, light: true });
      }
      break;
    }
    case 'block': sparks(e.x, e.y, 16, '#7ff3ff'); fx3('chispa', e.x, e.y, { k2: 'block', big: true }); SFX.block(); break;
    case 'usa':
      // alguien usó un poder: estallido de luz de su color donde está
      fx3('chispa', e.x, e.y, { k2: e.k });
      for (let i = 0; i < 12; i++) {
        const an = Math.random() * TAU;
        part({ k: 'spark', x: e.x, y: e.y, z: 10, vx: Math.cos(an) * rand(80, 260), vy: Math.sin(an) * rand(80, 260), vz: rand(80, 260), g: 600, life: rand(0.3, 0.6), max: 0.6, size: 3.5, drag: 2.5, color: '#' + (FX_HEX[e.k] || 'ffffff') });
      }
      break;
    case 'jump': SFX.jump(); break;
    case 'goal': {
      SFX.goal(); S.shake = Math.max(S.shake, 0.5);
      const col = window.Common.TEAMS[e.t].hex;
      for (let i = 0; i < 50; i++) part({ k: 'confetti', x: e.x + rand(-200, 200), y: e.y + rand(-300, 300), vx: rand(-200, 200), vy: rand(-200, 200), life: rand(1, 2), max: 2, size: rand(6, 11), drag: 1.5, color: i % 2 ? col : '#ffffff', rot: Math.random() * TAU, vr: rand(-8, 8) });
      break;
    }
    case 'kick': SFX.kick(); break;
    case 'swap':
      // teletransporte: una columna de luz en cada lugar, anillos que se cierran,
      // un arco de luz que los une y chispas que suben como polvo de estrellas
      fx3('tele', e.ax, e.ay, { x2: e.bx, y2: e.by });
      fx3('tele', e.bx, e.by);
      S.shake = Math.max(S.shake, 0.25);
      for (const [x, y] of [[e.ax, e.ay], [e.bx, e.by]]) {
        for (let i = 0; i < 26; i++) {
          const an = Math.random() * TAU, r = rand(10, 50);
          part({ k: 'spark', x: x + Math.cos(an) * r, y: y + Math.sin(an) * r, z: rand(0, 30), vx: Math.cos(an) * rand(20, 90), vy: Math.sin(an) * rand(20, 90), vz: rand(120, 380), dragZ: 1.5, life: rand(0.5, 1), max: 1, size: rand(3, 6), drag: 2, color: pick(['#b98cff', '#ffffff', '#3ff0ff']) });
        }
      }
      break;
    case 'boing':
      SFX.boing();
      fx3('chispa', e.x, e.y, { k2: 'boing' });
      for (let i = 0; i < 12; i++) part({ k: 'spark', x: e.x, y: e.y, vx: rand(-260, 260), vy: rand(-260, 260), life: 0.35, max: 0.35, size: 4, drag: 3, color: '#ff5ca7' });
      break;
    case 'geiser':
      // el chorro de vapor del sumo: una columna blanca que sale para todos lados
      SFX.erupt(); S.shake = Math.max(S.shake, 0.3);
      fx3('columna', e.x, e.y, { k2: 'vapor' });
      for (let i = 0; i < 34; i++) {
        const a = Math.random() * TAU, sp = rand(80, 420);
        part({ k: 'smoke', x: e.x + rand(-25, 25), y: e.y + rand(-25, 25), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.7, 1.4), max: 1.4, size: rand(20, 40), grow: 50, drag: 2.5, light: true });
      }
      for (let i = 0; i < 14; i++) part({ k: 'spark', x: e.x, y: e.y, vx: rand(-380, 380), vy: rand(-380, 380), life: 0.4, max: 0.4, size: 3, drag: 3, color: '#ffb347' });
      break;
    case 'land':
      SFX.land();
      fx3('polvo', e.x, e.y);
      for (let i = 0; i < 9; i++) part({ k: 'smoke', x: e.x + rand(-16, 16), y: e.y + rand(-16, 16), vx: rand(-90, 90), vy: rand(-90, 90), life: 0.45, max: 0.45, size: 9, grow: 26, drag: 2, light: true });
      break;
    case 'splash': {
      // k: 0 vacío, 1 agua, 2 lava, 3 barro o arena
      SFX[e.k ? 'splash' : 'fall']();
      S.shake = Math.max(S.shake, 0.3);
      const gota = e.k === 1 || e.k === 2;
      if (gota) fx3('agua', e.x, e.y, { k2: e.k === 2 ? 'lava' : 'agua' });
      else if (e.k === 3) fx3('polvo', e.x, e.y, { big: true, c: 0x7a5532 });
      const color = ['#3a3242', '#8fd7ff', '#ffb03a', '#7a5532'][e.k] || '#3a3242';
      for (let i = 0; i < 22; i++) {
        const an = Math.random() * TAU, sp = rand(40, 260);
        part({ k: gota ? 'spark' : 'smoke', x: e.x, y: e.y, vx: Math.cos(an) * sp, vy: Math.sin(an) * sp, life: rand(0.3, 0.8), max: 0.8, size: gota ? 4 : 14, grow: gota ? 0 : 20, drag: 2, color, dust: e.k === 3 ? color : undefined });
      }
      break;
    }
    case 'apick':
      SFX.apick();
      fx3('chispa', e.x, e.y, { k2: 'apick' });
      for (let i = 0; i < 10; i++) part({ k: 'spark', x: e.x, y: e.y, vx: rand(-260, 260), vy: rand(-260, 260), life: 0.4, max: 0.4, size: 3, drag: 3, color: pick(['#b98cff', '#6f3bd6', '#ffffff']) });
      break;
    case 'anti':
      sparks(e.x, e.y, 18, '#b98cff');
      fx3('chispa', e.x, e.y, { k2: 'anti', big: true });
      if (e.id === S.me.id) S.shake = Math.max(S.shake, 0.3);
      break;
    case 'sfx': if (typeof SFX[e.s] === 'function') SFX[e.s](); break;
    case 'count': SFX.count(e.n); break;
    case 'toast': addToast(e.text, e.c); break;
    case 'vib': if (e.id === S.me.id && navigator.vibrate) try { navigator.vibrate(e.p); } catch {} break;
    case 'confetti':
      for (let i = 0; i < 160; i++) {
        const vw = VIEW_W * S.cam.zoom, vh = VIEW_H * S.cam.zoom;
        part({ k: 'confetti', x: S.cam.x + rand(-vw / 2, vw / 2), y: S.cam.y - vh / 2 - rand(0, 400), vx: rand(-60, 60), vy: rand(150, 380), life: rand(3, 5), max: 5, size: rand(6, 12), drag: 0.2, color: pick(COLORS).hex, rot: Math.random() * TAU, vr: rand(-8, 8) });
      }
      break;
  }
}

// efectos continuos generados a partir del estado interpolado
export function localEffects(dt) {
  const W = S.world;
  for (const v of S.cars.values()) {
    if (!v.alive) { v.rear = null; continue; }
    const fx = Math.cos(v.a), fy = Math.sin(v.a), rx = -fy, ry = fx;
    const dx = v.x - v.px, dy = v.y - v.py;
    v.speed = dt > 0 ? Math.hypot(dx, dy) / dt : 0;
    v.px = v.x; v.py = v.y;
    const rxp = v.x - fx * 17, ryp = v.y - fy * 17;
    const wl = { x: rxp + rx * 11, y: ryp + ry * 11 }, wr = { x: rxp - rx * 11, y: ryp - ry * 11 };
    if (v.f & F.SKID && v.rear && v.speed > 30) {
      S.skids.push([v.rear[0].x, v.rear[0].y, wl.x, wl.y], [v.rear[1].x, v.rear[1].y, wr.x, wr.y]);
      if (Math.random() < 0.3) part({ k: 'smoke', x: rxp, y: ryp, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.6, max: 0.6, size: 10, grow: 26, drag: 1, light: true });
    }
    v.rear = [wl, wr];
    // rebufo: rayitas de aire que pasan por los costados
    // motor ahogado: tose humo negro por el escape
    if (v.f & F.CHOKE && Math.random() < 0.35) part({ k: 'smoke', x: v.x - fx * 26, y: v.y - fy * 26, vx: -fx * 60 + rand(-20, 20), vy: -fy * 60 + rand(-20, 20), life: 0.9, max: 0.9, size: 9, grow: 30, drag: 1, dust: '#2a2a26' });
    // controles al revés: chispitas violetas que giran alrededor
    if (v.f & F.INV && Math.random() < 0.4) { const an = time0() * 6 + Math.random() * TAU; part({ k: 'spark', x: v.x + Math.cos(an) * 30, y: v.y + Math.sin(an) * 30, vx: -Math.sin(an) * 120, vy: Math.cos(an) * 120, life: 0.35, max: 0.35, size: 3, drag: 1, color: '#c9a2ff' }); }
    if (v.f & F.DRAFT && Math.random() < 0.5) for (const sg of [-1, 1]) part({ k: 'smoke', x: v.x + rx * sg * 20 + fx * 20, y: v.y + ry * sg * 20 + fy * 20, vx: -fx * 380, vy: -fy * 380, life: 0.25, max: 0.25, size: 3, grow: 2, drag: 0, light: true });
    if (v.f & F.TURBO) for (let i = 0; i < 2; i++) part({ k: 'fire', x: v.x - fx * 26 + rand(-5, 5), y: v.y - fy * 26 + rand(-5, 5), vx: -fx * 220 + rand(-40, 40), vy: -fy * 220 + rand(-40, 40), life: 0.25, max: 0.3, size: rand(8, 14), drag: 2 });
    if (v.f & F.OFFROAD && v.speed > 150 && Math.random() < 0.25 && W && !W.arena) part({ k: 'smoke', x: rxp, y: ryp, vx: -fx * 40, vy: -fy * 40, life: 0.5, max: 0.5, size: 8, grow: 20, drag: 1, dust: W.map.theme.runoff });
  }
  if (S.skids.length > 900) S.skids.splice(0, S.skids.length - 900);
  for (const m of S.missiles) if (Math.random() < 0.8) part({ k: 'smoke', x: m.x - Math.cos(m.a) * 14, y: m.y - Math.sin(m.a) * 14, vx: rand(-15, 15), vy: rand(-15, 15), life: 0.5, max: 0.5, size: 6, grow: 18, drag: 1, light: true });
  for (let i = S.parts.length - 1; i >= 0; i--) {
    const p = S.parts[i];
    p.life -= dt;
    if (p.life <= 0) { S.parts.splice(i, 1); continue; }
    const k = Math.exp(-(p.drag || 0) * dt);
    p.vx *= k; p.vy *= k; p.x += p.vx * dt; p.y += p.vy * dt;
    // altura: suben, caen con gravedad y rebotan en el piso
    if (p.vz != null) {
      p.vz -= (p.g || 0) * dt;
      if (p.dragZ) p.vz *= Math.exp(-p.dragZ * dt);
      p.z += p.vz * dt;
      if (p.z < 0) { p.z = 0; p.vz *= -0.35; p.vx *= 0.55; p.vy *= 0.55; if (p.vr) p.vr *= 0.5; }
    }
    if (p.grow) p.size += p.grow * dt;
    if (p.vr) p.rot += p.vr * dt;
  }
  if (S.fx3d) for (let i = S.fx3d.length - 1; i >= 0; i--) { S.fx3d[i].t += dt; if (S.fx3d[i].t > (S.fx3d[i].k ? 2 : 7)) S.fx3d.splice(i, 1); }
  for (let i = S.waves.length - 1; i >= 0; i--) { const w = S.waves[i]; w.life -= dt; w.r += (w.max / 0.45) * dt; if (w.life <= 0) S.waves.splice(i, 1); }
  for (let i = S.toasts.length - 1; i >= 0; i--) { S.toasts[i].t -= dt; if (S.toasts[i].t <= 0) S.toasts.splice(i, 1); }
  S.shake = Math.max(0, S.shake - dt * 1.6);
}

// ------------------------------------------------------------------ cámara
// Papa caliente: la bomba hace tic-tac, cada vez más rápido y más agudo
// hasta que explota (los segundos que le quedan los manda el servidor)
export function bombaTicTac(dt) {
  const W = S.world, gs = S.gs;
  if (!W || W.game !== 'papa' || W.phase !== 'race' || !gs || !gs.h || gs.ht == null) { S.ticT = 0; return; }
  S.ticT = (S.ticT || 0) - dt;
  S.ticFlash = Math.max(0, (S.ticFlash || 0) - dt * 9);
  if (S.ticT > 0) return;
  S.ticFlash = 1;
  const queda = Math.max(0, gs.ht);
  const k = clamp(1 - queda / 12, 0, 1);
  S.ticAlt = !S.ticAlt;
  SFX.bombTick(k, S.ticAlt);
  S.ticT = clamp(0.07 + queda * 0.09, 0.07, 1);       // 10 s: un tic por segundo; al final, una ráfaga
  if (queda < 3) S.shake = Math.max(S.shake, 0.04 * (3 - queda));
}

// Qué música va: tranquila en el menú y entre rondas, a fondo en las
// carreras y batallas, juguetona en los minijuegos; nada en el podio final
export function elegirMusica() {
  const m = S.meta, W = S.world;
  let tema = 'menu';
  if (m && m.phase === 'matchover') tema = null;
  else if (W && (W.phase === 'race' || W.phase === 'intro')) tema = W.game === 'race' ? W.map.music || W.map.themeKey || 'race' : W.game === 'battle' ? 'race' : 'mini';   // cada pista con su tema
  SFX.music(tema);
}

// La caldera del volcán: humo y chispazos que salen de las grietas, cada
// vez más a medida que se acaba la cuenta; con la lava, fuego por todos lados
// menos arriba de las plataformas.
export function refugioFx(dt) {
  const W = S.world, rf = S.gs && S.gs.rf;
  if (!W || W.game !== 'refugio' || !rf || W.phase !== 'race') return;
  const A = W.map, [est, dec, T, , zonas, lava] = rf;
  const fuera = (x, y) => !zonas.some(([zx, zy, zr]) => Math.hypot(x - zx, y - zy) < zr + 10);
  const apuro = est === 1 && T ? 1 - dec / 10 / T : 0;
  // humo de las grietas: poco al principio, mucho al final de la cuenta
  const humo = (est === 1 ? 6 + 40 * apuro * apuro : est === 0 ? 10 : 0) * dt;
  for (let i = 0; i < Math.floor(humo) + (Math.random() < humo % 1 ? 1 : 0); i++) {
    const x = rand(60, A.w - 60), y = rand(60, A.h - 60);
    if (!fuera(x, y)) continue;
    part({ k: 'smoke', x, y, vx: rand(-15, 15), vy: rand(-15, 15), life: rand(1, 2), max: 2, size: rand(16, 30), drag: 0.5, grow: 25, light: est === 0 });
    if (est === 1 && Math.random() < apuro) part({ k: 'fire', x, y, vx: rand(-30, 30), vy: rand(-30, 30), life: rand(0.3, 0.6), max: 0.6, size: rand(10, 18), drag: 2 });
  }
  // últimos segundos: el piso tiembla cada vez más
  if (est === 1 && dec <= 30) S.shake = Math.max(S.shake, 0.06 + 0.1 * (1 - dec / 30));
  // lava: llamaradas y burbujas por todo el piso
  if (est === 2 && lava) {
    const n = 70 * dt;
    for (let i = 0; i < Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); i++) {
      const x = rand(30, A.w - 30), y = rand(30, A.h - 30);
      if (!fuera(x, y)) continue;
      part({ k: 'fire', x, y, vx: rand(-40, 40), vy: rand(-40, 40), life: rand(0.4, 0.9), max: 0.9, size: rand(14, 30), drag: 1.5 });
      if (Math.random() < 0.25) part({ k: 'spark', x, y, vx: rand(-200, 200), vy: rand(-200, 200), life: 0.4, max: 0.4, size: 3, drag: 3, color: '#ffcf4a' });
    }
    // el borde de cada plataforma se desarma: chispas y pedazos que caen
    for (const [zx, zy, zr] of zonas) if (Math.random() < 14 * dt) {
      const a = Math.random() * TAU;
      sparks(zx + Math.cos(a) * zr, zy + Math.sin(a) * zr, 3, '#ffb030');
    }
  }
}
