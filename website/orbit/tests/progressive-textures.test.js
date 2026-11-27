import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { loadTextures } from '../src/core/textures.js';
import { data } from '../src/universe/catalog.js';

function fixture(failing) {
  const keys = [...new Set([...data.map(body => body.texture), 'earth-night', 'earth-clouds', 'saturn-rings'])];
  const calls = [], loaded = [], placeholders = {};
  const assets = Object.fromEntries(keys.map(name => [name, name]));
  const loader = { async loadAsync(name) {
    calls.push(name);
    if (name === failing) throw new Error('network unavailable');
    const texture = new THREE.Texture({ width: 2048, height: 1024, name });
    texture.addEventListener('dispose', () => loaded.push(name));
    return texture;
  } };
  const createPlaceholder = name => placeholders[name] = new THREE.Texture({ width: 1, height: 1 });
  return { assets, calls, loaded, placeholders, options: { loader, createPlaceholder } };
}

test('initial readiness waits only for Earth and preserves progress and color space', async () => {
  const f = fixture(), progress = [];
  const { textures } = await loadTextures(f.assets, value => progress.push(value), f.options);
  assert.deepEqual(f.calls.sort(), ['earth-clouds', 'earth-day', 'earth-night']);
  assert.equal(progress.at(-1), 1);
  assert.equal(textures['earth-clouds'].colorSpace, THREE.NoColorSpace);
  assert.equal(textures['earth-day'].colorSpace, THREE.SRGBColorSpace);
  assert.equal(textures.mars.image.width, 1);
});

test('background updates reach every material through stable shared texture references', async () => {
  const f = fixture();
  const { textures, loadRemaining } = await loadTextures(f.assets, null, f.options);
  const mars = textures.mars;
  const material = new THREE.MeshPhongMaterial({ map: mars });
  const uniform = { value: mars };
  const version = mars.version;
  let disposedPlaceholder;
  mars.addEventListener('dispose', () => { disposedPlaceholder = mars.image; });
  const pending = loadRemaining();
  assert.equal(loadRemaining(), pending);
  assert.ok((await pending).every(result => result.status === 'fulfilled'));
  assert.equal(material.map, mars);
  assert.equal(disposedPlaceholder.width, 1);
  assert.equal(uniform.value.image.name, 'mars');
  assert.ok(mars.version > version);
  assert.equal(f.calls.filter(name => name === 'mars').length, 1);
  assert.equal(f.loaded.length, Object.keys(f.assets).length);
  material.dispose();
});

test('one missing deferred texture leaves Earth and other destinations usable', async () => {
  const f = fixture('mars');
  const { textures, loadRemaining } = await loadTextures(f.assets, null, f.options);
  const results = await loadRemaining();
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);
  assert.equal(textures.mars.image.width, 1);
  assert.equal(textures['earth-day'].image.name, 'earth-day');
  assert.equal(textures.jupiter.image.name, 'jupiter');
});

test('missing essential Earth imagery fails initialization instead of starting a broken globe', async () => {
  const f = fixture('earth-day');
  await assert.rejects(loadTextures(f.assets, null, f.options), /network unavailable/);
  assert.equal(f.calls.some(name => name === 'mars'), false);
});
