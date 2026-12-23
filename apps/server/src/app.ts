import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { ApiError } from '../../../shared/api.ts';
import { accessHook } from './access.ts';
import { compressApi } from './compress.ts';
import { config } from './config.ts';
import { authRoutes } from './routes/auth.ts';
import { careerRoutes } from './routes/career.ts';
import { cloudAiRoutes } from './routes/cloudAi.ts';
import { matchRoutes } from './routes/matches.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { profileRoutes } from './routes/profiles.ts';
import { settingsRoutes } from './routes/settings.ts';
import { statusRoutes } from './routes/status.ts';
import { transitRoutes } from './routes/transit.ts';
import { telegramRoutes } from './routes/telegram.ts';
import { profileHook } from './tenancy.ts';

/**
 * The web server: access checks, security headers, the API (routes/) and the built UI. It neither listens nor
 * starts the background work (index.ts does both), so tests can call its routes with inject().
 */
export async function buildApp(): Promise<FastifyInstance> {
  // A posting's id is in its routes' paths (source:id): freehire's come from a slug of the title and company, often
  // longer than Fastify's 100 characters, which would answer «Bad Request». No route has a pattern to protect.
  // (In routerOptions: set at the top level, Fastify 5 warns that it goes away in Fastify 6.)
  const app = Fastify({ logger: false, routerOptions: { maxParamLength: 1000 } });

  // This machine gets in freely; any other device on the network needs the password (HTTP Basic auth, the
  // browser shows its own login box), or with AUTH_MODE=household a person signed in. Host, Origin and body type
  // checks against DNS rebinding and cross-site requests: see access.ts. Signed in, each person reaches only their
  // own profiles (tenancy.ts: after the body is read, since some routes name the profile there).
  app.decorateRequest('person', undefined);
  app.addHook('onRequest', accessHook);
  app.addHook('preHandler', profileHook);

  // No other site may frame the UI (from this PC it needs no password: clickjacking), sniff types or get a referrer
  app.addHook('onSend', async (_req, reply) => {
    // The page shows text and links from postings: only this server's own scripts, styles, images and calls
    reply.header('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
      "connect-src 'self'", "font-src 'self'", "manifest-src 'self'", "form-action 'self'",
      "frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'",
    ].join('; '));
    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
  });
  // The API's bigger answers go compressed (brotli or gzip, Node's own zlib)
  app.addHook('onSend', compressApi);

  profileRoutes(app);
  careerRoutes(app);
  cloudAiRoutes(app);
  matchRoutes(app);
  settingsRoutes(app);
  telegramRoutes(app);
  statusRoutes(app);
  notificationRoutes(app);
  transitRoutes(app);
  authRoutes(app);

  // The web UI (production build)
  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Non trovato.' } satisfies ApiError) : reply.sendFile('index.html'),
    );
  }
  return app;
}
