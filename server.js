// El cielo de Año Nuevo: página, conector y filtro en un solo programa.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Sala } from './sala.js';

const FOTOS = /(^|\.)(tiktokcdn(-[a-z]+)?\.com|ibyteimg\.com|byteimg\.com|muscdn\.com)$/i;
const igual = (a, b) => { const h = x => createHash('sha256').update(String(x)).digest(); return timingSafeEqual(h(a), h(b)); };
export const usuarioLimpio = s => { const m = String(s || '').trim().replace(/^https?:\/\/(www\.)?tiktok\.com\//i, '').replace(/^@/, '').split(/[/?]/)[0].toLowerCase(); return /^[a-z0-9._]{2,30}$/.test(m) ? m : ''; };

export function iniciar({ puerto = 3000, crear, pin = '', fijo = '', maxSalas = 3, gracia = 60000, sala = {} }) {
  const salas = new Map(), intentos = new Map(), html = readFile(new URL('./public/index.html', import.meta.url));
  const http = createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/salud') { r.end('ok'); return; }
    if (u.pathname === '/foto') return foto(u.searchParams.get('u'), r);
    if (u.pathname !== '/' && u.pathname !== '/index.html') { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    r.end(await html);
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
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 2048 });
  wss.on('connection', (c, q) => {
    let mia = null; c.viva = true; c.on('pong', () => { c.viva = true; }); c.on('error', () => {});
    const ip = String(q.headers['x-forwarded-for'] || q.socket.remoteAddress).split(',')[0];
    const error = t => c.send(JSON.stringify({ k: 'estado', e: 'error', t }));
    c.on('message', b => {
      let m; try { m = JSON.parse(b); } catch { return; } if (m?.k !== 'hola' || mia) return;
      const x = intentos.get(ip) || { n: 0, t: Date.now() }; if (Date.now() - x.t > 600000) { x.n = 0; x.t = Date.now(); }
      if (pin && x.n >= 8) return error('Demasiados intentos con el PIN. Espera unos minutos.');
      if (pin && !igual(m.pin || '', pin)) { x.n++; intentos.set(ip, x); return c.send(JSON.stringify({ k: 'estado', e: 'pin', t: 'Escribe el PIN correcto.' })); }
      const u = usuarioLimpio(fijo || m.usuario); if (!u) return error('Escribe tu usuario de TikTok, sin espacios.');
      let s = salas.get(u);
      if (!s) { if (salas.size >= maxSalas) return error('Ya hay demasiadas cuentas conectadas a la vez.'); s = new Sala(u, crear, sala); salas.set(u, s); }
      clearTimeout(s.fin); s.clientes.add(c); mia = s; c.send(JSON.stringify(s.aviso()));
    });
    c.on('close', () => { if (!mia) return; const s = mia; s.clientes.delete(c); if (!s.clientes.size) s.fin = setTimeout(() => { s.cerrar(); salas.delete(s.usuario); }, gracia); });
  });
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
