// Lo que se mueve con el tiempo de carrera: el tren, los pistones, las
// barreras, las rocas, el tráfico, la bola, el levadizo, el autoelevador.

import { pointAt, smooth01 } from './geometria.js';
import { ROAD, TAU, WALL } from './medidas.js';

// ¿Ese punto de la pista es peligroso? Sirve para no tirar cajas al agua.
// ------------------------------------------------------------- lo que se mueve
// Todo depende sólo del tiempo de carrera t, así el servidor y los clientes
// lo calculan igual sin mandarse nada.
// (la barrera baja ≈1,1 s antes de que la trompa llegue a la calle: con eso
// apenas se llega a cruzar a fondo desde cerca; de más lejos es jugarse la vida,
// porque el tren no empuja: arrolla)
const TREN_AVISO = 0.5;
const ciclo = (t, period, ph) => ((((t / period) + ph) % 1) + 1) % 1;
// el tren: x es dónde está su centro (de costado), active si está cruzando
export function trenAt(f, t) {
  const ph = ((((t - f.off) % f.every) + f.every) % f.every);
  const k = ph / f.cruce, active = t > 0 && k < 1;
  const x = f.dir * (-f.ancho + 2 * f.ancho * Math.min(1, k));
  // la barrera baja TREN_AVISO segundos antes de que arranque (≈1,5 s antes de
  // que la trompa llegue a la calle: cruzar en ese rato es jugársela) y sube
  // apenas la cola deja libre la calle, no cuando el tren termina de irse
  const libre = active && x * f.dir - f.largo / 2 > WALL + 30;
  const warn = t > 0 && ((active && !libre) || ph > f.every - TREN_AVISO);
  return { active, warn, x, vx: f.dir * (2 * f.ancho) / f.cruce };
}
// pistón: 0 abajo, 1 arriba (sube rápido, se queda, baja)
export function pistonAt(f, t) {
  const u = ciclo(t, f.period, f.ph);
  return u < 0.5 ? smooth01(Math.min(u, 0.5 - u) / 0.07) : 0;
}
// barrera del peaje: 1 cerrada, 0 abierta
export function barreraAt(f, t) {
  const u = ciclo(t, f.period, f.ph);
  return u < 0.32 ? smooth01(Math.min(u, 0.32 - u) / 0.05) : 0;
}
// roca rodante: lat dónde está, active si está cruzando la calle
export function rocaAt(f, t) {
  const u = ciclo(t, f.every, f.ph), dur = 0.5;
  if (u >= dur) return { active: false, lat: f.dir * -(f.w + 120) };
  const tot = 2 * (f.w + 120);
  return { active: true, lat: f.dir * (-(f.w + 120) + tot * (u / dur)), v: f.dir * tot / (dur * f.every) };
}
// para dibujarlas: todas las piedras que se ven a la vez. Cada una baja rodando
// desde lejos por la ladera, cruza (eso es rocaAt) y sigue de largo cuesta abajo
// hasta perderse: ninguna aparece ni desaparece a la vista.
export function rocasVista(f, t) {
  const E = f.every, dur = 0.5, tot = 2 * (f.w + 120), v = tot / (dur * E), LEJOS = 1400;
  const u = ciclo(t, E, f.ph), out = [];
  const t0 = -(LEJOS - 120) / v, t1 = (2 * f.w + LEJOS + 120) / v;
  for (let j = -4; j <= 4; j++) {
    const tc = (u + j) * E;
    if (tc < t0 || tc > t1) continue;
    const rel = -(f.w + 120) + v * tc;                   // (negativo: todavía del lado de arriba)
    const fuera = smooth01((Math.abs(rel) - f.w) / 200);  // afuera de la calle va dando tumbos
    // (n: el número de piedra, fijo durante todo su recorrido: con eso cada una
    // tiene siempre el mismo modelo y no salta de una a otra)
    const n = Math.floor(t / E + f.ph) - j;
    out.push({ lat: f.dir * rel, salto: fuera * Math.abs(Math.sin(tc * 4.2 + j)) * 26, giro: rel / f.r, id: j, n });
  }
  return out;
}
// tráfico: dónde va el vehículo k (d a lo largo del tramo, lat de costado)
// Nunca sale de la calle: va por su carril hasta la punta del tramo, ahí da
// la vuelta en U (cruzando la calle) y vuelve por el otro carril. d a lo
// largo del tramo, lat de costado, (hd, hl) para dónde mira (en ejes de la calle).
export function traficoAt(f, t, k) {
  const tt = Math.max(0, t);
  const a = Math.min(Math.abs(f.lat) || 70, ROAD - 40), sF = (f.dir > 0 ? 1 : -1) * (f.lat >= 0 ? 1 : -1), l0 = sF * a;
  const Ls = Math.max(1, f.len - 2 * a), arc = Math.PI * a, P = 2 * Ls + 2 * arc;
  const u = ((((k / f.n + f.ph) * P + f.v * tt) % P) + P) % P;
  let d, lat, hd, hl;
  if (u < Ls) { d = a + u; lat = l0; hd = 1; hl = 0; }
  else if (u < Ls + arc) { const p = (u - Ls) / a; d = f.len - a + a * Math.sin(p); lat = l0 * Math.cos(p); hd = Math.cos(p); hl = -sF * Math.sin(p); }
  else if (u < 2 * Ls + arc) { d = f.len - a - (u - Ls - arc); lat = -l0; hd = -1; hl = 0; }
  else { const p = (u - 2 * Ls - arc) / a; d = a - a * Math.sin(p); lat = -l0 * Math.cos(p); hd = -Math.cos(p); hl = sF * Math.sin(p); }
  return { d, lat, hd, hl, enCalle: true };
}
// la bola: dónde va (o null si todavía no salió / ya pasó)
export function bolaAt(f, t) {
  if (t <= 0) return null;
  // entra rodando en diagonal desde la ladera, baja por la calle y al final se
  // va en diagonal cuesta abajo (a una velocidad de costado creíble: no cruza
  // medio mapa de un salto)
  const E = bolaE(f);
  const u = (((t / f.period + f.ph) % 1) + 1) % 1, d = u * f.period * f.v - E;
  if (d > f.len + E) return null;
  return bolaEn(f, d);
}
// dónde está la bola (x, y) cuando recorrió d: por la calle, lo que dice
// bolaEn; al entrar y al salir, en línea recta y en diagonal por la ladera
export function bolaPos(T, f, d) {
  if (d >= 0 && d <= f.len) { const b = bolaEn(f, d), p = pointAt(T, f.s0 + d); return [p.x + p.nx * b.lat, p.y + p.ny * b.lat]; }
  const fin = d > f.len, dd = fin ? f.len : 0, b = bolaEn(f, dd), p = pointAt(T, f.s0 + dd);
  const lado = fin ? (f.ladoFin || -(f.lado || 1)) : (f.ladoIn || f.lado || 1), fw = fin ? 1 : -1, k = fin ? d - f.len : -d;
  const dx = (p.ux * fw + p.nx * lado) * Math.SQRT1_2, dy = (p.uy * fw + p.ny * lado) * Math.SQRT1_2;
  return [p.x + p.nx * b.lat + dx * k, p.y + p.ny * b.lat + dy * k];
}
// cuánto recorre afuera de la calle al entrar y al salir (lo que entre en el ciclo)
export function bolaE(f) { return Math.max(200, Math.min(900, (f.period * f.v - f.len) / 2 - 20)); }
// dónde está la bola cuando recorrió d (para dibujar su camino entero)
export function bolaEn(f, d) {
  const E = bolaE(f), LEJOS = WALL + 0.7 * E;
  const enc = 70 * Math.sin(d / 340 + f.ph * 5);
  const fuera = d < 0 ? smooth01(-d / E) : d > f.len ? smooth01((d - f.len) / E) : 0;
  const lado = d < 0 ? (f.ladoIn || f.lado || 1) : (f.ladoFin || -(f.lado || 1));
  const lat = enc * (1 - fuera) + lado * LEJOS * fuera;
  // (choca siempre que esté adentro de las paredes, también al entrar y al
  // salir: si se ve en la calle, se choca)
  return { d, lat, giro: d / f.r, enCalle: Math.abs(lat) < WALL + f.r * 0.5 };
}
// levadizo: cuánto se levantó (0 bajo, 1 arriba del todo), si suena la alarma
// y hasta dónde llega la punta de cada hoja (desde su bisagra)
export const LEV_ANG = 1.15;
// hasta qué ángulo la hoja es una rampa que se puede subir (más, es una pared)
export const LEV_RAMPA = 0.42;
export function levadizoAt(f, t) {
  if (t <= 0) return { a: 0, warn: false, tip: f.len / 2 };
  const u = ciclo(t, f.period, f.ph);
  // primero sube despacio hasta quedar como rampa (la ventana para saltarlo),
  // después se para del todo (pared), y al final baja
  const RA = 0.36 / LEV_ANG;
  const a = u < 0.5 ? 0 : u < 0.64 ? RA * smooth01((u - 0.5) / 0.14) : u < 0.7 ? RA + (1 - RA) * smooth01((u - 0.64) / 0.06)
    : u < 0.86 ? 1 : u < 0.96 ? 1 - smooth01((u - 0.86) / 0.1) : 0;
  return { a, warn: u > 0.4 && u < 0.97, tip: (f.len / 2) * Math.cos(a * LEV_ANG) };
}
// autoelevador: lat dónde está
export function gruaAt(f, t) {
  const a = TAU * (t / f.period + f.ph);
  return { lat: f.lat0 + f.amp * Math.sin(a), v: f.amp * Math.cos(a) * TAU / f.period };
}
// hielo fino: 0 firme, 0.5 rajándose (aviso), 1 abierto
export function hieloAt(f, t) {
  if (t <= 0) return 0;
  const u = ciclo(t, f.period, f.ph);
  return u < 0.45 ? 0 : u < 0.78 ? 0.5 : 1;    // 2 segundos rajándose antes de abrirse
}
