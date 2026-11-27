import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createServer as createHttpsServer } from "node:https";
import { readFileSync } from "node:fs";
import type { lookup } from "node:dns";
import { createPinhaozhanTransport } from "../src/pinhaozhan-transport.js";
const fetchWith = (url: string, dispatcher: unknown, init: RequestInit = {}) =>
  fetch(url, { ...init, dispatcher } as RequestInit);

test("parallel DNS attempts keep their own failed address", async () => {
  const counts = new Map<string, number>();
  let requests = 0;
  const server = createServer((_q, r) => {
    requests++;
    r.setHeader("Connection", "close");
    r.end("ok");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const resolver = ((host: string, _o: unknown, cb: any) => {
    counts.set(host, (counts.get(host) ?? 0) + 1);
    setImmediate(() => cb(null, [
      { address: host === "alpha.test" ? "127.0.0.2" : "127.0.0.3", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]));
  }) as typeof lookup;
  const t = createPinhaozhanTransport(resolver);
  try {
    const port = (server.address() as any).port;
    const results = await Promise.all(["alpha.test", "beta.test"].map(async host =>
      (await fetchWith(`http://${host}:${port}`, t.readonly)).text()));
    assert.deepEqual(results, ["ok", "ok"]);
    assert.equal(requests, 2);
    assert.deepEqual([...counts.values()], [2, 2]);
  } finally {
    await t.agent.destroy();
    await new Promise<void>(r => server.close(() => r()));
  }
});

test("trusted TLS sockets resume sessions after HTTP connection close", {
  skip: !process.env.PINHAOZHAN_TEST_TLS_CERT || !process.env.PINHAOZHAN_TEST_TLS_KEY,
}, async () => {
  // Generated test-only certificate; trust it via NODE_EXTRA_CA_CERTS at startup.
  // TLS1.2 makes the session available before close, without timer-based waits.
  const server = createHttpsServer({
    key: readFileSync(process.env.PINHAOZHAN_TEST_TLS_KEY!),
    cert: readFileSync(process.env.PINHAOZHAN_TEST_TLS_CERT!),
    minVersion: "TLSv1.2", maxVersion: "TLSv1.2",
  }, (_q, r) => { r.setHeader("Connection", "close"); r.end("ok"); });
  const resumed: boolean[] = [];
  server.on("secureConnection", socket => resumed.push(socket.isSessionReused()));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let lookups = 0;
  const resolver = ((_h: unknown, _o: unknown, cb: any) => {
    lookups++;
    cb(null, [{ address: "127.0.0.1", family: 4 }]);
  }) as typeof lookup;
  const t = createPinhaozhanTransport(resolver);
  try {
    const url = `https://provider.test:${(server.address() as any).port}`;
    for (let n = 0; n < 3; n++) assert.equal(await (await fetchWith(url, t.readonly)).text(), "ok");
    assert.equal(lookups, 3, "fresh DNS lookup on every new socket");
    assert.deepEqual(resumed, [false, true, true]);
    await assert.rejects(
      fetchWith(`https://wrong.test:${(server.address() as any).port}`, t.readonly),
      (error: any) => error.cause?.code === "ERR_TLS_CERT_ALTNAME_INVALID",
    );
    assert.equal(lookups, 4, "certificate rejection must not retry or disable TLS validation");
  } finally {
    await t.agent.destroy();
    await new Promise<void>(r => server.close(() => r()));
  }
});
test("real sockets: readonly GET changes DNS address once; POST uses healthy address without resubmission", async () => {
  let requests = 0,
    posts = 0,
    lookups = 0;
  const server = createServer((req, res) => {
    requests++;
    if (req.method === "POST") posts++;
    res.setHeader("Connection", "close");
    res.end('{"success":true}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const resolver = ((_h: unknown, _o: unknown, cb: any) => {
    lookups++;
    cb(null, [
      { address: "127.0.0.2", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
  }) as typeof lookup;
  const transport = createPinhaozhanTransport(resolver),
    url = `http://provider.test:${(server.address() as any).port}`;
  try {
    assert.equal(
      (await (await fetchWith(url, transport.readonly)).json()).success,
      true,
    );
    assert.equal(lookups, 2);
    assert.equal(requests, 1);
    await (
      await fetchWith(url, transport.agent, {
        method: "POST",
        body: "synthetic",
      })
    ).text();
    assert.equal(posts, 1);
    assert.equal(lookups, 3);
    assert.equal(requests, 2);
  } finally {
    await transport.agent.destroy();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test("all routes unavailable: GET capped at two connections, inference POST one connection; abort never retries", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as any).port;
  await new Promise<void>((r) => server.close(() => r()));
  let n = 0;
  const resolver = ((_h: unknown, _o: unknown, cb: any) => {
    n++;
    cb(null, [
      { address: "127.0.0.2", family: 4 },
      { address: "127.0.0.3", family: 4 },
    ]);
  }) as typeof lookup;
  const t = createPinhaozhanTransport(resolver),
    url = `http://provider.test:${port}`;
  try {
    await assert.rejects(fetchWith(url, t.readonly));
    assert.equal(n, 2);
    await assert.rejects(
      fetchWith(url, t.agent, { method: "POST", body: "synthetic" }),
    );
    assert.equal(n, 3);
    await assert.rejects(
      fetchWith(url, t.readonly, { signal: AbortSignal.abort() }),
    );
    assert.equal(n, 3);
  } finally {
    await t.agent.destroy();
  }
});
test("HTTP errors are returned once, not retried or treated as an address failure", async () => {
  let n = 0;
  const s = createServer((_q, r) => {
    n++;
    r.writeHead(503);
    r.end("unavailable");
  });
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const resolver = ((_h: unknown, _o: unknown, cb: any) =>
      cb(null, [{ address: "127.0.0.1", family: 4 }])) as typeof lookup,
    t = createPinhaozhanTransport(resolver);
  try {
    const r = await fetchWith(
      `http://provider.test:${(s.address() as any).port}`,
      t.readonly,
    );
    assert.equal(r.status, 503);
    await r.text();
    assert.equal(n, 1);
  } finally {
    await t.agent.destroy();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

for (const phase of ["headers", "body"] as const) {
  test(`abort after DNS fallback stops a stalled ${phase} response`, async () => {
    let requests = 0;
    const server = createServer((_q, r) => {
      requests++;
      if (phase === "body") {
        r.writeHead(200, { "content-type": "application/json" });
        r.write('{"unfinished":');
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const resolver = ((_h: unknown, _o: unknown, cb: any) => cb(null, [
      { address: "127.0.0.2", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ])) as typeof lookup;
    const t = createPinhaozhanTransport(resolver);
    let guard: ReturnType<typeof setTimeout> | undefined;
    try {
      const start = Date.now();
      const request = fetchWith(`http://provider.test:${(server.address() as any).port}`,
        t.readonly, { signal: AbortSignal.timeout(1000) }).then(r => r.text());
      const timeout = new Promise<never>((_resolve, reject) => {
        guard = setTimeout(() => reject(new Error("Abort was not propagated")), 2500);
      });
      await assert.rejects(Promise.race([request, timeout]), error =>
        error instanceof Error && error.name === "TimeoutError");
      assert.ok(Date.now() - start < 2000);
      assert.equal(requests, 1);
    } finally {
      clearTimeout(guard);
      await t.agent.destroy();
      server.closeAllConnections();
      await new Promise<void>(r => server.close(() => r()));
    }
  });
}
