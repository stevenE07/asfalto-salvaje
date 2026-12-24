// La red: la sesión, la conexión con el servidor, los mensajes y las instantáneas
// (que se interpolan para dibujar).

import SFX from '../sfx.js';
import { ANTI_LIST, COLORS, F, ITEM_LIST, PHASES } from '/shared/common.js';
import { $, ARENAS, INTERP, S, TRACKS, angLerp, clamp, lerp } from './base.js';
import { genDecor } from './camara.js';
import { handleEvent } from './eventos.js';
import { requestWakeLock, updateScreens } from './pantallas.js';

export let sess = {};
export const saveSess = () => { try { localStorage.setItem('as_sess', JSON.stringify(sess)); } catch {} };

// ------------------------------------------------------------------ red
export const net = {
  ws: null, retry: 0, queue: [],
  send(m) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
    else if (m.t === 'create' || m.t === 'join') this.queue = [m];
  },
  connect() {
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      $('netStatus').classList.add('hidden');
      if (S.me.code && sess.code === S.me.code) {
        this.send({ t: 'join', code: sess.code, token: sess.token, name: sess.name, tv: sess.tv });
      } else if (this.queue.length) {
        this.queue.forEach((m) => this.send(m)); this.queue = [];
      }
    };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } onNet(m); };
    ws.onclose = () => {
      if (S.me.code) { $('netStatus').textContent = 'Reconectando…'; $('netStatus').classList.remove('hidden'); }
      setTimeout(() => this.connect(), Math.min(4000, 400 + this.retry++ * 500));
    };
  },
};

function onNet(m) {
  switch (m.t) {
    case 'joined':
      S.me = { id: m.id, tv: m.tv, code: m.code };
      sess.code = m.code; sess.token = m.token; sess.tv = m.tv; saveSess();
      S.off = null; S.snaps = [];
      history.replaceState(null, '', `?r=${m.code}`);
      $('home').classList.add('hidden');
      $('homeErr').textContent = '';
      requestWakeLock();
      break;
    case 'error':
      if (m.bad) { sess.code = null; sess.token = null; saveSess(); }
      leaveToHome(m.msg);
      break;
    case 'closed':
      sess.code = null; sess.token = null; saveSess();
      leaveToHome(m.reason);
      break;
    case 'st': onMeta(m); break;
    case 's': onSnap(m); break;
    case 'ev': m.e.forEach(handleEvent); break;
    case 'pong': S.ping = Math.round(performance.now() - m.c); break;
  }
}

export function leaveToHome(err) {
  S.me = { id: null, tv: false, code: null };
  S.meta = null; S.world = null; S.snaps = []; S.cars.clear();
  history.replaceState(null, '', location.pathname);
  ['lobby', 'roundOver', 'matchOver', 'controls', 'statusPill', 'rotateHint', 'btnQuit', 'btnEnd'].forEach((id) => $(id).classList.add('hidden'));
  $('home').classList.remove('hidden');
  $('homeErr').textContent = err || '';
  document.body.classList.remove('ingame');
}

// ------------------------------------------------------------------ meta
export function player(id) { return S.meta ? S.meta.players.find((p) => p.id === id) : null; }
export function canCmd() { return !!S.meta && (S.me.tv || S.meta.vip === S.me.id); }

function onMeta(m) {
  const prev = S.meta;
  S.meta = m;
  if (m.world && (!S.world || S.world.id !== m.world.id)) buildWorld(m.world);
  if (!m.world) { S.world = null; S.snaps = []; S.cars.clear(); }
  if (prev && prev.players.length < m.players.length && m.phase === 'lobby') SFX.join();
  updateScreens(prev);
}

function buildWorld(w) {
  const map = w.kind === 'arena' ? ARENAS[w.idx] : TRACKS[w.idx];
  S.world = {
    id: w.id, kind: w.kind, idx: w.idx, map, arena: w.kind === 'arena', game: w.game || (w.kind === 'arena' ? 'battle' : 'race'),
    // en el fútbol, de qué equipo es cada auto (por id)
    teams: w.teams ? new Map(w.cars.map((id, k) => [id, w.teams[k]])) : null, carOrder: w.cars,
    s0: w.kind === 'track' ? map.cum[map.startIdx] : 0,
    decor: w.kind === 'track' ? genDecor(map, w.idx) : null,
    boxes: w.boxes.map(([x, y], i) => ({ x, y, active: true, ph: i * 1.7 })),
    abox: (w.abox || []).map(([x, y], i) => ({ x, y, active: true, ph: i * 1.3 })),
    time: 0,
  };
  S.snaps = S.snaps.filter((s) => s.w === w.id);
  S.cars.clear(); S.parts = []; S.skids = []; S.waves = []; S.missiles = []; S.hielos = []; S.mines = []; S.oils = []; S.hooks = [];
  S.barriers = []; S.smokes = []; S.bombs = [];
  S.camInit = false; S.camZoomInit = false;
}
export const urlCode = (new URLSearchParams(location.search).get('r') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

// ------------------------------------------------------------------ controles
export function sendInput() { net.send({ t: 'in', l: S.input.l, r: S.input.r, b: S.input.b }); }
export function fire() { net.send({ t: 'fire' }); if (navigator.vibrate) try { navigator.vibrate(18); } catch {} }
export function fireAnti() { net.send({ t: 'fire2' }); if (navigator.vibrate) try { navigator.vibrate(18); } catch {} }

// ------------------------------------------------------------------ instantáneas
function onSnap(s) {
  s.recv = performance.now() / 1000;
  const off = s.recv - s.k;
  if (S.off == null || off < S.off) S.off = off; else S.off += (off - S.off) * 0.003;
  // cuánto se atrasan las instantáneas (el pico reciente, que se olvida de a poco):
  // el colchón para interpolar alcanza para eso y no más
  const tarde = off - S.off;
  S.tarde = Math.max(tarde, (S.tarde == null ? 0.05 : S.tarde) * 0.985);
  S.snaps.push(s);
  if (S.snaps.length > 90) S.snaps.splice(0, S.snaps.length - 90);
}

// Tu auto se ve con el mismo colchón que los demás (si se dibujaba adelantado,
// temblaba con cada corrección y en un choque parecía atravesar al otro, que se
// ve en el pasado). Lo único inmediato: las ruedas doblan apenas apretás.
function alDia() {
  const v = S.me.id && S.cars.get(S.me.id);
  if (!v || !v.alive) return;
  const quiere = (S.input.r ? 1 : 0) - (S.input.l ? 1 : 0);
  if (quiere) v.steer = quiere * Math.max(Math.abs(v.steer), 0.2);   // (lo que gira un toque: ver fisica.js)
}
// Interpola el estado del mundo para el instante de render
export function sampleWorld(now) {
  const W = S.world;
  if (!W) return;
  const arr = S.snaps.filter((s) => s.w === W.id);
  if (!arr.length) return;
  // colchón: un intervalo entre instantáneas más el atraso que se viene viendo
  // (con buena conexión ~50 ms en vez de 100; si la red se pone irregular, crece
  // hasta INTERP). Se mueve despacio para que el tiempo no pegue saltos.
  // (con 60 instantáneas por segundo, el intervalo es de 17 ms)
  const meta = clamp(0.017 + (S.tarde || 0) + 0.015, 0.035, INTERP);
  S.interp = S.interp == null ? INTERP : S.interp + (meta - S.interp) * (meta > S.interp ? 0.08 : 0.01);
  const rk = now / 1000 - S.off - S.interp;
  let i = arr.length - 1;
  while (i > 0 && arr[i].k > rk) i--;
  const a = arr[i], b = arr[Math.min(i + 1, arr.length - 1)];
  const t = b === a ? 0 : clamp((rk - a.k) / (b.k - a.k), 0, 1);
  // eventos de todo lo que ya pasó
  for (const s of arr) { if (s.k > rk && s !== arr[0]) break; if (!s.done) { s.done = true; s.e.forEach(handleEvent); } }
  // descarta lo viejo
  const keepFrom = S.snaps.indexOf(a);
  if (keepFrom > 2) S.snaps.splice(0, keepFrom - 1);
  S.snap = t > 0.5 ? b : a;
  const cur = S.snap;
  W.phase = PHASES[cur.ph]; W.pt = lerp(a.pt, b.pt, t); W.rt = lerp(a.rt, b.rt, t);
  W.shrink = lerp(a.sh, b.sh, t); W.safeR = lerp(a.sr || b.sr, b.sr, t); W.sdOn = !!cur.sd; W.over = !!cur.ov;
  W.time = rk;
  if (a.cam && b.cam) { W.camX = lerp(a.cam[0], b.cam[0], t); W.camY = lerp(a.cam[1], b.cam[1], t); }
  // autos
  const bMap = new Map(b.c.map((c) => [c[0], c]));
  const seen = new Set();
  for (const ca of a.c) {
    const cb = bMap.get(ca[0]) || ca;
    const id = ca[0];
    seen.add(id);
    let v = S.cars.get(id);
    const p = player(id);
    if (!v) { v = { id, rear: null, px: ca[1], py: ca[2], speed: 0 }; S.cars.set(id, v); }
    v.x = lerp(ca[1], cb[1], t); v.y = lerp(ca[2], cb[2], t);
    v.a = angLerp(ca[3], cb[3], t); v.steer = lerp(ca[4], cb[4], t);
    const src = t > 0.5 ? cb : ca;
    v.f = src[5]; v.hp = src[6]; v.item = ITEM_LIST[cb[7]] || null; v.anti = ANTI_LIST[cb[8]] || null;
    v.z = lerp(ca[9] || 0, cb[9] || 0, t);
    v.alive = !!(v.f & F.ALIVE);
    v.color = p ? COLORS[p.color] : COLORS[0];
    v.name = p ? p.name : '?';
    v.isBot = p ? p.kind === 'bot' : false;
  }
  for (const id of [...S.cars.keys()]) if (!seen.has(id)) S.cars.delete(id);
  alDia();
  // misiles
  const mb = new Map(b.m.map((m) => [m[0], m]));
  S.missiles = a.m.map((ma) => { const m2 = mb.get(ma[0]) || ma; return { id: ma[0], x: lerp(ma[1], m2[1], t), y: lerp(ma[2], m2[2], t), a: angLerp(ma[3], m2[3], t), z: lerp(ma[4] || 0, m2[4] || 0, t) }; });
  // las bolas de hielo (age: para que el render las haga girar y titilar)
  const hb = new Map((b.hi || []).map((m) => [m[0], m]));
  S.hielos = (a.hi || []).map((ma) => { const m2 = hb.get(ma[0]) || ma; return { id: ma[0], x: lerp(ma[1], m2[1], t), y: lerp(ma[2], m2[2], t), z: lerp(ma[3] || 0, m2[3] || 0, t), age: lerp(ma[4] || 0, m2[4] || 0, t) }; });
  S.mines = cur.n.map(([id, x, y, fast, z]) => ({ id, x, y, fast, z: z || 0 }));
  S.oils = cur.o.map(([id, x, y, life, z]) => ({ id, x, y, life, r: 48, z: z || 0 }));
  S.barriers = (cur.br || []).map(([id, x, y, a, life, z]) => ({ id, x, y, a, life, z: z || 0 }));
  S.smokes = (cur.sm || []).map(([id, x, y, life, z]) => ({ id, x, y, life, z: z || 0 }));
  S.bombs = (cur.vb || []).map(([id, x, y, tt, r, z]) => ({ id, x, y, t: tt, r, z: z || 0 }));
  // el clima de la pista: [lluvia, ángulo del viento o null, escarcha]
  W.tr = cur.tr || null;
  // el minijuego: la pelota se interpola, el resto se toma como viene
  S.gs = cur.gs || null;
  if (S.gs && a.gs && b.gs && a.gs.b && b.gs.b) {
    // (después de un gol la pelota salta al medio: ahí no se interpola)
    const salto = Math.hypot(b.gs.b[0] - a.gs.b[0], b.gs.b[1] - a.gs.b[1]) > 400;
    S.ball = salto ? { x: b.gs.b[0], y: b.gs.b[1] } : { x: lerp(a.gs.b[0], b.gs.b[0], t), y: lerp(a.gs.b[1], b.gs.b[1], t) };
  } else S.ball = null;
  for (const c of S.cars.values()) {
    c.team = W.teams ? W.teams.get(c.id) : null;
    c.potato = !!(S.gs && S.gs.h && S.gs.h === c.id);
    c.potLatido = c.potato ? S.ticFlash || 0 : 0;      // la bomba late con cada tic
    c.crown = !!(S.gs && S.gs.ch && S.gs.ch === c.id);
  }
  for (let k = 0; k < W.boxes.length; k++) W.boxes[k].active = cur.b[k] === '1';
  for (let k = 0; k < W.abox.length; k++) W.abox[k].active = (cur.ab || '')[k] === '1';
  // la soga va de auto a auto: los busco ya interpolados para que no tiemble
  S.hooks = (cur.h || []).map(([id, a2, b2]) => ({ id, a: S.cars.get(a2), b: S.cars.get(b2) }))
    .concat((cur.cn || []).map(([id, a2, b2]) => ({ id, a: S.cars.get(a2), b: S.cars.get(b2), chain: true })))   // cadenas
    .filter((o) => o.a && o.b);
}

// (las variables de este módulo que otros módulos cambian)
export function set_sess(v) { return (sess = v); }
