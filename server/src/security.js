/**
 * The server's front door: security headers, which websites may call the API, how big a
 * request may be, how fast someone may guess passwords, and how sign-in tokens are checked.
 * index.js calls applySecurity() once, before any routes are mounted.
 */
const crypto = require('crypto');
const cors = require('cors');
const express = require('express');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');

/** Failed sign-in attempts one IP address may make in AUTH_WINDOW_MS before it gets a 429. */
const AUTH_LIMIT = 30;
const AUTH_WINDOW_MS = 15 * 60 * 1000;

/** Largest JSON or form body we read. Photos are resized to ≤1024px (≈560 KB) first, so 2 MB is roomy. */
const BODY_LIMIT = '2mb';

/** The routes where someone types a password, PIN or emailed code. */
const AUTH_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/verify-pin',
  '/api/auth/verify-email',
  '/api/auth/resend-code',
  '/api/auth/request-password-reset',
  '/api/auth/reset-password'
];

/** The iOS and Android apps load the web bundle from these local origins (Capacitor). */
const NATIVE_ORIGINS = ['capacitor://localhost', 'ionic://localhost', 'https://localhost'];

const isProduction = (env) => env.NODE_ENV === 'production';

/**
 * Every website origin allowed to call the API from a browser: the live site (with and
 * without "www"), the Render URL, and the native apps.
 */
const allowedOrigins = (env = process.env) => {
  const origins = new Set(NATIVE_ORIGINS);
  for (const raw of [env.PUBLIC_APP_URL, env.RENDER_EXTERNAL_URL, 'https://www.dexii.net']) {
    if (!raw) continue;
    try {
      const { protocol, host } = new URL(raw);
      origins.add(`${protocol}//${host}`);
      // www.dexii.net and dexii.net are the same site.
      const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
      origins.add(`${protocol}//${twin}`);
    } catch {
      // Ignore a malformed URL in the environment rather than crash at startup.
    }
  }
  return [...origins];
};

/**
 * Whether a browser on `origin` may read API responses (CORS). A request with no Origin
 * header is a same-site page load, a native call or a tool like curl, so it's allowed;
 * CORS only protects people's browsers from other websites. Outside production, any
 * localhost port is allowed for the dev server.
 */
const isAllowedOrigin = (origin, env = process.env) => {
  if (!origin) return true;
  if (allowedOrigins(env).includes(origin)) return true;
  if (!isProduction(env) && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
};

/** CORS settings shared by Express and Socket.io, so both trust the same websites. */
const corsOptions = (env = process.env) => ({
  origin: (origin, callback) => callback(null, isAllowedOrigin(origin, env))
});

const sha256 = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/**
 * The CSP hashes of the inline code in the built index.html: each inline <script> body
 * (the splash and API-base setup, and the postbuild chunk loader), and each inline event
 * handler such as Angular's `onload="this.media='all'"` on the critical-CSS stylesheet.
 * The hashes let exactly that code run without allowing any other inline script.
 */
const inlineScriptHashes = (html = '') => {
  const hashes = new Set();
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(attrs) || !body) continue;
    hashes.add(sha256(body));
  }
  for (const [, , handler] of html.matchAll(/\son[a-z]+\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    hashes.add(sha256(handler));
  }
  return [...hashes];
};

/** Splits inlineScriptHashes into script-body hashes and event-handler hashes. */
const splitHashes = (html = '') => {
  const handlers = new Set(
    [...html.matchAll(/\son[a-z]+\s*=\s*(["'])([\s\S]*?)\1/gi)].map(([, , handler]) => sha256(handler))
  );
  const all = inlineScriptHashes(html);
  return { scripts: all.filter((h) => !handlers.has(h)), handlers: [...handlers] };
};

/**
 * The Content Security Policy: the browser may only run our own scripts (plus the hashed
 * inline ones in index.html), may only talk to our own server, and may not show the site
 * inside another site's frame. Images may come from any https host because older crushes
 * and avatars still point at outside picture services.
 */
const contentSecurityPolicy = (html = '', env = process.env) => {
  const { scripts, handlers } = splitHashes(html);
  const sameSite = allowedOrigins(env).filter((o) => o.startsWith('https://') && o !== 'https://localhost');
  const sockets = sameSite.map((o) => o.replace(/^https:/, 'wss:'));
  // Handlers need 'unsafe-hashes' to be matched by hash. They're also listed in script-src
  // for browsers that don't know script-src-attr yet (older Safari).
  const handlerSources = handlers.length ? ["'unsafe-hashes'", ...handlers] : [];
  const directives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", ...scripts, ...handlerSources],
    scriptSrcAttr: handlers.length ? handlerSources : ["'none'"],
    // Angular adds component styles as <style> tags at runtime, so inline styles must stay allowed.
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
    fontSrc: ["'self'", 'data:'],
    mediaSrc: ["'self'", 'data:', 'blob:'],
    connectSrc: ["'self'", ...sameSite, ...sockets],
    workerSrc: ["'self'"],
    manifestSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"]
  };
  // Local dev runs over plain http, where upgrading requests would break everything.
  if (isProduction(env)) directives.upgradeInsecureRequests = [];
  return directives;
};

/** Checks a sign-in token. Only HS256 tokens signed with our secret pass; "none" and other algorithms are refused. */
const verifyToken = (token) => jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

/**
 * Stops the server from starting in production without a token secret: without one, nobody
 * could sign in, or worse, tokens would be signed with an empty key. A short secret only
 * gets a warning so a deploy can't take the site down.
 */
const assertJwtSecret = (env = process.env) => {
  const secret = String(env.JWT_SECRET || '').trim();
  if (isProduction(env) && !secret) {
    throw new Error('JWT_SECRET must be set in production.');
  }
  if (isProduction(env) && secret.length < 32) {
    console.warn('JWT_SECRET is shorter than 32 characters. Use a long random value.');
  }
};

/**
 * Many handlers answer a crash with `{ message: 'Server error', error: err.message }`. The raw
 * message can reveal database or code details, so in production this drops `error` from any
 * 5xx JSON reply and writes it to the server log instead. The browser still gets `message`.
 */
const hideServerErrorDetails = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && body && typeof body === 'object' && !Array.isArray(body) && 'error' in body) {
      const { error, ...rest } = body;
      console.error(`${req.method} ${req.originalUrl} failed:`, error);
      return json(rest);
    }
    return json(body);
  };
  next();
};

/**
 * Puts all of the above on the Express app: proxy trust (so rate limits see the visitor's real
 * IP behind Render's load balancer), security headers, CORS, hiding crash details in
 * production, body size limits and the sign-in rate limit. `indexHtml` is the built index.html, used to hash its inline scripts.
 */
const applySecurity = (app, { indexHtml = '', env = process.env } = {}) => {
  // On Render a request passes Cloudflare, then Render's load balancer: two proxy hops. Checked
  // live via /api/health's clientIp (with 1 hop it showed a Cloudflare address). TRUST_PROXY
  // can override this in the Render dashboard without a code change.
  const trustProxy = env.TRUST_PROXY !== undefined ? Number(env.TRUST_PROXY) : (isProduction(env) ? 2 : 0);
  app.set('trust proxy', trustProxy);

  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: contentSecurityPolicy(indexHtml, env) },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    // The native apps (capacitor://localhost) load images and files from this server.
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  }));

  app.use(cors(corsOptions(env)));

  if (isProduction(env)) app.use(hideServerErrorDetails);

  app.use(express.json({ limit: BODY_LIMIT }));
  app.use(express.urlencoded({ limit: BODY_LIMIT, extended: true }));

  // Counts only failed attempts (wrong password, bad code), so a busy campus network sharing
  // one IP isn't locked out by people signing in successfully.
  app.use(AUTH_PATHS, rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: AUTH_LIMIT,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message: 'Too many tries from this network. Please wait a few minutes and try again.' }
  }));
};

module.exports = {
  AUTH_LIMIT,
  AUTH_PATHS,
  BODY_LIMIT,
  allowedOrigins,
  isAllowedOrigin,
  corsOptions,
  inlineScriptHashes,
  contentSecurityPolicy,
  verifyToken,
  assertJwtSecret,
  applySecurity
};
