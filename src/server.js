// Servidor local: página do celular (mesma rede Wi-Fi) + endpoints dos ganchos do Claude Code.
// Nada passa por nuvem. O celular precisa do token (vem no QR code) e os ganchos só aceitam 127.0.0.1.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const WEB = path.join(__dirname, '..', 'web');
const THEME_JS = path.join(__dirname, '..', 'ui', 'theme.js');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function safeEq(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function cookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// Só o próprio PC e aparelhos da rede local (Wi-Fi de casa) podem falar com o Hub, nunca um endereço da internet.
function isLan(req) {
  const a = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (a === '127.0.0.1' || a === '::1') return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (m) {
    const x = +m[1], y = +m[2];
    return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  return /^(fe80|fc|fd)/i.test(a);
}

function readBody(req, limit = 2e6) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > limit) { reject(new Error('grande demais')); req.destroy(); } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const MEDIA = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// Envia o arquivo com suporte a "Range" (o Safari do iPhone exige isso para tocar vídeo e pular partes)
function streamFile(req, res, file, download) {
  const size = fs.statSync(file).size;
  const type = MEDIA[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const base = {
    'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff',
    ...(download ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}` } : {}),
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start, end;
    if (m[1]) { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; } else { start = Math.max(0, size - +m[2]); end = size - 1; }
    if (start > end || start >= size) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...base, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, 'content-length': size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

function phoneState(st) {
  // o celular não precisa do histórico longo
  if (!st.system) return st;
  const h = st.system.hist;
  const cut = (a) => a.slice(-60);
  return { ...st, system: { ...st.system, hist: { cpu: cut(h.cpu), ram: cut(h.ram), gpu: cut(h.gpu), down: cut(h.down), up: cut(h.up) } } };
}

function createServer(hub) {
  const clients = new Set();
  const token = () => hub.cfg.token;
  const authed = (req, url) => safeEq(cookie(req, 'hub'), token()) || safeEq(req.headers['x-hub-token'], token()) || safeEq(url.searchParams.get('t'), token());

  hub.on('state', (st) => {
    if (!clients.size) return;
    const data = `event: state\ndata: ${JSON.stringify(phoneState(st))}\n\n`;
    for (const c of clients) c.write(data);
  });
  const push = (ev) => (payload) => {
    const data = `event: ${ev}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const c of clients) c.write(data);
  };
  hub.on('approval', push('approval'));
  hub.on('notice', push('notice'));
  hub.on('decided', push('decided'));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (!isLan(req)) { req.socket.destroy(); return; }
    try {
      // ---------- ganchos do Claude Code (só desta máquina) ----------
      if (p.startsWith('/hook/')) {
        if (!isLocal(req) || !safeEq(req.headers['x-hub-token'], token())) return send(res, 403, { error: 'proibido' });
        const body = await readBody(req);
        if (p === '/hook/permission') {
          let done = false;
          const id = hub.requestPermission(body, (r) => {
            if (done) return;
            done = true;
            send(res, 200, r);
          });
          // se o Claude cancelar o pedido (gancho encerrado), tira da ilha e do celular
          res.on('close', () => { if (!done && id) { done = true; hub.cancel(id); } });
          return;
        }
        if (p === '/hook/statusline') { hub.onStatusline(body); return send(res, 200, { ok: true }); }
        if (p === '/hook/session') { hub.emit('show', { reason: 'session', cwd: body.cwd }); return send(res, 200, { ok: true }); }
        return send(res, 404, { error: 'não encontrado' });
      }

      // ---------- pareamento do celular ----------
      if (p === '/' && url.searchParams.get('t')) {
        if (!safeEq(url.searchParams.get('t'), token())) return send(res, 403, 'Token inválido. Escaneie o QR code de novo no PC.', 'text/plain; charset=utf-8');
        return send(res, 302, '', 'text/plain', {
          'set-cookie': `hub=${token()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`,
          location: '/',
        });
      }

      // ---------- arquivos da página ----------
      if (req.method === 'GET' && p === '/theme.js') return send(res, 200, fs.readFileSync(THEME_JS), TYPES['.js']);
      if (req.method === 'GET' && !p.startsWith('/api/')) {
        const file = p === '/' ? 'index.html' : p.slice(1);
        const full = path.normalize(path.join(WEB, file));
        if (!full.startsWith(WEB) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return send(res, 404, 'não encontrado', 'text/plain');
        return send(res, 200, fs.readFileSync(full), TYPES[path.extname(full)] || 'application/octet-stream');
      }

      // ---------- API (precisa do token) ----------
      if (!authed(req, url)) return send(res, 401, { error: 'não pareado' });

      if (p === '/api/state') return send(res, 200, phoneState(hub.state()));

      if (p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        res.write(`retry: 2000\nevent: state\ndata: ${JSON.stringify(phoneState(hub.state()))}\n\n`);
        clients.add(res);
        const ka = setInterval(() => res.write(': ping\n\n'), 15000);
        req.on('close', () => { clearInterval(ka); clients.delete(res); });
        return;
      }

      if (p === '/api/art') {
        const art = hub.mediaArt();
        const m = art && art.match(/^data:([^;]+);base64,(.+)$/);
        if (!m) return send(res, 404, '');
        return send(res, 200, Buffer.from(m[2], 'base64'), m[1], { 'cache-control': 'private, max-age=600' });
      }

      if (p === '/api/messages') return send(res, 200, hub.claude.messages(url.searchParams.get('id') || ''));

      // prévias: só arquivos que o vigia da pasta de exportados conhece (nunca um caminho qualquer)
      if (p === '/api/files') return send(res, 200, hub.exports.recent(30));
      if (p === '/api/thumb') {
        const it = hub.exports.byId(url.searchParams.get('id') || '');
        if (!it || !it.thumb || !fs.existsSync(it.thumb)) return send(res, 404, '');
        const ext = path.extname(it.thumb).toLowerCase();
        return send(res, 200, fs.readFileSync(it.thumb), ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg', { 'cache-control': 'private, max-age=3600' });
      }
      if (p === '/api/file') {
        const it = hub.exports.byId(url.searchParams.get('id') || '');
        if (!it || !fs.existsSync(it.path)) return send(res, 404, { error: 'arquivo não encontrado' });
        return streamFile(req, res, it.path, url.searchParams.get('dl') === '1');
      }

      if (req.method === 'POST') {
        const body = await readBody(req, 10000);
        if (p === '/api/decide') return send(res, 200, { ok: hub.decide(body.id, body.behavior, body.via === 'island' ? 'island' : 'phone') });
        if (p === '/api/media') { hub.system.mediaCommand(body.cmd); return send(res, 200, { ok: true }); }
        if (p === '/api/settings') return send(res, 200, { ok: true, settings: hub.setSettings(body) && hub.state().settings });
        if (p === '/api/pushward') {
          try { return send(res, 200, { ok: true, pushward: hub.setPushward(body) }); } catch (e) { return send(res, 200, { ok: false, error: String(e.message || e) }); }
        }
        if (p === '/api/pushward/test') {
          try { await hub.pushward.test(); return send(res, 200, { ok: true }); } catch (e) { return send(res, 200, { ok: false, error: String(e.message || e) }); }
        }
        if (p === '/api/city') {
          try { return send(res, 200, { ok: true, ...(await hub.setCity(body.name)) }); } catch (e) { return send(res, 200, { ok: false, error: String(e.message || e) }); }
        }
      }
      return send(res, 404, { error: 'não encontrado' });
    } catch (e) {
      if (!res.headersSent) send(res, 500, { error: String(e.message || e) });
    }
  });

  server.requestTimeout = 0; // pedidos de permissão podem esperar vários minutos
  server.headersTimeout = 20000;
  server.keepAliveTimeout = 5000;
  return server;
}

module.exports = { createServer };
