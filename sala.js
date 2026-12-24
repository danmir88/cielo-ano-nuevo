// Una sala por cuenta de TikTok: espera a que empiece el live, se conecta, y se recupera sola si se corta.
import { Traductor } from './traductor.js';

const EVENTOS = { chat: 'comentario', gift: 'regalo', like: 'like', member: 'entra', follow: 'sigue', share: 'comparte', roomUser: 'viendo' };
const TEXTO = {
  buscando: 'Buscando el live…', esperando: 'Todavía no estás en vivo. Me conecto solo cuando empieces.', vivo: 'Conectado al live',
  cortado: 'Se cortó. Reconectando…', limite: 'Demasiados intentos seguidos. Reintento en un momento.', usuario: 'No encuentro esa cuenta. Revisa el usuario.',
  terminado: 'El live terminó. Si empiezas otro, me conecto solo.'
};

export class Sala {
  constructor(usuario, crear, { esperaOffline = 30000, base = 2000 } = {}) {
    Object.assign(this, { usuario, crear, esperaOffline, base, clientes: new Set(), estado: 'buscando', fallos: 0, con: null, reloj: null, viva: true, ultimo: Date.now() });
    this.trad = new Traductor(m => this.enviar(m));
    this.pulso = setInterval(() => { this.trad.revisar(); this.vigilar(); }, 2000); this.pulso.unref?.();
    this.conectar();
  }
  enviar(m) { const s = JSON.stringify(m); for (const c of this.clientes) if (c.readyState === 1) c.send(s); }
  poner(e) { this.estado = e; this.enviar(this.aviso()); }
  aviso() { return { k: 'estado', e: this.estado, t: TEXTO[this.estado].replace('…', '') }; }
  vigilar() { // una conexión muda durante 90 segundos se da por muerta
    if (this.estado === 'vivo' && Date.now() - this.ultimo > 90000) { this.ultimo = Date.now(); this.caida('cortado'); }
  }
  async conectar() {
    if (!this.viva) return; clearTimeout(this.reloj);
    if (this.estado !== 'esperando' && this.estado !== 'terminado') this.poner('buscando');
    const con = this.con = this.crear(this.usuario);
    const mia = f => (...a) => { if (this.con === con && this.viva) f(...a); };
    for (const [ev, tipo] of Object.entries(EVENTOS)) con.on(ev, mia(d => { this.ultimo = Date.now(); try { this.trad.mensaje(tipo, d); } catch (x) { console.error('mensaje', ev, x.message); } }));
    con.on('rawData', mia(() => { this.ultimo = Date.now(); }));
    con.on('error', () => {});
    con.on('streamEnd', mia(() => this.caida('terminado')));
    con.on('disconnected', mia(() => this.caida('cortado')));
    try { await con.connect(); if (this.con !== con || !this.viva) { con.disconnect?.().catch?.(() => {}); return; } this.fallos = 0; this.ultimo = Date.now(); this.poner('vivo'); }
    catch (x) { mia(() => this.caida(Sala.causa(x), x))(); }
  }
  static causa(x) {
    const s = `${x?.name || ''} ${x?.constructor?.name || ''} ${x?.message || ''}`;
    if (/Offline|isn't online|not online|not live|no longer live/i.test(s)) return 'esperando';
    if (/RateLimit|rate limit|429/i.test(s)) return 'limite';
    if (/InvalidUniqueId|not found|19881007/i.test(s)) return 'usuario';
    return 'cortado';
  }
  caida(e, x) {
    const con = this.con; this.con = null; Promise.resolve(con?.disconnect?.()).catch(() => {});
    if (x) console.log(this.usuario, e, x.message || x);
    this.poner(e); this.fallos++;
    const s = e === 'esperando' || e === 'terminado' ? this.esperaOffline : e === 'limite' ? 60000 : e === 'usuario' ? 60000 : Math.min(30000, this.base * 2 ** Math.min(4, this.fallos - 1));
    clearTimeout(this.reloj); this.reloj = setTimeout(() => this.conectar(), s);
  }
  cerrar() { this.viva = false; clearTimeout(this.reloj); clearInterval(this.pulso); const c = this.con; this.con = null; Promise.resolve(c?.disconnect?.()).catch(() => {}); }
}
