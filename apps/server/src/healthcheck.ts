// Is the app answering? Docker's HEALTHCHECK and scripts/start.sh run this inside the container:
// exit status 0 when /api/status answers. Standalone on purpose: it loads neither the database nor .env
// (in Docker, .env is already in the environment).

const port = Number(process.env.PORT?.trim()) || 4317;
const host = process.env.HOST?.trim() ?? '';
// 0.0.0.0 and :: listen on every address, this computer's own included; another address is asked directly
const target = ['', '0.0.0.0', '::', 'localhost'].includes(host) ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;

try {
  // /api/status asks the AI too (up to 6 s); any answer below 500 means the server is up (401: asked from a
  // network address, it wants the password)
  const res = await fetch(`http://${target}:${port}/api/status`, { signal: AbortSignal.timeout(10_000) });
  process.exit(res.status < 500 ? 0 : 1);
} catch {
  process.exit(1);
}
