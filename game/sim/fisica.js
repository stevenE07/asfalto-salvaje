// La física del auto en el piso: gomas, derrape, aceleración y los timers de cada auto.

import { ACCEL, ACCEL_CAIDA, MAX_SPEED, angNorm, clamp, smooth01, vibrate } from './base.js';
import { mantenerEmpujado } from './choques.js';
import { RUBBER, RUBBER_D, RUBBER_LEAD } from './mundo.js';
import { DRAFT_D, DRAFT_K } from './poderes.js';
import { stepAir } from './vuelo.js';

// ------------------------------------------------------------------ física
// Modelo de bicicleta con fuerzas de neumático: el auto no gira porque sí, gira
// porque las gomas empujan. Tiene inercia de giro propia, ángulos de deriva,
// transferencia de peso y círculo de fricción, así que sobrevira, subvira,
// se cruza si entrás pasado y se endereza con contravolante.
const MAX_STEER = 0.52;        // ángulo máximo de las ruedas (rad)
const A_F = 21, A_R = 21;      // distancia del centro a cada eje
export const YAW_I = 300;             // inercia de guiñada
const GRIP = 1150;              // aceleración lateral máxima con carga completa
const MU_F = 1.0, MU_R = 1.08; // el tren trasero agarra un toque más: subviraje suave
const SLIP_F = 0.16, SLIP_R = 0.18; // deriva a la que satura cada eje
const LOAD_K = 0.00045;        // transferencia de peso al acelerar y frenar
const YAW_DAMP = 0.7;          // rozamiento de guiñada
// Volante progresivo: un toque corrige apenas y mantenerlo dobla cada vez más.
// Si lo seguís manteniendo, la cola se suelta de a poco y el auto derrapa.
// el volante: un toque gira poquito y, mientras lo mantenés, el giro crece cada
// vez más rápido (una curva que acelera: (t / STEER_RAMP)^STEER_CURVA)
const STEER_MIN = 0.2;        // lo que gira la rueda con un toque
const STEER_RAMP = 0.65;       // segundos hasta tener el volante a fondo
const STEER_CURVA = 1.5;       // cuánto acelera el giro (1 = parejo; más = arranca más lento)
const DRIFT_START = 0.6;       // mantenido más que esto, empieza el derrape (ya doblando fuerte)
const DRIFT_RAMP = 0.8;        // y tarda esto en llegar al máximo
const REAR_STABLE = 1.2;       // sin derrape la cola agarra de más: el auto va firme
const REAR_DRIFT = 0.62;       // lo que pierde la cola con el derrape a fondo
const BOT_DRIFT = 0.45;        // los bots no se tiran de cola del todo

export function stepCar(g, W, c, dt) {
  if (c.air > 0) { stepAir(g, c, dt); return; }
  // congelado (la bola de hielo): sigue derecho a la velocidad que traía, sin
  // volante, sin acelerador y sin freno; los choques y las paredes sí lo desvían
  if (c.frz > 0) {
    c.frz -= dt; c.av = 0; c.steer = 0; c.drift = 0; c.hold = 0;
    if (W.wind) { c.vx += W.wind.x * dt; c.vy += W.wind.y * dt; }
    c.x += c.vx * dt; c.y += c.vy * dt;
    c.skid = false; c.brake = false;
    tickTimers(g, c, dt);
    return;
  }
  const inp = c.p.input;
  let L = !!inp.l, R = !!inp.r, brake = !!inp.b;
  if (c.inv > 0) { const t = L; L = R; R = t; }   // anti-poder: izquierda va a la derecha
  // izquierda y derecha a la vez: frena del todo hasta quedar parado (para atrás sólo afloja)
  let parar = false;
  if (L && R) { brake = parar = true; L = R = false; }
  // (golpeado: las gomas se despegan un instante —agarran menos— pero el volante,
  // el acelerador y el freno siguen andando; en el aceite, casi no agarran)
  const golpe = c.spin > 0, aceite = c.oilT > 0;
  if (golpe) c.spin -= dt;
  if (aceite) c.oilT -= dt;
  const dirIn = (R ? 1 : 0) - (L ? 1 : 0);
  if (dirIn !== 0 && dirIn === c.steerDir) c.hold += dt;
  else { c.hold = dirIn ? dt : 0; c.steerDir = dirIn; }
  // el derrape crece mientras mantenés y se va despacio al soltar, así da
  // tiempo a contravolantear con el auto todavía cruzado
  // (en el hielo el bot no se anima: con tan poco agarre no lo sabría sacar)
  const driftCap = c.bot ? BOT_DRIFT * clamp((W.grip * c.surf * (1 - 0.32 * W.frost) - 0.6) / 0.3, 0, 1) : 1;
  if (dirIn && c.hold > DRIFT_START) c.drift = Math.min(driftCap, c.drift + dt / DRIFT_RAMP);
  else c.drift = Math.max(0, c.drift - dt * (dirIn ? 1.1 : 2.2));
  // (el bot no mantiene apretado: dobla lo que le hace falta, como con un volante)
  const ramp = c.bot ? c.bot.mag : STEER_MIN + (1 - STEER_MIN) * Math.pow(clamp(c.hold / STEER_RAMP, 0, 1), STEER_CURVA);
  // (derrapando, el volante va un poco más, pero sin saltar a fondo de golpe)
  const mag = c.drift > 0.25 ? Math.min(1, ramp + 0.25 * c.drift) : ramp;
  const tgt = dirIn * mag;
  c.steer += clamp(tgt - c.steer, -dt * 8, dt * 8);

  const fx = Math.cos(c.a), fy = Math.sin(c.a), rx = -fy, ry = fx;
  let vLon = c.vx * fx + c.vy * fy;
  let vLat = c.vx * rx + c.vy * ry;
  const speed = Math.hypot(vLon, vLat);

  // --- motor y frenos (el auto acelera solo)
  let max = MAX_SPEED * c.speedMul;
  if (W.arena) max *= 0.78;
  if (c.offroad) max *= 0.72 - 0.2 * W.rain;      // fuera de la calle se va más lento (con lluvia es barro)
  max *= c.surfMax;                               // barro, arena, nieve
  if (c.chk > 0) max *= 0.6;                      // anti-poder: motor ahogado
  if (W.potato === c) max *= 1.12;                // con la bomba encima se anda un poco más rápido
  if (!W.arena && W.leader && W.leader.alive) {
    if (c !== W.leader) max *= 1 + RUBBER * clamp((W.leader.prog - c.prog) / RUBBER_D, 0, 1);
    else max *= 1 - RUBBER_LEAD * clamp((W.lead2 || 0) / RUBBER_D, 0, 1);
  }
  // rebufo: pegado atrás de otro auto que va para el mismo lado, el aire te lleva
  if (!W.arena || W.game === 'battle') {
    let rebufo = false;
    for (const o of W.cars) {
      if (o === c || !o.alive || o.air > 0) continue;
      const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
      if (d < 45 || d > DRAFT_D) continue;
      const cf = Math.cos(c.a), sf = Math.sin(c.a);
      if ((dx * cf + dy * sf) / d > 0.95 && Math.cos(o.a - c.a) > 0.85) { rebufo = true; break; }
    }
    c.draft = rebufo ? Math.min(1, c.draft + dt * 2.5) : Math.max(0, c.draft - dt * 1.5);
    max *= 1 + DRAFT_K * c.draft;
  }
  if (W.crown && W.crown.holder === c) max *= 0.93;   // la corona pesa: así lo pueden alcanzar
  if (W.kickoff > 0) max = 0;                     // saque del medio: todos quietos un momento
  if (c.bot && c.bot.stop) max = 0;               // el bot espera el tren o la barrera
  if (c.turbo > 0) { max *= 1.32; c.turbo -= dt; }   // turbo: un envión, no un cohete
  const patin = W.trait === 'patin';               // en el lago el freno casi no agarra
  if (brake) max *= patin ? 0.55 : 0.3;
  // arriba de la plataforma con lava, frenando se clava: hay que aguantar los empujones
  if (brake && W.game === 'refugio' && W.ref.lava) max = 0;
  if (parar) max = 0;
  let aLon;
  // (el empuje cae a medida que se acerca al tope: arranca con fuerza pero los
  // últimos km/h cuestan; de 0 al tope tarda ≈2 s en vez de ≈1)
  if (vLon < max) aLon = ACCEL * (1 - ACCEL_CAIDA * clamp(vLon / Math.max(1, max), 0, 1)) * (c.turbo > 0 ? 1.8 : 1);
  else aLon = -(brake ? (patin ? 480 : 1100) : 420);

  // --- carga sobre cada eje: frenar carga el tren delantero, acelerar el trasero
  const Fzf = clamp(0.5 - aLon * LOAD_K, 0.2, 0.8);
  const Fzr = 1 - Fzf;

  // --- neumáticos
  const mu = W.grip * c.surf * (c.offroad ? 0.75 : 1)
    * (1 - 0.3 * W.rain)                          // calle mojada (en el aguacero, mucho)
    * (1 - 0.32 * W.frost)                        // la escarcha que va creciendo
    * (golpe ? 0.55 : 1) * (aceite ? 0.32 : 1);
  const steerAng = c.steer * MAX_STEER * clamp(1 - speed / 1500, 0.45, 1);
  const vRef = Math.max(70, Math.abs(vLon));
  const dir = vLon < -20 ? -1 : 1;
  const slipF = Math.atan2(vLat + c.av * A_F, vRef) - steerAng * dir;
  const slipR = Math.atan2(vLat - c.av * A_R, vRef);
  // el círculo de fricción: lo que gasta el motor o el freno no está para doblar
  const grab = Math.sqrt(Math.max(0, 1 - Math.min(1, (Math.abs(aLon) / (mu * GRIP * 1.45)) ** 2)));
  // casi parado las gomas no empujan: no se puede pivotear en el lugar
  const roll = clamp(speed / 110, 0, 1);
  // (empujado de costado por una punta: esas gomas patinan)
  if (c.pushT > 0) c.pushT -= dt; else c.pushK = Math.max(0, (c.pushK || 0) - dt * 3);
  const suelta = c.pushT > 0 ? c.pushK : 0;
  const capF = MU_F * mu * GRIP * Fzf * grab * roll * (c.pushEnd > 0 ? 1 - 0.7 * suelta : 1);
  const rearK = REAR_STABLE - REAR_DRIFT * c.drift;
  const capR = MU_R * rearK * mu * GRIP * Fzr * grab * roll * (c.pushEnd < 0 ? 1 - 0.75 * suelta : 1);
  const Fyf = clamp(-slipF / SLIP_F, -1, 1) * capF;
  const Fyr = clamp(-slipR / SLIP_R, -1, 1) * capR;

  // --- integración en ejes del auto
  const cosS = Math.cos(steerAng);
  c.av += ((A_F * Fyf * cosS - A_R * Fyr) / YAW_I) * dt;
  // sin derrape el auto se endereza solo con más ganas
  c.av -= c.av * (golpe ? YAW_DAMP * 0.5 : YAW_DAMP * (1.5 - 0.8 * c.drift)) * (1 - 0.75 * suelta) * dt;
  c.av = clamp(c.av, -11, 11);
  const aLat = Fyf * cosS + Fyr;
  vLon += (aLon + vLat * c.av) * dt;
  vLat += (aLat - vLon * c.av) * dt;
  vLat *= Math.exp(-0.6 * dt);           // rozamiento lateral de rodadura
  c.a = angNorm(c.a + c.av * dt);

  c.vx = Math.cos(c.a) * vLon + -Math.sin(c.a) * vLat;
  c.vy = Math.sin(c.a) * vLon + Math.cos(c.a) * vLat;
  mantenerEmpujado(c, dt, brake);
  if (W.wind) { c.vx += W.wind.x * dt; c.vy += W.wind.y * dt; }   // la ráfaga te empuja de costado
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.skid = Math.abs(slipR) > 0.22 || Math.abs(slipF) > 0.3 || (brake && vLon > 220) || golpe || aceite;
  c.brake = brake;

  tickTimers(g, c, dt);
}

export function tickTimers(g, c, dt) {
  c.shield = Math.max(0, c.shield - dt);
  c.invuln = Math.max(0, c.invuln - dt);
  c.oilImm = Math.max(0, c.oilImm - dt);
  c.inv = Math.max(0, c.inv - dt);
  c.mud = Math.max(0, c.mud - dt);
  c.chk = Math.max(0, c.chk - dt);
  c.fog = Math.max(0, c.fog - dt);
  c.esp = Math.max(0, c.esp - dt);
  if (c.crestaT > 0) c.crestaT -= dt;
  c.smk = Math.max(0, c.smk - dt);
  c.magnet = Math.max(0, c.magnet - dt);
  c.bumper = Math.max(0, c.bumper - dt);
  c.hitFlash = Math.max(0, c.hitFlash - dt);
  c.fxT = Math.max(0, c.fxT - dt);
  if (c.item) c.heldT += dt;
  if (c.roll > 0) { c.roll -= dt; if (c.roll <= 0) { c.item = c.rollItem; c.rollItem = null; vibrate(g, c.p, 40); } }
}
