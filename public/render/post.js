// El retoque de la imagen: sombreado de rincones, brillo y reflejos de los autos.

import * as THREE from '/vendor/three/three.module.js';
import { camera, cssH, cssW, dpr, renderer, scene } from '../render3d.js';
import { SOMBRA_CEL } from './constantes.js';
import { SUN_DIR } from './luces.js';

// Sombreado de rincones (oclusión ambiental): oscurece donde las cosas se
// juntan (el pie de una casa, entre los árboles, el borde de una roca). Es lo
// que más saca la sensación de plano. Sólo en compu: en el celular pesa mucho.
const CON_AO = !SOMBRA_CEL && !/[?&]ao=0/.test(location.search);
export let composer = null, aoPass = null, bloomPass = null;
// Retoque final de la imagen: un poco más de color y contraste, y los bordes
// de la pantalla apenas más oscuros (lleva la vista al centro)
const RETOQUE = {
  uniforms: { tDiffuse: { value: null }, uVig: { value: 0.3 }, uSat: { value: 1.12 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: [
    'uniform sampler2D tDiffuse; uniform float uVig, uSat; varying vec2 vUv;',
    'void main() {',
    '  vec4 c = texture2D(tDiffuse, vUv);',
    '  float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));',
    '  c.rgb = mix(vec3(l), c.rgb, uSat);',
    '  c.rgb = (c.rgb - 0.5) * 1.06 + 0.5;',
    '  vec2 d = (vUv - 0.5) * vec2(1.25, 1.0);',
    '  c.rgb *= 1.0 - uVig * smoothstep(0.42, 1.0, length(d) * 1.35);',
    '  gl_FragColor = c;',
    '}',
  ].join('\n'),
};
export async function prepararAO() {
  if (!CON_AO) return;
  try {
    const [{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }, { UnrealBloomPass }, { ShaderPass }] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/GTAOPass.js'),
      import('three/addons/postprocessing/OutputPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/ShaderPass.js'),
    ]);
    // lo transparente (el círculo, los halos, los carteles) no cuenta para los rincones
    class AO extends GTAOPass {
      _overrideVisibility() {
        const cache = this._visibilityCache;
        this.scene.traverse((o) => {
          if (!o.visible) return;
          const m = o.material;
          if (o.isPoints || o.isLine || o.isSprite || (m && (m.transparent || m.depthTest === false || m.blending === THREE.AdditiveBlending))) { o.visible = false; cache.push(o); }
        });
      }
    }
    const c = new EffectComposer(renderer, new THREE.WebGLRenderTarget(cssW, cssH, { type: THREE.HalfFloatType, stencilBuffer: true }));
    c.addPass(new RenderPass(scene, camera));
    const ao = new AO(scene, camera, 512, 512);
    ao.output = GTAOPass.OUTPUT.Default;
    ao.blendIntensity = 1.0;
    ao.updateGtaoMaterial({ radius: 70, distanceExponent: 1.4, thickness: 12, scale: 1.3, samples: 16, distanceFallOff: 1 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    c.addPass(ao);
    // de noche, lo que brilla (neones, faroles, faros, fuego) se derrama en un resplandor
    const bl = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.35, 0.82);
    bl.enabled = false;
    c.addPass(bl);
    c.addPass(new OutputPass());
    c.addPass(new ShaderPass(RETOQUE));
    composer = c; aoPass = ao; bloomPass = bl;
    composer.setPixelRatio(Math.min(dpr, 1.5));
    composer.setSize(cssW, cssH);
  } catch (e) {
    console.warn('sin sombreado de rincones:', e);
    composer = null;
  }
}
// Reflejos para la pintura y los vidrios de los autos: un cielo con el sol,
// el horizonte claro y el piso, ya filtrado para cada rugosidad.
let envAutos = null;
export function prepararReflejos() {
  const es = new THREE.Scene();
  const sg = new THREE.SphereGeometry(100, 32, 16), col = [], p = sg.attributes.position, c = new THREE.Color();
  const cielo = new THREE.Color(0x8fb6ff), hor = new THREE.Color(0xf4f1ea), piso = new THREE.Color(0x5d564c);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 100;
    if (y > 0) c.copy(hor).lerp(cielo, Math.pow(y, 0.6)); else c.copy(hor).lerp(piso, Math.min(1, -y * 4));
    col.push(c.r, c.g, c.b);
  }
  sg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  es.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sol = new THREE.Mesh(new THREE.SphereGeometry(9, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.85).multiplyScalar(14) }));
  sol.position.copy(SUN_DIR).multiplyScalar(80);
  es.add(sol);
  // unas luces de cielo más claras a los costados (dan forma a los reflejos)
  for (const [x, z] of [[60, 50], [-50, 60]]) {
    const l = new THREE.Mesh(new THREE.PlaneGeometry(50, 18), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.3), side: THREE.DoubleSide }));
    l.position.set(x, 35, z); l.lookAt(0, 0, 0); es.add(l);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  envAutos = pm.fromScene(es, 0.02).texture;
  pm.dispose();
  sg.dispose();
}
export const pintura = (o) => new THREE.MeshStandardMaterial(Object.assign({ envMap: envAutos, envMapIntensity: 1 }, o));
