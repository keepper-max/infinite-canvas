import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';
import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
await mkdir(path.join(dist, 'assets'), { recursive: true });
const publicFiles = ['index.html', 'LICENSE', 'NOTICE', 'CREDITS.md', 'THREE-LICENSE.txt', 'cover.jpg'];
async function emit(name, extension, bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const file = `assets/${name}-${hash}.${extension}`;
  await writeFile(path.join(dist, file), bytes);
  publicFiles.push(file);
  return `./${file}`;
}
const result = await esbuild.build({ entryPoints: [path.join(root, 'src/universe.js')], bundle: true,
  format: 'iife', minify: true, target: 'es2020', write: false, legalComments: 'inline' });
const script = await emit('app', 'js', result.outputFiles[0].contents);
const names = ['earth-day', 'earth-night', 'earth-clouds', 'moon', 'mercury', 'venus-atmosphere',
  'mars', 'jupiter', 'saturn', 'saturn-rings', 'uranus', 'neptune', 'sun', 'earth-day-8k', 'earth-night-8k'];
const assets = {};
for (const name of names) {
  const extension = name === 'saturn-rings' ? 'png' : 'jpg';
  assets[name] = await emit(name, extension, await readFile(path.join(root, 'assets', `${name}.${extension}`)));
  if (!name.endsWith('-8k') && !['earth-night', 'earth-clouds', 'saturn-rings'].includes(name)) {
    const thumbnail = await sharp(path.join(root, 'assets', `${name}.${extension}`))
      .resize({ width: 128 }).webp({ lossless: true }).toBuffer();
    assets[`${name}-thumbnail`] = await emit(`${name}-thumbnail`, 'webp', thumbnail);
  }
}
const [shell, ...styles] = await Promise.all(['src/shell.html', 'src/style.css', 'src/ui/earthsense.css',
  'src/ui/trajectory.css', 'src/ui/compact.css', 'src/ui/jwst.css'].map(file => readFile(path.join(root, file), 'utf8')));
const html = shell.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => {
  styles.push(css.replace('/* INLINE_CSS */', ''));
  return '/* STYLESHEET */';
}).replace('/* INLINE_ASSETS */', () => `window.ORBIT_ASSETS=${JSON.stringify(assets)};`)
  .replace('<script>/* INLINE_JS */</script>', `<script defer src="${script}"></script>`);
const css = await emit('app', 'css', styles.join('\n'));
const preload = ['earth-day', 'earth-night', 'earth-clouds']
  .map(name => `<link rel="preload" as="image" href="${assets[name]}">`).join('\n');
await writeFile(path.join(dist, 'index.html'), html.replace('/* STYLESHEET */', `<link rel="stylesheet" href="${css}">\n${preload}`));
for (const [from, to] of [['LICENSE', 'LICENSE'], ['NOTICE', 'NOTICE'], ['assets/CREDITS.md', 'CREDITS.md'],
  ['assets/THREE-LICENSE.txt', 'THREE-LICENSE.txt'], ['cover.jpg', 'cover.jpg']]) {
  await copyFile(path.join(root, from), path.join(dist, to));
}
// Retain earlier fingerprinted files so an already-open page survives a later deployment.
for (const file of await readdir(path.join(dist, 'assets'))) {
  const match = /-([a-f0-9]{16})\.(?:js|css|jpg|png|webp)$/.exec(file);
  if (!match) continue;
  const bytes = await readFile(path.join(dist, 'assets', file));
  if (createHash('sha256').update(bytes).digest('hex').slice(0, 16) !== match[1]) {
    throw new Error(`Fingerprint mismatch: ${file}`);
  }
  if (!publicFiles.includes(`assets/${file}`)) publicFiles.push(`assets/${file}`);
}
await writeFile(path.join(root, 'public-files.json'), JSON.stringify(publicFiles, null, 2) + '\n');
console.log(`Built split application: ${publicFiles.length} public files; fingerprinted assets with original image bytes.`);
