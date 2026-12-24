// Constantes que otros módulos usan al cargarse (sin dependencias: así nunca
// se leen antes de existir).

import * as THREE from '/vendor/three/three.module.js';

export const SOMBRA_CEL = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export const UP = new THREE.Vector3(0, 1, 0);
