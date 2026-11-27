import * as THREE from 'three';
import { data } from '../universe/catalog.js';

function placeholder(name) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法准备天体纹理');
  context.fillStyle = name === 'saturn-rings' ? 'transparent' : '#fff';
  context.fillRect(0, 0, 1, 1);
  return new THREE.CanvasTexture(canvas);
}

export async function loadTextures(assets, onProgress, {
  loader = new THREE.TextureLoader(), createPlaceholder = placeholder,
} = {}) {
  const keys = [...new Set([...data.map(body => body.texture), 'earth-night', 'earth-clouds', 'saturn-rings'])];
  const initial = ['earth-day', 'earth-night', 'earth-clouds'];
  const textures = Object.fromEntries(keys.map(name => {
    const texture = createPlaceholder(name);
    texture.colorSpace = name === 'earth-clouds' ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    return [name, texture];
  }));
  async function load(name) {
    if (!assets?.[name]) throw new Error(`天体纹理不可用：${name}`);
    const loaded = await loader.loadAsync(assets[name]);
    // Planets, trajectories and wallpaper retain this same texture object.
    // WebGL storage cannot resize from the uploaded 1x1 placeholder in place.
    // Release its GPU allocation so the next render allocates the full image size.
    textures[name].dispose();
    textures[name].image = loaded.image;
    textures[name].needsUpdate = true;
    loaded.dispose();
  }
  let count = 0;
  await Promise.all(initial.map(async name => {
    await load(name);
    onProgress?.(++count / initial.length);
  }));
  let remaining;
  return { textures, loadRemaining: () => remaining ??= Promise.allSettled(
    keys.filter(name => !initial.includes(name)).map(load)),
  };
}
