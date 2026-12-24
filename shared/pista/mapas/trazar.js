// Trazar un mapa como lo maneja un topógrafo, y ubicar cosas en sus tramos.

// Un camino trazado como lo maneja un topógrafo: tramos rectos y curvas, cada
// uno con lo que sube (o baja). Así la altura sale del camino mismo y las
// horquillas quedan escalonadas en la ladera. Cada tramo puede llevar un
// nombre (id) para poner los lugares donde corresponde.
//   { r: largo, dz }            recto
//   { c: grados, R: radio, dz } curva (grados > 0 dobla a la derecha en pantalla)
export function trazar(cmds, x0, y0, h0) {
  let x = x0, y = y0, h = (h0 * Math.PI) / 180, z = 0, s = 0;
  const pts = [[x, y]], keys = [[0, 0]], marcas = {};
  const tramos = [];
  for (const c of cmds) {
    const len = c.r != null ? c.r : (Math.abs(c.c) * Math.PI / 180) * c.R;
    const n = Math.max(1, Math.round(len / 120)), dh = c.r != null ? 0 : ((c.c * Math.PI) / 180) / n;
    const s0 = s;
    for (let k = 0; k < n; k++) {
      h += dh / 2; x += Math.cos(h) * (len / n); y += Math.sin(h) * (len / n); h += dh / 2;
      pts.push([x, y]);
    }
    const z0 = z;
    s += len; z += c.dz || 0;
    tramos.push({ id: c.id, s0, s1: s, z0, z, pasos: c.pasos || 0 });
  }
  pts.pop();     // el último punto es el primero: la vuelta se cierra
  // la altura: una clave al final de cada tramo (las fracciones, sobre el total)
  // (pasos: la bajada va en escalones, y cada escalón termina en una cresta
  // que, pasada a fondo, te hace volar)
  for (const t of tramos) {
    for (let k = 1; k < t.pasos; k++) keys.push([(t.s0 + (t.s1 - t.s0) * k / t.pasos) / s, t.z0 + (t.z - t.z0) * k / t.pasos]);
    keys.push([t.s1 / s, t.z]);
    if (t.id) marcas[t.id] = [t.s0 / s, t.s1 / s];
  }
  keys.pop();
  return { points: pts.map(([a, b]) => [Math.round(a), Math.round(b)]), alt: keys, m: marcas, cierre: [Math.round(x - x0), Math.round(y - y0), Math.round(z)] };
}

// en qué parte de la vuelta cae un punto de un tramo (u: 0 al principio, 1 al final)
export const marca = (P) => (id, u) => P.m[id][0] + (P.m[id][1] - P.m[id][0]) * (u || 0);
