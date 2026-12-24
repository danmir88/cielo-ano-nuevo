// Convierte los mensajes de TikTok en avisos cortos que la página entiende.
// Tipos: comentario, regalo, combo, like, entra, sigue, comparte, viendo
export function persona(u) {
  if (!u) return null;
  const fotos = [u.profilePictureMedium, u.profilePicture, u.profilePictureLarge]
    .flatMap(i => i?.url || i?.urls || i?.mUrls || []).filter(x => typeof x === 'string' && x.startsWith('https://'));
  // primero los formatos que todos los navegadores abren
  fotos.sort((a, b) => /hei[cf]/i.test(a) - /hei[cf]/i.test(b));
  const id = String(u.uniqueId || u.userId || '');
  return id ? { id, n: String(u.nickname || id).slice(0, 40), f: [...new Set(fotos)].slice(0, 2) } : null;
}

export class Traductor {
  constructor(emitir) { this.emitir = emitir; this.vistos = new Set(); this.rachas = new Map(); this.cerradas = new Set(); }

  repetido(d) { // TikTok puede reenviar un mensaje al reconectar
    const id = d?.common?.msgId; if (!id || id === '0') return false;
    if (this.vistos.has(id)) return true;
    this.vistos.add(id); if (this.vistos.size > 4000) this.vistos.delete(this.vistos.values().next().value);
    return false;
  }

  mensaje(tipo, d) {
    if (!d || this.repetido(d)) return;
    if (tipo === 'viendo') { const n = Number(d.viewerCount ?? d.totalUser); if (Number.isFinite(n)) this.emitir({ k: 'viendo', n }); return; }
    const u = persona(d.user); if (!u) return;
    if (tipo === 'comentario') { const t = String(d.comment ?? d.content ?? '').trim(); if (t) this.emitir({ k: tipo, u, t: t.slice(0, 160) }); return; }
    if (tipo === 'like') { const n = Math.max(1, Number(d.likeCount) || 1); this.emitir({ k: tipo, u, n, total: Number(d.totalLikeCount) || 0 }); return; }
    if (tipo === 'regalo') return this.regalo(d, u);
    this.emitir({ k: tipo, u });
  }

  // Los regalos en racha llegan muchas veces con el contador subiendo: solo se cobra el último.
  regalo(d, u) {
    const g = d.giftDetails || d.gift || {}, veces = Math.max(1, Number(d.repeatCount) || 1);
    const r = { k: 'regalo', u, g: String(g.giftName || g.name || 'un regalo').slice(0, 40), n: veces, m: Math.max(1, Number(g.diamondCount) || 1) * veces };
    if (Number(g.giftType) !== 1) return this.emitir(r);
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
