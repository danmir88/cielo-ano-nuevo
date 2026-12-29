// Una sala por cuenta de TikTok: espera a que empiece el live, se conecta, y se recupera sola si se corta.
import { Traductor } from './traductor.js';

const EVENTOS = { chat: 'comentario', gift: 'regalo', like: 'like', member: 'entra', follow: 'sigue', share: 'comparte', roomUser: 'viendo' };
const TEXTO = {
  buscando: 'Buscando el live…', esperando: 'Todavía no estás en vivo. Me conecto solo cuando empieces.', vivo: 'Conectado al live',
  cortado: 'Se cortó. Reconectando…', limite: 'Demasiados intentos seguidos. Reintento en un momento.', usuario: 'TikTok no muestra ningún live en esta cuenta. Me conecto solo cuando empieces. Si ya estás en vivo, revisa que el usuario esté bien escrito.',
  bloqueo: 'TikTok no me dejó revisar tu live esta vez. Reintento solo, no toques nada.',
  terminado: 'El live terminó. Si empiezas otro, me conecto solo.'
};

export class Sala {
  constructor(usuario, crear, { esperaOffline = 30000, base = 2000 } = {}) {
    Object.assign(this, { usuario, crear, esperaOffline, base, clientes: new Set(), estado: 'buscando', fallos: 0, con: null, reloj: null, viva: true, ultimo: Date.now(), nace: Date.now(), cuenta: {}, detalle: '', pasos: [] });
    this.trad = new Traductor(m => this.enviar(m));
    this.pulso = setInterval(() => { this.trad.revisar(); this.vigilar(); }, 2000); this.pulso.unref?.();
    this.conectar();
  }
  enviar(m) { const s = JSON.stringify(m); for (const c of this.clientes) if (c.readyState === 1) c.send(s); }
  anotar(t) { this.pasos.push(`${new Date().toISOString().slice(11, 19)} ${t}`); if (this.pasos.length > 14) this.pasos.shift(); }
  poner(e) { if (e !== this.estado || this.pasos.length === 0) this.anotar(e); this.estado = e; this.enviar(this.aviso()); }
  aviso() { return { k: 'estado', e: this.estado, t: TEXTO[this.estado].replace('…', ''), d: this.detalle }; }
  // Resumen sin nombres ni comentarios, para saber qué falla.
  resumen() { return { estado: this.estado, fallos: this.fallos, pantallas: this.clientes.size, segundos_sin_datos: Math.round((Date.now() - this.ultimo) / 1000), avisos: this.cuenta, enviados_a_la_pagina: this.trad.enviados, sin_traducir: this.trad.perdidos, likes: { mostrados: this.trad.likes.dados, sumados_por_aviso: this.trad.likes.suma, subida_oficial: this.trad.likes.total - (this.trad.likes.inicio || 0) }, causa: this.detalle, pasos: this.pasos }; }
  vigilar() { // una conexión muda durante 90 segundos se da por muerta
    if (this.estado === 'vivo' && Date.now() - this.ultimo > 90000) { this.ultimo = Date.now(); this.caida('cortado'); }
  }
  async conectar() {
    if (!this.viva) return; clearTimeout(this.reloj);
    if (!['esperando', 'terminado', 'usuario', 'bloqueo'].includes(this.estado)) this.poner('buscando');
    const con = this.con = this.crear(this.usuario);
    const mia = f => (...a) => { if (this.con === con && this.viva) f(...a); };
    for (const [ev, tipo] of Object.entries(EVENTOS)) con.on(ev, mia(d => { this.ultimo = Date.now(); this.cuenta[ev] = (this.cuenta[ev] || 0) + 1; try { this.trad.mensaje(tipo, d); } catch (x) { console.error('mensaje', ev, x.message); } }));
    con.on('rawData', mia(() => { this.ultimo = Date.now(); this.cuenta.crudo = (this.cuenta.crudo || 0) + 1; }));
    con.on('error', mia(x => { const y = x?.exception || x; this.anotar('aviso: ' + this.limpio(y)); }));
    con.on('streamEnd', mia(() => this.caida('terminado')));
    con.on('disconnected', mia(() => this.caida('cortado')));
    const antes = this.estado === 'buscando' && this.fallos && this.fallos < 3 ? this.numero : ''; // tras un corte vuelve directo a la misma sala, sin buscarla
    try { const r = await (antes ? con.connect(antes) : con.connect()); if (this.con !== con || !this.viva) { con.disconnect?.().catch?.(() => {}); return; } this.fallos = 0; this.numero = r?.roomId || con.roomId || ''; this.detalle = ''; this.ultimo = Date.now(); this.poner('vivo'); }
    catch (x) { mia(() => this.caida(Sala.causa(x), x))(); }
  }
  limpio(x) { // texto corto del error, sin el usuario ni direcciones ni claves
    const partes = []; for (let y = x, i = 0; y && i < 4; i++) { partes.push(`${y.name && y.name !== 'Error' ? y.name + ': ' : ''}${y.message || y}`); for (const z of y.requestErrs || y.errors || []) partes.push(z?.message || ''); y = y.cause; }
    return partes.join(' | ').replaceAll(this.usuario, 'cuenta').replace(/https?:\/\/[^\s"')]+/g, u => { try { return new URL(u).hostname; } catch { return ''; } }).replace(/[A-Za-z0-9_\-]{32,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 420);
  }
  static causa(x) {
    const s = `${x?.name || ''} ${x?.constructor?.name || ''} ${x?.message || ''}`;
    if (/Offline|isn't online|not online|not live|no longer live/i.test(s)) return 'esperando';
    if (/RateLimit|rate limit|429/i.test(s)) return 'limite';
    if (/InvalidUniqueId|not found|19881007/i.test(s)) return 'usuario'; // también sale cuando la cuenta nunca hizo un live
    if (/Room ID from all sources|blocked|403/i.test(s)) return 'bloqueo';
    return 'cortado';
  }
  caida(e, x) {
    const con = this.con; this.con = null; Promise.resolve(con?.disconnect?.()).catch(() => {});
    if (x) { this.detalle = e === 'esperando' ? '' : this.limpio(x); this.anotar(this.limpio(x)); console.log(e, this.limpio(x)); }
    if (e !== 'cortado') this.numero = '';
    this.poner(e); this.fallos++;
    const s = e === 'esperando' || e === 'terminado' ? this.esperaOffline : e === 'limite' ? 60000 : e === 'usuario' ? this.esperaOffline : e === 'bloqueo' ? Math.min(60000, 15000 * this.fallos) : Math.min(30000, this.base * 2 ** Math.min(4, this.fallos - 1));
    clearTimeout(this.reloj); this.reloj = setTimeout(() => this.conectar(), s);
  }
  cerrar() { this.viva = false; clearTimeout(this.reloj); clearInterval(this.pulso); const c = this.con; this.con = null; Promise.resolve(c?.disconnect?.()).catch(() => {}); }
}
