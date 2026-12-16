'use strict';
// Ruleta del Casino de Ullathorpe (ruleta europea 0-36). Una sola mesa compartida:
// 25 s de apuestas → gira la bola → premios → vuelta a empezar, mientras haya alguien mirando.
// Las fichas son unidades (p.fichas); las de 1/5/25/50/100/500 son los valores con que se apuesta.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const R = {};
const APUESTAS_MS = 25000;
const GIRO_MS = 9000;
const PREMIOS_MS = 6000;
const VALORES = [1, 5, 25, 50, 100, 500];
const ROJOS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
// pago "a 1" (sin contar lo apostado)
const PAGO = { n: 35, rojo: 1, negro: 1, par: 1, impar: 1, bajo: 1, alto: 1, doc: 2, col: 2 };

function cfgRuleta() {
  const def = { precios: { 1: 100, 5: 500, 25: 2500, 50: 5000, 100: 10000, 500: 50000 }, cambioPorUnidad: 100, apuestaMaxRonda: 20000 };
  try { return Object.assign(def, JSON.parse(fs.readFileSync(path.join(__dirname, '../data/ruleta.json'), 'utf8'))); } catch (e) { return def; }
}

// "n17", "rojo", "doc2", "col3"... → ¿gana con este número?
function gana(clave, n) {
  if (clave[0] === 'n' && clave !== 'negro') return +clave.slice(1) === n;
  if (n === 0) return false;
  switch (clave) {
    case 'rojo': return ROJOS.has(n);
    case 'negro': return !ROJOS.has(n);
    case 'par': return n % 2 === 0;
    case 'impar': return n % 2 === 1;
    case 'bajo': return n <= 18;
    case 'alto': return n >= 19;
  }
  if (clave.startsWith('doc')) return Math.ceil(n / 12) === +clave.slice(3);
  if (clave.startsWith('col')) return ((n - 1) % 3) + 1 === +clave.slice(3);
  return false;
}
function tipo(clave) { return clave === 'negro' ? 'negro' : clave[0] === 'n' ? 'n' : clave.replace(/\d+$/, ''); }
function claveValida(c) {
  if (typeof c !== 'string') return false;
  if (/^n([0-9]|[12][0-9]|3[0-6])$/.test(c)) return true;
  if (/^(doc|col)[1-3]$/.test(c)) return true;
  return ['rojo', 'negro', 'par', 'impar', 'bajo', 'alto'].includes(c);
}

R.mesaRuleta = function () {
  if (!this._ruleta) this._ruleta = { fase: 'quieta', hasta: 0, numero: null, historial: [], vistos: new Set(), apuestas: new Map(), cfg: cfgRuleta() };
  return this._ruleta;
};

R.cercaDeRuleta = function (p) {
  for (const id of this.maps[p.map].chars) {
    const n = this.npcs.get(id);
    if (n && n.def.ruleta && Math.abs(n.x - p.x) <= 6 && Math.abs(n.y - p.y) <= 6) return true;
  }
  return false;
};

R.abrirRuleta = function (p) {
  const M = this.mesaRuleta();
  M.cfg = cfgRuleta();
  M.vistos.add(p.id);
  if (M.fase === 'quieta') this.faseRuleta('apuestas');
  this.send(p, { t: 'ruleta', a: 'abrir', valores: VALORES, precios: M.cfg.precios, cambio: M.cfg.cambioPorUnidad, max: M.cfg.apuestaMaxRonda });
  this.estadoRuleta(p);
};

// Se va de la mesa: si todavía se podía apostar, le devolvemos lo apostado.
R.salirRuleta = function (p, avisar = true) {
  const M = this._ruleta;
  if (!M) return;
  M.vistos.delete(p.id);
  const mias = M.apuestas.get(p.id);
  if (mias && M.fase === 'apuestas') {
    const total = Object.values(mias).reduce((a, b) => a + b, 0);
    p.fichas = (p.fichas || 0) + total;
    M.apuestas.delete(p.id);
    if (avisar && total) this.msg(p, `Te devolvimos ${total} fichas que tenías apostadas.`, 'info');
    this.mesaCambio();
  } else if (mias && M.fase === 'girando') {
    // la bola ya tiene número: se le paga ahora para que no pierda nada si se desconecta
    let cobra = 0;
    for (const [c, m] of Object.entries(mias)) if (gana(c, M.numero)) cobra += m * (PAGO[tipo(c)] + 1);
    p.fichas = (p.fichas || 0) + cobra;
    M.apuestas.delete(p.id);
    if (avisar) this.msg(p, `La bola cayó en ${M.numero}. ${cobra ? `Cobraste ${cobra} fichas.` : 'No ganaste esta vez.'}`, 'info');
  }
  if (avisar) this.send(p, { t: 'ruleta', a: 'cerrar' });
};

R.faseRuleta = function (fase) {
  const M = this.mesaRuleta();
  const ahora = Date.now();
  M.fase = fase;
  if (fase === 'apuestas') { M.hasta = ahora + APUESTAS_MS; M.numero = null; M.ganancias = null; }
  else if (fase === 'girando') {
    M.hasta = ahora + GIRO_MS;
    M.numero = crypto.randomInt(0, 37); // se decide acá; el cliente solo anima la bola hasta este número
  } else if (fase === 'premios') { M.hasta = ahora + PREMIOS_MS; this.pagarRuleta(); }
  for (const id of M.vistos) { const p = this.players.get(id); if (p) this.estadoRuleta(p); }
};

R.pagarRuleta = function () {
  const M = this._ruleta;
  const n = M.numero;
  M.historial.unshift(n); M.historial.length = Math.min(M.historial.length, 15);
  M.ganancias = new Map();
  const grandes = [];
  for (const [pid, mias] of M.apuestas) {
    let cobra = 0, apostado = 0;
    for (const [c, monto] of Object.entries(mias)) {
      apostado += monto;
      if (gana(c, n)) cobra += monto * (PAGO[tipo(c)] + 1);
    }
    M.ganancias.set(pid, { cobra, apostado });
    const p = this.players.get(pid);
    if (p) {
      p.fichas = (p.fichas || 0) + cobra;
      if (cobra - apostado >= 500) grandes.push(`${p.name} ganó ${cobra - apostado} fichas`);
      this.savePlayer(p);
    }
  }
  M.apuestas.clear();
  for (const id of M.vistos) {
    const p = this.players.get(id);
    if (p && grandes.length) this.msg(p, '🎰 ' + grandes.join(' · '), 'info');
  }
};

R.ruletaTick = function (ahora) {
  const M = this._ruleta;
  if (!M || M.fase === 'quieta') return;
  // los que se fueron lejos o se desconectaron dejan de mirar
  for (const id of [...M.vistos]) {
    const p = this.players.get(id);
    if (!p) M.vistos.delete(id);
    else if (p.dead || !this.cercaDeRuleta(p)) this.salirRuleta(p);
  }
  if (ahora < M.hasta) return;
  if (M.fase === 'apuestas') {
    if (!M.apuestas.size && !M.vistos.size) { M.fase = 'quieta'; return; }
    this.faseRuleta('girando');
  } else if (M.fase === 'girando') this.faseRuleta('premios');
  else if (M.fase === 'premios') {
    if (!M.vistos.size) { M.fase = 'quieta'; return; }
    this.faseRuleta('apuestas');
  }
};

// Lo que ve cada uno: fase, tiempo que falta, número, historial, sus apuestas y las del resto
R.estadoRuleta = function (p) {
  const M = this.mesaRuleta();
  const otros = {};
  for (const [pid, mias] of M.apuestas) {
    if (pid === p.id) continue;
    for (const [c, m] of Object.entries(mias)) otros[c] = (otros[c] || 0) + m;
  }
  const g = M.ganancias && M.ganancias.get(p.id);
  this.send(p, {
    t: 'ruleta', a: 'estado', fase: M.fase, resta: Math.max(0, M.hasta - Date.now()),
    numero: M.fase === 'apuestas' ? null : M.numero, historial: M.historial,
    mias: M.apuestas.get(p.id) || {}, otros, fichas: p.fichas || 0, gld: p.stats.gld,
    jugadores: M.vistos.size, cobra: g ? g.cobra : 0, apostado: g ? g.apostado : 0,
  });
};

R.mesaCambio = function () {
  const M = this._ruleta;
  for (const id of M.vistos) { const q = this.players.get(id); if (q) this.estadoRuleta(q); }
};

R.accionRuleta = function (p, msg) {
  const M = this.mesaRuleta();
  const a = msg.a;
  if (a === 'abrir') return this.cercaDeRuleta(p) ? this.abrirRuleta(p) : this.msg(p, 'Estás lejos de la ruleta.', 'warn');
  if (a === 'salir') return this.salirRuleta(p);
  if (!M.vistos.has(p.id)) return;
  if (a === 'apostar' || a === 'quitar') {
    if (M.fase !== 'apuestas') return this.msg(p, 'No va más: esperá la próxima ronda.', 'warn');
    const c = msg.c;
    if (!claveValida(c)) return;
    const mias = M.apuestas.get(p.id) || {};
    if (a === 'apostar') {
      const v = +msg.v;
      if (!VALORES.includes(v)) return;
      if ((p.fichas || 0) < v) return this.msg(p, 'No te alcanzan las fichas. Tocá "Comprar Fichas".', 'warn');
      const total = Object.values(mias).reduce((x, y) => x + y, 0);
      if (total + v > M.cfg.apuestaMaxRonda) return this.msg(p, `Máximo ${M.cfg.apuestaMaxRonda} fichas por ronda.`, 'warn');
      p.fichas -= v;
      mias[c] = (mias[c] || 0) + v;
    } else {
      if (!mias[c]) return;
      p.fichas = (p.fichas || 0) + mias[c];
      delete mias[c];
    }
    if (Object.keys(mias).length) M.apuestas.set(p.id, mias); else M.apuestas.delete(p.id);
    return this.mesaCambio();
  }
  if (a === 'limpiar') { // saca todas sus apuestas
    if (M.fase !== 'apuestas') return;
    const mias = M.apuestas.get(p.id);
    if (!mias) return;
    p.fichas = (p.fichas || 0) + Object.values(mias).reduce((x, y) => x + y, 0);
    M.apuestas.delete(p.id);
    return this.mesaCambio();
  }
  if (a === 'comprar') {
    const v = +msg.v, cant = Math.floor(+msg.cant);
    const precio = M.cfg.precios[v];
    if (!VALORES.includes(v) || !precio || !(cant > 0) || cant > 10000) return;
    const costo = precio * cant;
    if (p.stats.gld < costo) return this.msg(p, `No te alcanza el oro: necesitás ${costo.toLocaleString('es-AR')}.`, 'warn');
    p.stats.gld -= costo;
    p.fichas = (p.fichas || 0) + v * cant;
    this.sendStat(p, ['gld']);
    this.msg(p, `Compraste ${cant} ficha${cant > 1 ? 's' : ''} de ${v} por ${costo.toLocaleString('es-AR')} de oro.`, 'info');
    this.savePlayer(p);
    return this.estadoRuleta(p);
  }
  if (a === 'cambiar') { // fichas → oro
    const cant = Math.floor(+msg.cant);
    if (!(cant > 0) || cant > (p.fichas || 0)) return this.msg(p, 'No tenés tantas fichas.', 'warn');
    const oro = cant * M.cfg.cambioPorUnidad;
    p.fichas -= cant;
    p.stats.gld += oro;
    this.sendStat(p, ['gld']);
    this.msg(p, `Cambiaste ${cant} fichas por ${oro.toLocaleString('es-AR')} de oro.`, 'info');
    this.savePlayer(p);
    return this.estadoRuleta(p);
  }
};

module.exports = R;
