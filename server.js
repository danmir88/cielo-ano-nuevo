// El cielo de Año Nuevo: página, conector y filtro en un solo programa.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Sala } from './sala.js';

const FOTOS = /(^|\.)(tiktokcdn(-[a-z]+)?\.com|ibyteimg\.com|byteimg\.com|muscdn\.com)$/i;
const SUELTOS = { '/manifest.webmanifest': 'application/manifest+json', '/icono-180.png': 'image/png', '/icono-192.png': 'image/png', '/icono-512.png': 'image/png', '/micro.webmanifest': 'application/manifest+json', '/micro-180.png': 'image/png', '/micro-192.png': 'image/png', '/micro-512.png': 'image/png' };
const igual = (a, b) => { const h = x => createHash('sha256').update(String(x)).digest(); return timingSafeEqual(h(a), h(b)); };
export const usuarioLimpio = s => { const m = String(s || '').trim().replace(/^https?:\/\/(www\.)?tiktok\.com\//i, '').replace(/^@/, '').split(/[/?]/)[0].toLowerCase(); return /^[a-z0-9._]{2,30}$/.test(m) ? m : ''; };

export function iniciar({ puerto = 3000, crear, pin = '', fijo = '', maxSalas = 3, gracia = 60000, sala = {} }) {
  const pasadas = []; // resúmenes de las últimas conexiones cerradas
  const salas = new Map(), intentos = new Map(), html = readFile(new URL('./public/index.html', import.meta.url)), micro = readFile(new URL('./public/micro.html', import.meta.url));
  const http = createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/salud') { r.end('ok'); return; }
    if (u.pathname === '/diagnostico') { r.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); r.end(JSON.stringify({ version: 12, salas: [...salas.values()].map(s => s.resumen()), anteriores: pasadas }, null, 1)); return; }
    if (u.pathname === '/sigo') { r.writeHead(204); r.end(); return; }
    if (u.pathname === '/flujo' && q.method === 'POST') return flujo(q, r);
    if (u.pathname === '/foto') return foto(u.searchParams.get('u'), r);
    if (u.pathname === '/micro-voz.js') { r.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'public, max-age=86400' }); r.end(await readFile(new URL('./public/micro-voz.js.gz', import.meta.url))); return; }
    const suelto = SUELTOS[u.pathname];
    if (suelto) { r.writeHead(200, { 'content-type': suelto, 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' }); r.end(await readFile(new URL('./public' + u.pathname, import.meta.url))); return; }
    const esMicro = /^\/micro\/?$/.test(u.pathname);
    if (!esMicro && u.pathname !== '/' && u.pathname !== '/index.html') { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    r.end(await (esMicro ? micro : html));
  });
  // Respaldo para las fotos que el navegador no pueda abrir directo; solo acepta los servidores de fotos de TikTok.
  async function foto(s, r) {
    try {
      const u = new URL(s); if (u.protocol !== 'https:' || u.port || !FOTOS.test(u.hostname)) throw 0;
      const f = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(6000) }), tipo = f.headers.get('content-type') || '';
      if (!f.ok || !/^image\/(jpe?g|png|webp|gif)/i.test(tipo)) throw 0;
      const b = Buffer.from(await f.arrayBuffer()); if (b.length > 2e6) throw 0;
      r.writeHead(200, { 'content-type': tipo, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' }); r.end(b);
    } catch { r.writeHead(404); r.end(); }
  }
  const ipDe = q => String(q.headers['x-forwarded-for'] || q.socket.remoteAddress).split(',')[0];
  // Une un cliente a su sala. Sirve igual para los dos canales: WebSocket y flujo web.
  function entrar(m, ip, c) {
    const error = t => { c.send(JSON.stringify({ k: 'estado', e: 'error', t })); return null; };
    const x = intentos.get(ip) || { n: 0, t: Date.now() }; if (Date.now() - x.t > 600000) { x.n = 0; x.t = Date.now(); }
    if (pin && x.n >= 8) return error('Demasiados intentos con el PIN. Espera unos minutos.');
    if (pin && !igual(m?.pin || '', pin)) { if (m?.pin) { x.n++; intentos.set(ip, x); if (intentos.size > 2000) intentos.delete(intentos.keys().next().value); } c.send(JSON.stringify({ k: 'estado', e: 'pin', t: m?.pin ? 'Ese PIN no es correcto.' : 'Escribe el PIN que pusiste en Render.' })); return null; }
    const u = usuarioLimpio(fijo || m?.usuario); if (!u) return error('Escribe tu usuario de TikTok, sin espacios.');
    let s = salas.get(u);
    if (!s) { if (salas.size >= maxSalas) return error('Ya hay demasiadas cuentas conectadas a la vez.'); s = new Sala(u, crear, sala); salas.set(u, s); }
    clearTimeout(s.fin); s.clientes.add(c); c.send(JSON.stringify(s.aviso())); return s;
  }
  function salir(s, c) { if (!s) return; s.clientes.delete(c); if (!s.clientes.size) { clearTimeout(s.fin); s.fin = setTimeout(() => { pasadas.unshift(s.resumen()); pasadas.length = Math.min(pasadas.length, 3); s.cerrar(); salas.delete(s.usuario); }, gracia); } }

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 2048 });
  wss.on('connection', (c, q) => {
    let mia = null; c.viva = true; c.on('pong', () => { c.viva = true; }); c.on('error', () => {}); const ip = ipDe(q);
    c.on('message', b => { let m; try { m = JSON.parse(b); } catch { return; } if (m?.k === 'hola' && !mia) mia = entrar(m, ip, c); });
    c.on('close', () => salir(mia, c));
  });
  // Canal de respaldo: una respuesta web que no termina, con un aviso por línea.
  async function flujo(q, r) {
    let b = ''; try { for await (const x of q) { b += x; if (b.length > 2048) throw 0; } b = JSON.parse(b); } catch { r.writeHead(400); r.end(); return; }
    r.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    const c = { get readyState() { return r.writableEnded || r.destroyed ? 3 : 1; }, send: s => { r.write(s + '\n'); } };
    r.write(' '.repeat(2048) + '\n'); const s = entrar(b, ipDe(q), c); if (!s) { r.end(); return; }
    const p = setInterval(() => r.write('\n'), 15000); r.on('close', () => { clearInterval(p); salir(s, c); });
  }
  const latido = setInterval(() => { for (const c of wss.clients) { if (!c.viva) { c.terminate(); continue; } c.viva = false; c.ping(); } }, 25000);
  return new Promise(ok => http.listen(puerto, () => ok({ puerto: http.address().port, salas, cerrar() { clearInterval(latido); for (const s of salas.values()) { clearTimeout(s.fin); s.cerrar(); } for (const c of wss.clients) c.terminate(); http.close(); } })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { TikTokLiveConnection } = await import('tiktok-live-connector');
  const e = process.env, crear = u => new TikTokLiveConnection(u, { processInitialData: false, enableExtendedGiftInfo: false });
  const s = await iniciar({ puerto: Number(e.PORT) || 3000, crear, pin: e.PIN || '', fijo: e.USUARIO || '' });
  console.log(`Listo en el puerto ${s.puerto}`);
  process.on('unhandledRejection', x => console.error('aviso', x?.message || x));
}
