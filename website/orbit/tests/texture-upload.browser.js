import * as THREE from 'three';
import { loadTextures } from '../src/core/textures.js';

function canvas(color, width = 1, height = 1) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const context = element.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  return element;
}

(async () => {
  const renderer = new THREE.WebGLRenderer();
  renderer.setSize(8, 8);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
  camera.position.z = 1;
  const target = new THREE.WebGLRenderTarget(8, 8);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial());
  scene.add(mesh);
  const loader = { async loadAsync() { return new THREE.CanvasTexture(canvas('#ff0000', 4, 2)); } };
  const names = ['earth-day', 'earth-night', 'earth-clouds', 'moon', 'mercury', 'venus-atmosphere',
    'mars', 'jupiter', 'saturn', 'saturn-rings', 'uranus', 'neptune', 'sun'];
  const assets = Object.fromEntries(names.map(name => [name, name]));
  const { textures, loadRemaining } = await loadTextures(assets, null, {
    loader, createPlaceholder: () => new THREE.CanvasTexture(canvas('#ffffff')),
  });
  mesh.material.map = textures.jupiter;
  mesh.material.needsUpdate = true;
  function sample() {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    const pixel = new Uint8Array(4);
    renderer.readRenderTargetPixels(target, 4, 4, 1, 1, pixel);
    return [...pixel];
  }
  const before = sample();
  await loadRemaining();
  const after = sample();
  window.result = { before, after };
  target.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
  Object.values(textures).forEach(texture => texture.dispose());
  renderer.dispose();
})().catch(error => { window.result = { error: error.message }; });
