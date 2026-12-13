const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const {
  isAllowedOrigin,
  inlineScriptHashes,
  contentSecurityPolicy,
  applySecurity,
  verifyToken,
  assertJwtSecret,
  AUTH_LIMIT
} = require('../src/security');

const PROD = { NODE_ENV: 'production', PUBLIC_APP_URL: 'https://www.dexii.net' };
const DEV = { NODE_ENV: 'development' };

describe('which websites may call the API', () => {
  test('lets in the live site, both spellings of the domain', () => {
    assert.ok(isAllowedOrigin('https://www.dexii.net', PROD));
    assert.ok(isAllowedOrigin('https://dexii.net', PROD));
  });

  test('lets in the iOS and Android apps', () => {
    assert.ok(isAllowedOrigin('capacitor://localhost', PROD));
    assert.ok(isAllowedOrigin('https://localhost', PROD));
  });

  test('lets in requests that send no Origin (same-site page loads, curl, native push)', () => {
    assert.ok(isAllowedOrigin(undefined, PROD));
  });

  test('turns away any other website', () => {
    assert.ok(!isAllowedOrigin('https://evil.example', PROD));
    assert.ok(!isAllowedOrigin('https://www.dexii.net.evil.example', PROD));
  });

  test('only allows the local dev server outside production', () => {
    assert.ok(!isAllowedOrigin('http://localhost:4200', PROD));
    assert.ok(isAllowedOrigin('http://localhost:4200', DEV));
  });
});

describe('content security policy', () => {
  const html = `<html><head>
<link rel="stylesheet" href="styles.css" media="print" onload="this.media='all'">
<script>window.a = 1;</script>
<script src="main.js" type="module"></script>
</head><body><script>
  boot();
</script></body></html>`;
  const sha = (s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;

  test('hashes every inline script and inline handler, but not external scripts', () => {
    const hashes = inlineScriptHashes(html);
    assert.deepStrictEqual(hashes.sort(), [
      sha('window.a = 1;'),
      sha('\n  boot();\n'),
      sha("this.media='all'")
    ].sort());
  });

  test('only runs our own scripts and blocks framing and plugins', () => {
    const d = contentSecurityPolicy(html, PROD);
    assert.ok(d.scriptSrc.includes("'self'"));
    assert.ok(!d.scriptSrc.includes("'unsafe-inline'"));
    assert.ok(d.scriptSrc.includes(sha('window.a = 1;')));
    // The stylesheet onload handler needs 'unsafe-hashes' to be allowed by its hash.
    assert.ok(d.scriptSrcAttr.includes("'unsafe-hashes'"));
    assert.ok(d.scriptSrcAttr.includes(sha("this.media='all'")));
    assert.deepStrictEqual(d.frameAncestors, ["'none'"]);
    assert.deepStrictEqual(d.objectSrc, ["'none'"]);
    assert.ok(d.connectSrc.includes('wss://www.dexii.net'));
  });
});

describe('sign-in tokens', () => {
  const env = process.env.JWT_SECRET;
  before(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123'; });
  after(() => { process.env.JWT_SECRET = env; });

  test('accepts a token we signed', () => {
    const token = jwt.sign({ id: 'u1' }, process.env.JWT_SECRET);
    assert.strictEqual(verifyToken(token).id, 'u1');
  });

  test('refuses an unsigned token', () => {
    const unsigned = jwt.sign({ id: 'u1' }, null, { algorithm: 'none' });
    assert.throws(() => verifyToken(unsigned));
  });

  test('refuses a token signed with a different algorithm', () => {
    const other = jwt.sign({ id: 'u1' }, process.env.JWT_SECRET, { algorithm: 'HS512' });
    assert.throws(() => verifyToken(other));
  });

  test('the auth middleware refuses an unsigned token', () => {
    const auth = require('../src/middleware/auth');
    const unsigned = jwt.sign({ id: 'u1' }, null, { algorithm: 'none' });
    let status = 200;
    let nextCalled = false;
    auth({ header: () => unsigned }, { status: (s) => { status = s; return { json: () => {} }; } }, () => { nextCalled = true; });
    assert.strictEqual(status, 401);
    assert.ok(!nextCalled);
  });

  test('production refuses to start without a secret', () => {
    assert.throws(() => assertJwtSecret({ NODE_ENV: 'production' }));
    assert.throws(() => assertJwtSecret({ NODE_ENV: 'production', JWT_SECRET: '  ' }));
    assert.doesNotThrow(() => assertJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32) }));
    assert.doesNotThrow(() => assertJwtSecret({ NODE_ENV: 'development' }));
  });
});

describe('the hardened app', () => {
  let server;
  let base;

  before(async () => {
    const app = express();
    applySecurity(app, { indexHtml: '<script>boot()</script>', env: PROD });
    app.post('/api/auth/login', (req, res) => res.status(400).json({ message: 'nope' }));
    app.post('/api/echo', (req, res) => res.json({ size: JSON.stringify(req.body).length }));
    app.get('/api/ping', (req, res) => res.json({ ok: true }));
    app.get('/api/whoami', (req, res) => res.json({ ip: req.ip }));
    app.get('/api/broken', (req, res) => res.status(500).json({ message: 'Server error', error: 'E11000 duplicate key users.email' }));
    await new Promise((resolve) => { server = app.listen(0, resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  test('sends the security headers', async () => {
    const res = await fetch(`${base}/api/ping`);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(res.headers.get('strict-transport-security'), /max-age=\d+/);
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(res.headers.get('x-powered-by'), null);
  });

  test('does not hand CORS access to other websites', async () => {
    const res = await fetch(`${base}/api/ping`, { headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(res.headers.get('access-control-allow-origin'), null);
  });

  test('does give CORS access to the native app', async () => {
    const res = await fetch(`${base}/api/ping`, { headers: { Origin: 'capacitor://localhost' } });
    assert.strictEqual(res.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  });

  test('accepts a normal photo-sized body', async () => {
    const res = await fetch(`${base}/api/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'a'.repeat(600_000) })
    });
    assert.strictEqual(res.status, 200);
  });

  test('rejects a huge body instead of reading it', async () => {
    const res = await fetch(`${base}/api/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ junk: 'a'.repeat(3 * 1024 * 1024) })
    });
    assert.strictEqual(res.status, 413);
  });

  // On Render, requests pass through Cloudflare and then Render's load balancer: two hops.
  // The visitor is the address Cloudflare saw, so a forged X-Forwarded-For entry is ignored.
  test('sees the real visitor behind Cloudflare and Render', async () => {
    const res = await fetch(`${base}/api/whoami`, { headers: { 'X-Forwarded-For': '6.6.6.6, 136.38.213.88, 172.64.217.202' } });
    assert.strictEqual((await res.json()).ip, '136.38.213.88');
  });

  test('never sends internal error details to the browser in production', async () => {
    const original = console.error;
    console.error = () => {};
    const res = await fetch(`${base}/api/broken`);
    console.error = original;
    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(await res.json(), { message: 'Server error' });
  });

  test('slows down repeated sign-in attempts from one address', async () => {
    let last;
    for (let i = 0; i <= AUTH_LIMIT; i += 1) {
      last = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    }
    assert.strictEqual(last.status, 429);
    // Ordinary API calls are not caught by the sign-in limit.
    const ping = await fetch(`${base}/api/ping`);
    assert.strictEqual(ping.status, 200);
  });
});

// The old placeholder vault upload wrote any image to the server's disk and replied with the
// server's file path. Nothing in the app used it, so it's gone rather than patched.
test('there is no file upload endpoint on the server', () => {
  const fs = require('fs');
  const path = require('path');
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'src', 'routes', 'vault.js')));
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.ok(!index.includes("routes/vault"));
});
