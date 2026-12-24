// Pistas y arenas de Asfalto Salvaje: el punto de entrada. El código vive en
// shared/pista/, un módulo por tema:
//   medidas     las medidas de la calle y los catálogos (saltos, cortes, lugares...)
//   temas       los biomas: colores, agarre
//   mapas       el trazado y el contenido de cada mapa
//   geometria   la línea central, proyectar, tramos, anchos y alturas de la calle
//   trazado     armar una pista (y las arenas) a partir de su definición
//   terreno     el relieve y el mundo: montañas, ríos, mar, terraplenes
//   sentido     reglas para que todo mapa tenga sentido
//   atajos      las rampas y caminos que cortan la vuelta
//   movimiento  lo que se mueve con el tiempo (tren, pistones, bola...)
//   peligros    lo que se pisa, lo que se choca y lo que destruye
// Lo usan igual el servidor (la simulación) y el navegador (el dibujo).
import * as medidas from './pista/medidas.js';
import * as temas from './pista/temas.js';
import * as mapas from './pista/mapas.js';
import * as geometria from './pista/geometria.js';
import * as trazado from './pista/trazado.js';
import * as terreno from './pista/terreno.js';
import * as atajos from './pista/atajos.js';
import * as movimiento from './pista/movimiento.js';
import * as peligros from './pista/peligros.js';

const Tracks = Object.freeze(Object.assign({}, medidas, temas, mapas, geometria, trazado, terreno, atajos, movimiento, peligros));
export default Tracks;
export * from './pista/medidas.js';
export * from './pista/temas.js';
export * from './pista/mapas.js';
export * from './pista/geometria.js';
export * from './pista/trazado.js';
export * from './pista/terreno.js';
export * from './pista/atajos.js';
export * from './pista/movimiento.js';
export * from './pista/peligros.js';

// (en el navegador, el código que todavía no es módulo la encuentra en window)
if (typeof window !== 'undefined') window.Tracks = Tracks;
