import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const enabled = process.env.ORBIT_PLAYWRIGHT_MODULE && process.env.ORBIT_CHROMIUM_EXECUTABLE;
test('an already-rendered placeholder reallocates GPU storage and displays the downloaded pixels',
  { skip: !enabled }, async () => {
    const { chromium } = createRequire(import.meta.url)(process.env.ORBIT_PLAYWRIGHT_MODULE);
    const bundle = await build({ entryPoints: [fileURLToPath(new URL('./texture-upload.browser.js', import.meta.url))],
      bundle: true, write: false, format: 'iife' });
    const server = createServer((request, response) => {
      response.setHeader('Content-Type', request.url === '/app.js' ? 'application/javascript' : 'text/html');
      response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : '<script src="/app.js"></script>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
      browser = await chromium.launch({ executablePath: process.env.ORBIT_CHROMIUM_EXECUTABLE,
        args: ['--enable-unsafe-swiftshader'] });
      const page = await browser.newPage();
      const errors = [];
      page.on('console', message => { if (/GL_INVALID|overflows texture dimensions/.test(message.text())) errors.push(message.text()); });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.waitForFunction(() => window.result);
      const result = await page.evaluate(() => window.result);
      assert.deepEqual(result.before, [255, 255, 255, 255]);
      assert.deepEqual(result.after, [255, 0, 0, 255]);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
