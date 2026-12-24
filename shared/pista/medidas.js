// Las medidas de la pista y los catálogos de cada cosa que puede haber en ella
// (saltos, cortes, pozos, pisos, lugares, postes, bloques).

import { pointAt, smooth01 } from './geometria.js';

export const ROAD = 160; // medio ancho del asfalto
export const CURB = 14;  // ancho del cordón
export const WALL = 255; // distancia del centro al muro
export const STEP = 20;  // separación entre muestras de la línea central

// Obstáculos de pista
// ---- los saltos, sacados de la física del vuelo (una sola cuenta para la pista
// y la simulación): el auto sale del labio con la inclinación de la rampa
// (vz = RAMP_KICK · velocidad) y la gravedad AIR_G lo baja. Lo que vuela hasta
// volver a la altura del labio es vueloHasta(v) = 2·KICK·v²/G. Con eso:
//  - el corte llega justo hasta donde cae uno que va al SALTO_V de la tope (más
//    lento, no llega);
//  - la rampa de caída arranca ahí y baja suave hasta donde cae uno a fondo (y
//    un poco más): siempre se aterriza sobre ella, vaya como vaya.
export const VEL_TOPE = 470;      // la velocidad tope de un auto (la usa la simulación)
export const AIR_G = 440;         // la gravedad en el aire
export const RAMP_LEN = 120;      // la rampa que precede al corte
export const RAMP_H = 64;         // altura de la punta de la rampa
export const RAMP_KICK = 1.6 * RAMP_H / RAMP_LEN;   // la inclinación del labio (la rampa es una curva t^1.6)
export const vueloHasta = (v) => 2 * RAMP_KICK * v * v / AIR_G;
export const SALTO_V = 0.78;      // a qué parte de la tope hay que llegar para pasar
export const SALTO_LARGO = Math.round(vueloHasta(SALTO_V * VEL_TOPE));            // el corte
export const LAND_LEN = Math.round(vueloHasta(VEL_TOPE) - SALTO_LARGO + 100);   // la rampa de caída
export const VUELO_MAX = Math.round(vueloHasta(VEL_TOPE * 1.05)) + 150;          // hasta dónde puede llegar uno, con margen
export const ATAJO_RAMPA = 30;   // la banquina-rampa de los atajos (su vuelo se calcula aparte)
export const PAD_LEN = 320;     // en los saltos en diagonal, lo que sigue siendo agua al costado del aterrizaje
export const JUMP_H = 92;        // altura del salto
export const FORK_TAPER = 130;   // cuánto tardan en abrirse las puntas de la isla
export const BRIDGE_FUNNEL = 150;// embudo de barandas al entrar y salir del puente
export const NARROW_FUNNEL = 220;// lo que tardan en cerrarse las paredes del desfiladero
export const SLALOM_GAP = 560;   // entre un corte y el siguiente: lo justo para cruzarse a fondo
export const TAU = Math.PI * 2;

// Cada obstáculo es parte del lugar: qué hay abajo y cómo te caés.
// splash: 0 caída al vacío, 1 agua, 2 lava, 3 barro o arena
export const JUMPS = {   // se cruzan saltando desde una rampa
  rio: { fall: 'agua', splash: 1 },           // el puente de madera se cayó al río
  barranco: { fall: 'barranco', splash: 0 },  // un barranco seco: la rampa es de tierra
  techo: { fall: 'vacio', splash: 0 },        // de un techo al otro: abajo, el pasillo
  lava: { fall: 'lava', splash: 2 },          // un río de lava con rampa de chapa
  grieta: { fall: 'hielo', splash: 1 },       // el hielo se partió: hay que saltar el agua
  canal: { fall: 'agua', splash: 1 },         // el puente del canal está cortado
};
export const GAPS = {    // se cruzan por un puente angosto
  canon: { fall: 'vacio', splash: 0 },
  fiordo: { fall: 'hielo', splash: 1 },       // un muelle angosto sobre el mar helado
  abismo: { fall: 'vacio', splash: 0 },
  colgante: { fall: 'agua', splash: 1 },      // el puente colgante sobre el río
};
export const HOLES = {   // el pozo depende del tema de la pista
  barro: { fall: 'barro', splash: 3 },
  arena: { fall: 'arena', splash: 3 },
  hielo: { fall: 'hielo', splash: 1 },
  obra: { fall: 'obra', splash: 0 },
  lava: { fall: 'lava', splash: 2 },
};
// Tramos con otro piso: grip multiplica el agarre y max la velocidad tope
export const SURFACES = {
  barro: { grip: 0.72, max: 0.84 },
  arena: { grip: 0.8, max: 0.86 },
  hielo: { grip: 0.62, max: 1 },
  nieve: { grip: 1.45, max: 0.92 },   // en el lago, la nieve agarra más que el hielo
  aceite: { grip: 0.6, max: 1 },
};
// Lugares: la ruta deja de ser ruta y pasa por otra cosa. road es el medio
// ancho de lo que se puede manejar a fondo, wall dónde está el borde duro.
// open: un costado no tiene pared, tiene el mar (si pasás de edge te caés).
export const ZONE_TAPER = 170;
// road y wall pueden ser un número o [izquierda, derecha]: así la calle se
// ensancha para un solo lado (un desvío) o se abre en una plaza.
export const ZONES = {
  tierra: { road: 135, wall: 215, grip: 0.86, max: 0.92 },    // camino de tierra entre alambrados
  pueblo: { road: 128, wall: 172, grip: 1, max: 1 },          // calle de pueblo: veredas y casas
  fabrica: { road: 230, wall: 240, grip: 0.95, max: 1 },      // patio de hormigón entre contenedores
  tunel: { road: 140, wall: 158, grip: 1, max: 1 },           // túnel: paredes pegadas
  costa: { road: 145, wall: 230, grip: 0.84, max: 0.92, open: true, edge: 200 },  // la orilla
  plaza: { road: 370, wall: 390, grip: 1, max: 1, taper: 320 },        // una plaza: la calle se abre
  explanada: { road: 440, wall: 460, grip: 1, max: 1, taper: 380 },    // un patio enorme, sin carriles
  galpon: { road: 235, wall: 270, grip: 1, max: 1, taper: 200 },       // por adentro de un galpón (aserradero, planta, estacionamiento)
  // ---- lugares de verdad (los mapas mega se arman de punta a punta con estos)
  playa: { road: 300, wall: 420, grip: 0.8, max: 0.88, open: true, edge: 330, taper: 300 },   // por la arena: del lado del mar, el agua
  feria: { road: 175, wall: 200, grip: 1, max: 1, taper: 160 },        // la calle de la feria: puestos pegados de los dos lados
  galeria: { road: 300, wall: 330, grip: 1, max: 1, taper: 220 },      // adentro de una galería comercial: columnas, vidrieras, la fuente
  escalinata: { road: 165, wall: 190, grip: 1, max: 1, taper: 160 },   // el barrio del cerro: pasajes angostos con escaleras
  contenedores: { road: 400, wall: 430, grip: 1, max: 1, taper: 300 }, // la playa de contenedores del puerto
  planta: { road: 250, wall: 280, grip: 0.95, max: 1, taper: 200 },    // adentro de la fábrica: máquinas, cintas, prensas
  muelle: { road: 140, wall: 400, grip: 1, max: 1, open: true, both: true, edge: 165, taper: 160 },   // el muelle de madera: agua de los dos lados
  techos: { road: 220, wall: 245, grip: 1, max: 1, taper: 120 },       // arriba de los techos (entre uno y otro, el vacío)
  obra: { road: 220, wall: 250, grip: 0.86, max: 0.93, taper: 200 },   // la obra: tierra, conos, andamios, máquinas
  lecho: { road: 235, wall: 290, grip: 0.8, max: 0.85, taper: 240 },   // por el lecho del río: agua baja y piedras
  campo: { road: 410, wall: 440, grip: 0.84, max: 0.9, taper: 360 },   // campo abierto: sin calle, tierra y pasto
  // una cornisa: la calle va por el borde de un precipicio (o de una terraza)
  // y no tiene pared de ningún lado. Si te salís o te tiran, te caés.
  cornisa: { road: 150, wall: 430, grip: 1, max: 1, open: true, both: true, edge: 182, taper: 200 },
};
export const ELEV_RAMP = 460;    // lo que tarda en subir (o bajar) un puente sobre la ruta
export const ROCA_CORTE = 205;   // en una cornisa, a qué distancia del centro está la pared de roca del lado alto
export const ELEV_GAP = 45;      // diferencia de altura que alcanza para que dos tramos no se toquen
// Postes sueltos en los lugares abiertos: r es el radio de choque
export const POSTS = {
  bolardo: { r: 16 }, roca: { r: 46 }, hielo: { r: 40 }, arbol: { r: 26 },
  fuente: { r: 90 }, pila: { r: 52 }, palmera: { r: 22 }, farol: { r: 12 },
  columna: { r: 20 }, maquina: { r: 44 }, sombrilla: { r: 20 }, puesto: { r: 34 },
};
// La forma con la que se choca cada poste, la MISMA que dibuja el render (que
// la lee de acá): una caja girada (medio largo hx, medio ancho hz, en
// proporción a r) o un cilindro. Antes el choque era siempre un círculo de
// radio r y el dibujo otra cosa: contra una caja chica te chocabas con el aire.
const FORMAS = {
  maquina: { caja: [0.8, 0.65], giro: 'calle', var: 0.3 },
  pila: { caja: [0.925, 0.475], giro: 'libre', margen: 4 },
  puesto: { caja: [0.75, 0.5], giro: 'libre' },
  columna: { cil: 1, extra: 4 },
  sombrilla: { cil: 0, extra: 6 },          // (sólo el palo: la lona va por arriba del auto)
};
// Salto en diagonal: del otro lado, la tierra firme [desde, hasta] (de costado)
// a d del borde del cauce. Arranca del ancho del aterrizaje y se abre en curva
// hasta ocupar toda la calle: el agua entra como una ensenada, no un rectángulo.
// (la simulación te tira al agua afuera de esto, y el render dibuja esto mismo)
export function padBorde(pad, d) {
  const t = Math.max(0, Math.min(1, d / pad.len));
  const e = smooth01(Math.max(0, (t - 0.08) / 0.92));
  const W = WALL + 10, lo0 = pad.lat - pad.hw, hi0 = pad.lat + pad.hw;
  // (la orilla un poco despareja, sin achicar nunca el aterrizaje)
  const ond = 4 * e * (1 - e);
  const oA = 10 * ond * (0.5 + 0.5 * Math.sin(d * 0.05 + pad.s0 * 0.011));
  const oB = 10 * ond * (0.5 + 0.5 * Math.sin(d * 0.043 + pad.s0 * 0.007 + 2));
  return [Math.max(-W, lo0 - (lo0 + W) * e - oA), Math.min(W, hi0 + (W - hi0) * e + oB)];
}
export function formaPost(T, f) {
  const F = FORMAS[f.k], h = ((v) => v - Math.floor(v))(Math.sin(f.s * 12.9898 + (f.lat || 0) * 0.731) * 43758.5453);
  if (F && F.caja) {
    const p = pointAt(T, f.s), m = F.margen || 0;
    const a = F.giro === 'calle' ? Math.atan2(p.uy, p.ux) + (h - 0.5) * F.var : h * Math.PI;
    const hx = F.caja[0] * f.r + m, hz = F.caja[1] * f.r + m;
    f.forma = { k: 'caja', a, hx, hz, rb: Math.hypot(hx, hz) };
  } else {
    const r = F ? F.cil * f.r + (F.extra || 0) : f.r;
    f.forma = { k: 'cil', r, rb: r };
  }
  f.h01 = h;
}
// Lo que corta media calle en un tramo de obstáculos: largo a lo largo de la pista
export const BLOCKS = {
  troncos: { len: 34 }, rocas: { len: 84 }, contenedores: { len: 70 },
  obra: { len: 30 }, chatarra: { len: 76 }, hielo: { len: 64 },
};
