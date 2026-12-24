// Convierte los mensajes de TikTok en avisos cortos que la página entiende.
// Tipos: comentario, regalo, combo, like, entra, sigue, comparte, viendo
export function persona(u) {
  if (!u) return null;
  const fotos = [u.avatarMedium, u.avatarThumb, u.avatarLarge, u.profilePictureMedium, u.profilePicture, u.profilePictureLarge]
    .flatMap(i => [i?.urlList, i?.url, i?.urls, i?.mUrls].find(l => l?.length) || []).filter(x => typeof x === 'string' && x.startsWith('https://'));
  // primero los formatos que todos los navegadores abren
  fotos.sort((a, b) => /hei[cf]/i.test(a) - /hei[cf]/i.test(b));
  const id = [u.username, u.displayId, u.uniqueId, u.id, u.userId].map(x => String(x ?? '')).find(x => x && x !== '0') || '';
  return id ? { id, n: String(u.nickname || id).slice(0, 40), f: [...new Set(fotos)].slice(0, 2) } : null;
}

export class Traductor {
  constructor(emitir) { this.likes = { inicio: null, total: 0, suma: 0, dados: 0 }; this.perdidos = 0; this.enviados = 0; this.emitir = m => { this.enviados++; emitir(m); }; this.vistos = new Set(); this.rachas = new Map(); this.cerradas = new Set(); }

  repetido(d) { // TikTok puede reenviar un mensaje al reconectar
    const id = d?.common?.msgId; if (!id || id === '0') return false;
    if (this.vistos.has(id)) return true;
    this.vistos.add(id); if (this.vistos.size > 4000) this.vistos.delete(this.vistos.values().next().value);
    return false;
  }

  mensaje(tipo, d) {
    if (!d || this.repetido(d)) return;
    if (tipo === 'viendo') { const n = Number(d.total ?? d.viewerCount); if (Number.isFinite(n)) this.emitir({ k: 'viendo', n }); return; }
    const u = persona(d.user); if (!u) { this.perdidos++; return; }
    if (tipo === 'comentario') { const t = String(d.content || d.comment || '').trim(); if (t) this.emitir({ k: tipo, u, t: t.slice(0, 160) }); return; }
    if (tipo === 'like') { const n = this.likesNuevos(Math.max(1, Number(d.count ?? d.likeCount) || 1), Number(d.total ?? d.totalLikeCount) || 0); if (n) this.emitir({ k: tipo, u, n }); return; }
    if (tipo === 'regalo') return this.regalo(d, u);
    this.emitir({ k: tipo, u });
  }

  // Solo cuentan los likes dados desde que se conectó, y nunca más de lo que subió el total oficial del live.
  likesNuevos(n, total) {
    const l = this.likes; l.suma += n; if (!total) { l.dados += n; return n; }
    if (l.inicio === null) l.inicio = Math.max(0, total - n);
    l.total = Math.max(l.total, total);
    const nuevos = Math.max(0, Math.min(l.suma, l.total - l.inicio) - l.dados); l.dados += nuevos; return nuevos;
  }

  // Los regalos en racha llegan muchas veces con el contador subiendo: solo se cobra el último.
  regalo(d, u) {
    const g = d.gift || d.giftDetails || {}, veces = Math.max(1, Number(d.repeatCount) || 1);
    const r = { k: 'regalo', u, g: String(g.name || g.giftName || 'un regalo').slice(0, 40), n: veces, m: Math.max(1, Number(g.diamondCount) || 1) * veces };
    if (Number(g.type ?? g.giftType) !== 1) return this.emitir(r);
    const clave = `${u.id}|${d.giftId}|${d.groupId || ''}`;
    if (this.cerradas.has(clave)) return;
    if (Number(d.repeatEnd)) return this.cerrar(clave, r);
    this.rachas.set(clave, { r, t: Date.now() });
    if (veces > 1) this.emitir({ ...r, k: 'combo' });
  }

  cerrar(clave, r) {
    this.rachas.delete(clave); this.emitir(r);
    this.cerradas.add(clave); if (this.cerradas.size > 500) this.cerradas.delete(this.cerradas.values().next().value);
  }

  // Si el aviso de fin de racha se pierde, se cierra sola a los 8 segundos.
  revisar(ahora = Date.now()) { for (const [c, x] of this.rachas) if (ahora - x.t > 8000) this.cerrar(c, x.r); }
}
