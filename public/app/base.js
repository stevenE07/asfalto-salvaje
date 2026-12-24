// Lo básico del cliente: el estado (S), utilidades, el canvas y las pistas armadas.


export const TRACKS = window.Tracks.TRACK_DEFS.map(window.Tracks.buildTrack);
export const ARENAS = window.Tracks.ARENA_DEFS.map(window.Tracks.buildArena);

// ------------------------------------------------------------------ util
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const lerp = (a, b, t) => a + (b - a) * t;
const angNorm = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
export const angLerp = (a, b, t) => a + angNorm(b - a) * t;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function seeded(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
export const $ = (id) => document.getElementById(id);
export const canvas = $('game');
export const ctx = canvas.getContext('2d');
export const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

export const INTERP = 0.12; // segundos de colchón para interpolar (el máximo: se adapta a la red)

// ------------------------------------------------------------------ estado
export const S = {
  me: { id: null, tv: false, code: null },
  meta: null, world: null, snaps: [], off: null,
  cars: new Map(), missiles: [], mines: [], oils: [], hooks: [], snap: null,
  barriers: [], smokes: [], bombs: [],
  parts: [], skids: [], waves: [], toasts: [], shake: 0,
  cam: { x: 0, y: 0, zoom: 1 }, camInit: false,
  ping: 0, dpr: 1, cssW: 0, cssH: 0, baseScale: 1,
  attract: null, input: { l: false, r: false, b: false },
};

export function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
