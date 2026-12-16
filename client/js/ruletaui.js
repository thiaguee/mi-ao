// Ruleta del Casino de Ullathorpe: pantalla completa con la rueda, el paño y las fichas.
// 25 s para apostar → la cámara va a la rueda y gira la bola → premios. El número lo decide el servidor.
let H = null; // { send, S, $, esc }
const W = 1280, HH = 720;
const ORDEN = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const ROJOS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const COL_FICHA = { 1: ['#f2f2f2', '#3a6fd8', '#222'], 5: ['#d23b30', '#fff', '#fff'], 25: ['#1f9a4a', '#fff', '#fff'], 50: ['#2b57c4', '#fff', '#fff'], 100: ['#1b1b1b', '#e8c060', '#e8c060'], 500: ['#7a2bb5', '#f5d76e', '#fff'] };
const RUEDA = { x: 270, y: 330, r: 215 };
const PAÑO = { x0: 545, y0: 150, cw: 50, ch: 64 }; // celdas de los números
const COLOR = (n) => (n === 0 ? 'verde' : ROJOS.has(n) ? 'rojo' : 'negro');

const R = {
  abierta: false, fase: 'quieta', hasta: 0, numero: null, historial: [], mias: {}, otros: {}, fichas: 0, gld: 0,
  jugadores: 0, cobra: 0, apostado: 0, valores: [1, 5, 25, 50, 100, 500], precios: {}, cambio: 100, max: 0,
  sel: 5, giroDesde: 0, giroMs: 9000, ultimas: {}, rotBase: 0, hover: null, cam: { x: W / 2, y: HH / 2, z: 1 },
};
let cv, ctx, raf = 0, ruedaImg = null;

export function init(h) { H = h; crear(); }

export function mensajes(on) {
  on('ruleta', (m) => {
    if (m.a === 'abrir') { Object.assign(R, { valores: m.valores, precios: m.precios, cambio: m.cambio, max: m.max }); abrir(); return; }
    if (m.a === 'cerrar') { cerrar(false); return; }
    if (m.a === 'estado') estado(m);
  });
}

function crear() {
  const d = document.createElement('div');
  d.id = 'ruleta'; d.className = 'hidden';
  d.innerHTML = `<canvas id="ru-cv" width="${W}" height="${HH}"></canvas>
    <div class="ru-bot"><button id="ru-limpiar" title="Saca todas tus apuestas de esta ronda">Borrar apuestas</button><button id="ru-comprar" class="ru-oro">Comprar Fichas</button><button id="ru-salir">Salir</button></div>
    <div id="ru-tienda" class="hidden"></div>`;
  document.body.appendChild(d);
  cv = d.querySelector('#ru-cv'); ctx = cv.getContext('2d');
  d.querySelector('#ru-salir').onclick = () => cerrar(true);
  d.querySelector('#ru-comprar').onclick = () => tienda();
  d.querySelector('#ru-limpiar').onclick = () => H.send({ t: 'ruleta', a: 'limpiar' });
  cv.addEventListener('mousemove', (e) => { R.hover = zonaEn(...punto(e)); });
  cv.addEventListener('mouseleave', () => { R.hover = null; });
  cv.addEventListener('mousedown', (e) => {
    const [x, y] = punto(e);
    const f = fichaEn(x, y);
    if (f) { R.sel = f; return; }
    const c = zonaEn(x, y);
    if (!c || R.fase !== 'apuestas') return;
    if (e.button === 2) H.send({ t: 'ruleta', a: 'quitar', c });
    else H.send({ t: 'ruleta', a: 'apostar', c, v: R.sel });
  });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  // mientras está abierta, el teclado no mueve al personaje (Escape sale)
  window.addEventListener('keydown', (e) => {
    if (!R.abierta) return;
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName) && e.target.closest('#ruleta')) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.key === 'Escape') { if (!document.getElementById('ru-tienda').classList.contains('hidden')) tienda(false); else cerrar(true); }
  }, true);
}

function punto(e) { // del mouse a coordenadas del paño (la cámara está quieta mientras se apuesta)
  const r = cv.getBoundingClientRect();
  const sx = (e.clientX - r.left) * W / r.width, sy = (e.clientY - r.top) * HH / r.height;
  const c = R.cam;
  return [(sx - W / 2) / c.z + c.x, (sy - HH / 2) / c.z + c.y];
}

function abrir() {
  R.abierta = true;
  document.getElementById('ruleta').classList.remove('hidden');
  if (!raf) raf = requestAnimationFrame(dibujar);
}
function cerrar(avisar) {
  if (avisar) H.send({ t: 'ruleta', a: 'salir' });
  R.abierta = false;
  document.getElementById('ruleta').classList.add('hidden');
  tienda(false);
  cancelAnimationFrame(raf); raf = 0;
}

function estado(m) {
  const antes = R.fase;
  Object.assign(R, { fase: m.fase, hasta: performance.now() + m.resta, numero: m.numero, historial: m.historial, mias: m.mias, otros: m.otros, fichas: m.fichas, gld: m.gld, jugadores: m.jugadores, cobra: m.cobra, apostado: m.apostado });
  if (m.fase === 'apuestas') { R.ultimas = {}; if (antes === 'premios' || antes === 'girando') R.rotBase += 9; }
  if (m.fase === 'girando' && antes !== 'girando') {
    R.ultimas = { ...R.mias };
    R.giroDesde = performance.now() - (R.giroMs - m.resta);
  }
  if (m.fase === 'premios' && antes !== 'premios') R.premiosDesde = performance.now();
  pintarTienda();
}

// ---------- paño: zonas de apuesta ----------
function celdaNumero(n) { // n 1..36 → rect
  const col = Math.ceil(n / 3) - 1, fila = 2 - ((n - 1) % 3);
  return [PAÑO.x0 + col * PAÑO.cw, PAÑO.y0 + fila * PAÑO.ch, PAÑO.cw, PAÑO.ch];
}
function zonas() {
  if (zonas.c) return zonas.c;
  const z = [];
  const { x0, y0, cw, ch } = PAÑO;
  z.push(['n0', x0 - cw, y0, cw, ch * 3, '0']);
  for (let n = 1; n <= 36; n++) z.push(['n' + n, ...celdaNumero(n), String(n)]);
  for (let f = 0; f < 3; f++) z.push(['col' + (3 - f), x0 + 12 * cw, y0 + f * ch, cw, ch, '2 a 1']);
  for (let d = 0; d < 3; d++) z.push(['doc' + (d + 1), x0 + d * 4 * cw, y0 + 3 * ch, 4 * cw, 46, ['1ª DOCENA', '2ª DOCENA', '3ª DOCENA'][d]]);
  const fuera = [['bajo', '1 a 18'], ['par', 'PAR'], ['rojo', ''], ['negro', ''], ['impar', 'IMPAR'], ['alto', '19 a 36']];
  fuera.forEach(([c, t], i) => z.push([c, x0 + i * 2 * cw, y0 + 3 * ch + 46, 2 * cw, 46, t]));
  return (zonas.c = z);
}
function zonaEn(x, y) {
  for (const [c, zx, zy, zw, zh] of zonas()) if (x >= zx && x < zx + zw && y >= zy && y < zy + zh) return c;
  return null;
}
function centroZona(c) { const z = zonas().find((q) => q[0] === c); return [z[1] + z[3] / 2, z[2] + z[4] / 2]; }
function gana(c, n) {
  if (n == null) return false;
  if (c[0] === 'n' && c !== 'negro') return +c.slice(1) === n;
  if (n === 0) return false;
  if (c === 'rojo') return ROJOS.has(n); if (c === 'negro') return !ROJOS.has(n);
  if (c === 'par') return n % 2 === 0; if (c === 'impar') return n % 2 === 1;
  if (c === 'bajo') return n <= 18; if (c === 'alto') return n >= 19;
  if (c.startsWith('doc')) return Math.ceil(n / 12) === +c.slice(3);
  if (c.startsWith('col')) return ((n - 1) % 3) + 1 === +c.slice(3);
  return false;
}

// bandeja de fichas (abajo)
function posFichas() { return R.valores.map((v, i) => [v, 600 + i * 78, 612]); }
function fichaEn(x, y) { for (const [v, fx, fy] of posFichas()) if ((x - fx) ** 2 + (y - fy) ** 2 < 30 * 30) return v; return 0; }

// ---------- dibujo ----------
function ficha(x, y, v, r = 16, alfa = 1) {
  const [fondo, rayas, txt] = COL_FICHA[v] || COL_FICHA[1];
  ctx.save(); ctx.globalAlpha = alfa;
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.arc(x + 2, y + 3, r, 0, 7); ctx.fill();
  ctx.fillStyle = fondo; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = rayas; ctx.lineWidth = r * 0.28;
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.arc(x, y, r * 0.86, a, a + 0.32); ctx.stroke(); }
  ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, 7); ctx.stroke();
  ctx.fillStyle = txt; ctx.font = `bold ${Math.round(r * (v >= 100 ? 0.62 : 0.75))}px Georgia, serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(v), x, y + 1);
  ctx.restore();
}
function fichaDeMonto(m) { let v = 1; for (const q of R.valores) if (q <= m) v = q; return v; }
function pila(x, y, monto, r, alfa) {
  const n = Math.min(4, 1 + Math.floor(Math.log10(monto + 1)));
  for (let i = 0; i < n; i++) ficha(x, y - i * 3, fichaDeMonto(monto), r, alfa);
  ctx.save(); ctx.globalAlpha = alfa; ctx.font = 'bold 12px Tahoma'; ctx.textAlign = 'center';
  ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.strokeText(monto, x, y + r + 9 - (n - 1) * 3);
  ctx.fillStyle = '#ffe9a8'; ctx.fillText(monto, x, y + r + 9 - (n - 1) * 3); ctx.restore();
}

function rueda() { // se dibuja una vez y después se rota
  const c = document.createElement('canvas'); const t = 2 * RUEDA.r + 20; c.width = c.height = t;
  const g = c.getContext('2d'); const m = t / 2; const r = RUEDA.r; const paso = 2 * Math.PI / 37;
  // aro de madera
  let gr = g.createRadialGradient(m, m, r * 0.7, m, m, r);
  gr.addColorStop(0, '#5a2e12'); gr.addColorStop(0.6, '#8a4a1e'); gr.addColorStop(1, '#3a1a08');
  g.fillStyle = gr; g.beginPath(); g.arc(m, m, r, 0, 7); g.fill();
  g.strokeStyle = '#d4a44a'; g.lineWidth = 3; g.beginPath(); g.arc(m, m, r - 2, 0, 7); g.stroke();
  // pista de la bola
  g.fillStyle = '#2a1408'; g.beginPath(); g.arc(m, m, r * 0.86, 0, 7); g.fill();
  g.fillStyle = '#6b3a17'; g.beginPath(); g.arc(m, m, r * 0.82, 0, 7); g.fill();
  // casilleros
  for (let i = 0; i < 37; i++) {
    const n = ORDEN[i]; const a0 = -Math.PI / 2 + (i - 0.5) * paso;
    g.fillStyle = n === 0 ? '#178a3a' : ROJOS.has(n) ? '#b8121b' : '#141414';
    g.beginPath(); g.moveTo(m, m); g.arc(m, m, r * 0.78, a0, a0 + paso); g.closePath(); g.fill();
    g.strokeStyle = '#d4a44a'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(m + Math.cos(a0) * r * 0.5, m + Math.sin(a0) * r * 0.5); g.lineTo(m + Math.cos(a0) * r * 0.78, m + Math.sin(a0) * r * 0.78); g.stroke();
    g.save(); g.translate(m, m); g.rotate(a0 + paso / 2 + Math.PI / 2);
    g.fillStyle = '#fff'; g.font = `bold ${Math.round(r * 0.075)}px Georgia, serif`; g.textAlign = 'center'; g.fillText(String(n), 0, -r * 0.69); g.restore();
  }
  g.strokeStyle = '#d4a44a'; g.lineWidth = 2;
  [0.78, 0.62, 0.5].forEach((k) => { g.beginPath(); g.arc(m, m, r * k, 0, 7); g.stroke(); });
  // centro de madera y torreta dorada
  gr = g.createRadialGradient(m - 20, m - 20, 5, m, m, r * 0.5);
  gr.addColorStop(0, '#a8682e'); gr.addColorStop(1, '#4a2410');
  g.fillStyle = gr; g.beginPath(); g.arc(m, m, r * 0.49, 0, 7); g.fill();
  g.strokeStyle = '#e8c060'; g.lineWidth = 6; g.lineCap = 'round';
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.beginPath(); g.moveTo(m, m); g.lineTo(m + Math.cos(a) * r * 0.3, m + Math.sin(a) * r * 0.3); g.stroke(); g.fillStyle = '#f5d76e'; g.beginPath(); g.arc(m + Math.cos(a) * r * 0.3, m + Math.sin(a) * r * 0.3, 7, 0, 7); g.fill(); }
  gr = g.createRadialGradient(m - 6, m - 6, 2, m, m, 22); gr.addColorStop(0, '#fff6c8'); gr.addColorStop(1, '#b8862a');
  g.fillStyle = gr; g.beginPath(); g.arc(m, m, 20, 0, 7); g.fill();
  return c;
}

const PASO = 2 * Math.PI / 37;
const ease = (t) => 1 - Math.pow(1 - t, 3);
// rueda: gira despacio siempre y más rápido durante el giro
function anguloRueda(ahora) {
  const base = ahora / 1000 * 0.25;
  if (R.fase === 'girando' || R.fase === 'premios') {
    const t = Math.min(1, (ahora - R.giroDesde) / 7000);
    return base + R.rotBase + 9 * ease(t);
  }
  return base + R.rotBase;
}
function bola(ahora) { // [ángulo absoluto, radio] o null
  if (R.numero == null || !(R.fase === 'girando' || R.fase === 'premios')) return null;
  const T = 6500; const t = Math.min(1, (ahora - R.giroDesde) / T);
  const i = ORDEN.indexOf(R.numero);
  const enCasillero = anguloRueda(ahora) - Math.PI / 2 + i * PASO;
  const resto = (1 - ease(t)) * -26 * Math.PI; // vueltas al revés que la rueda
  const ang = enCasillero + resto;
  let rad = RUEDA.r * 0.84;
  if (t > 0.6) { const k = (t - 0.6) / 0.4; rad = RUEDA.r * (0.84 - 0.16 * k) + Math.abs(Math.sin(k * 9)) * (1 - k) * 14; }
  return [ang, rad];
}
function camara(ahora) { // durante el giro la cámara se acerca a la rueda
  let objetivo = { x: W / 2, y: HH / 2, z: 1 };
  if (R.fase === 'girando') objetivo = { x: RUEDA.x, y: RUEDA.y, z: 1.55 };
  const c = R.cam; const k = Math.min(1, (ahora - (camara.t || ahora)) / 1000 * 2.6); camara.t = ahora;
  c.x += (objetivo.x - c.x) * k; c.y += (objetivo.y - c.y) * k; c.z += (objetivo.z - c.z) * k;
}

function dibujar() {
  raf = requestAnimationFrame(dibujar);
  const ahora = performance.now();
  if (!ruedaImg) ruedaImg = rueda();
  camara(ahora);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // sala del casino
  let gr = ctx.createRadialGradient(W / 2, HH / 2, 100, W / 2, HH / 2, 800);
  gr.addColorStop(0, '#3b0d0d'); gr.addColorStop(1, '#120303');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, W, HH);
  const c = R.cam;
  ctx.setTransform(c.z, 0, 0, c.z, W / 2 - c.x * c.z, HH / 2 - c.y * c.z);
  // mesa de paño
  ctx.fillStyle = '#4a2410'; redondo(30, 70, W - 60, HH - 120, 60); ctx.fill();
  gr = ctx.createRadialGradient(W / 2, HH / 2, 50, W / 2, HH / 2, 700);
  gr.addColorStop(0, '#1d8a4a'); gr.addColorStop(1, '#0b4a24');
  ctx.fillStyle = gr; redondo(44, 84, W - 88, HH - 148, 50); ctx.fill();
  ctx.strokeStyle = '#d4a44a'; ctx.lineWidth = 2; redondo(52, 92, W - 104, HH - 164, 44); ctx.stroke();
  // rueda
  ctx.save(); ctx.translate(RUEDA.x, RUEDA.y);
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(6, 10, RUEDA.r + 4, 0, 7); ctx.fill();
  ctx.rotate(anguloRueda(ahora)); ctx.drawImage(ruedaImg, -ruedaImg.width / 2, -ruedaImg.height / 2); ctx.restore();
  const b = bola(ahora);
  if (b) {
    const bx = RUEDA.x + Math.cos(b[0]) * b[1], by = RUEDA.y + Math.sin(b[0]) * b[1];
    gr = ctx.createRadialGradient(bx - 2, by - 2, 1, bx, by, 7); gr.addColorStop(0, '#fff'); gr.addColorStop(1, '#9aa');
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(bx + 2, by + 2, 6.5, 0, 7); ctx.fill();
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(bx, by, 6.5, 0, 7); ctx.fill();
  }
  dibujarPaño(ahora);
  // bandeja de fichas
  ctx.fillStyle = 'rgba(0,0,0,.35)'; redondo(560, 578, 470, 70, 30); ctx.fill();
  for (const [v, fx, fy] of posFichas()) {
    if (v === R.sel) { ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 3; ctx.shadowColor = '#ffd23a'; ctx.shadowBlur = 14; ctx.beginPath(); ctx.arc(fx, fy, 29, 0, 7); ctx.stroke(); ctx.shadowBlur = 0; }
    ficha(fx, fy - (v === R.sel ? 3 : 0), v, 25, R.fichas >= v ? 1 : 0.45);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  hud(ahora);
}

function dibujarPaño(ahora) {
  const premio = R.fase === 'premios' && R.numero != null;
  const titila = premio && Math.floor(ahora / 300) % 2 === 0;
  for (const [cl, x, y, w, h, txt] of zonas()) {
    let fondo = null;
    if (cl[0] === 'n' && cl !== 'negro') { const n = +cl.slice(1); fondo = n === 0 ? '#178a3a' : ROJOS.has(n) ? '#b8121b' : '#161616'; }
    if (cl === 'rojo') fondo = '#0e5a2e'; if (cl === 'negro') fondo = '#0e5a2e';
    ctx.fillStyle = fondo || 'rgba(0,0,0,.08)'; ctx.fillRect(x, y, w, h);
    if (premio && gana(cl, R.numero) && (cl[0] === 'n' && cl !== 'negro' ? titila : true)) { ctx.fillStyle = cl[0] === 'n' && cl !== 'negro' ? 'rgba(255,240,140,.75)' : 'rgba(255,230,120,.22)'; ctx.fillRect(x, y, w, h); }
    if (R.fase === 'apuestas' && R.hover === cl) { ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(x, y, w, h); }
    ctx.strokeStyle = '#f0e6c8'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    if (cl === 'rojo' || cl === 'negro') { // rombo de color
      ctx.fillStyle = cl === 'rojo' ? '#c8141e' : '#111'; ctx.beginPath(); ctx.moveTo(x + w / 2, y + 8); ctx.lineTo(x + w - 18, y + h / 2); ctx.lineTo(x + w / 2, y + h - 8); ctx.lineTo(x + 18, y + h / 2); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#f0e6c8'; ctx.stroke();
    } else {
      ctx.save(); ctx.translate(x + w / 2, y + h / 2);
      if (cl[0] === 'n' && cl !== 'negro' && cl !== 'n0') ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = '#f7efd6'; ctx.font = `bold ${cl[0] === 'n' && cl !== 'negro' ? 20 : cl.startsWith('col') ? 13 : 15}px Georgia, serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 0, 1); ctx.restore();
    }
  }
  // apuestas: las del resto (transparentes) y las mías
  for (const [cl, m] of Object.entries(R.otros || {})) { const [x, y] = centroZona(cl); pila(x + 12, y + 10, m, 10, 0.55); }
  const mias = R.fase === 'apuestas' ? R.mias : (Object.keys(R.mias).length ? R.mias : R.ultimas);
  for (const [cl, m] of Object.entries(mias || {})) {
    const [x, y] = centroZona(cl);
    const perdio = R.fase === 'premios' && !gana(cl, R.numero);
    pila(x, y, m, 14, perdio ? 0.3 : 1);
  }
}

function hud(ahora) {
  const resta = Math.max(0, R.hasta - ahora);
  // título
  ctx.fillStyle = '#f5d76e'; ctx.font = 'bold 30px Georgia, serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  sombra(() => ctx.fillText('🎰 Casino de Ullathorpe', 40, 48));
  // cartel de fase y barra de tiempo
  let cartel = 'Esperando jugadores...';
  if (R.fase === 'apuestas') cartel = 'HAGAN SUS APUESTAS';
  else if (R.fase === 'girando') cartel = 'NO VA MÁS';
  else if (R.fase === 'premios') cartel = 'PREMIOS';
  ctx.textAlign = 'center'; ctx.font = 'bold 24px Georgia, serif'; ctx.fillStyle = R.fase === 'apuestas' ? '#fff' : '#ffcf4a';
  sombra(() => ctx.fillText(cartel, 790, 44));
  if (R.fase === 'apuestas') {
    const k = resta / 25000;
    ctx.fillStyle = 'rgba(0,0,0,.55)'; redondo(560, 56, 460, 14, 7); ctx.fill();
    ctx.fillStyle = k > 0.3 ? '#3bd16f' : k > 0.12 ? '#f0c030' : '#e0403a'; redondo(560, 56, 460 * k, 14, 7); ctx.fill();
    ctx.font = 'bold 20px Tahoma'; ctx.fillStyle = '#fff'; sombra(() => ctx.fillText(Math.ceil(resta / 1000) + ' s', 1050, 70));
  }
  // historial
  ctx.textAlign = 'right'; ctx.font = '12px Tahoma'; ctx.fillStyle = '#d9c9a0'; ctx.fillText('Últimos números', W - 40, 26);
  (R.historial || []).slice(0, 12).forEach((n, i) => {
    const x = W - 56 - i * 30, y = 46;
    ctx.fillStyle = COLOR(n) === 'rojo' ? '#b8121b' : COLOR(n) === 'verde' ? '#178a3a' : '#151515';
    ctx.beginPath(); ctx.arc(x, y, 13, 0, 7); ctx.fill(); ctx.strokeStyle = i === 0 ? '#ffe27a' : '#d4a44a'; ctx.lineWidth = i === 0 ? 2.5 : 1; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Tahoma'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(n, x, y + 1);
  });
  ctx.textBaseline = 'alphabetic';
  // fichas y oro
  ctx.textAlign = 'left'; ctx.font = 'bold 17px Tahoma';
  const apostadoAhora = Object.values(R.mias || {}).reduce((a, b) => a + b, 0);
  sombra(() => { ctx.fillStyle = '#ffe9a8'; ctx.fillText(`Fichas: ${R.fichas.toLocaleString('es-AR')}`, 80, 586); });
  sombra(() => { ctx.fillStyle = '#f5d76e'; ctx.font = '14px Tahoma'; ctx.fillText(`Oro: ${R.gld.toLocaleString('es-AR')}`, 80, 608); });
  if (apostadoAhora) sombra(() => { ctx.fillStyle = '#fff'; ctx.font = '14px Tahoma'; ctx.fillText(`En la mesa: ${apostadoAhora.toLocaleString('es-AR')}`, 80, 630); });
  ctx.font = '12px Tahoma'; ctx.fillStyle = '#cfe8d4'; ctx.textAlign = 'center';
  ctx.fillText(R.fase === 'apuestas' ? 'Elegí una ficha y hacé clic en el paño · clic derecho saca la apuesta' : `${R.jugadores} jugando en la mesa`, 795, 668);
  // resultado grande
  if (R.fase === 'premios' && R.numero != null) {
    const t = Math.min(1, (ahora - (R.premiosDesde || ahora)) / 400);
    ctx.save(); ctx.globalAlpha = t;
    const BX = 890, BY = 444;
    ctx.fillStyle = 'rgba(0,0,0,.7)'; redondo(BX - 230, BY, 460, 128, 18); ctx.fill();
    ctx.strokeStyle = '#d4a44a'; ctx.lineWidth = 3; ctx.stroke();
    const col = COLOR(R.numero);
    ctx.fillStyle = col === 'rojo' ? '#c8141e' : col === 'verde' ? '#178a3a' : '#111';
    ctx.beginPath(); ctx.arc(BX - 165, BY + 64, 48, 0, 7); ctx.fill(); ctx.strokeStyle = '#f5d76e'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 48px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(R.numero, BX - 165, BY + 66);
    ctx.textAlign = 'left'; ctx.font = 'bold 22px Georgia, serif'; ctx.fillStyle = '#f5d76e';
    const desc = R.numero === 0 ? 'CERO' : `${col.toUpperCase()} · ${R.numero % 2 ? 'IMPAR' : 'PAR'} · ${R.numero <= 18 ? '1 a 18' : '19 a 36'}`;
    ctx.fillText(desc, BX - 100, BY + 34);
    ctx.font = 'bold 26px Georgia, serif';
    if (R.cobra > 0) { ctx.fillStyle = '#5dff8f'; ctx.fillText(`¡Ganaste ${R.cobra.toLocaleString('es-AR')} fichas!`, BX - 100, BY + 74); }
    else if (R.apostado > 0) { ctx.fillStyle = '#ff8a7a'; ctx.fillText('Esta vez no hubo suerte', BX - 100, BY + 74); }
    else { ctx.fillStyle = '#ddd'; ctx.fillText('No apostaste esta ronda', BX - 100, BY + 74); }
    ctx.font = '14px Tahoma'; ctx.fillStyle = '#ccc'; ctx.fillText('La próxima ronda empieza enseguida', BX - 100, BY + 104);
    ctx.restore(); ctx.textBaseline = 'alphabetic';
  }
}
function sombra(fn) { ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2; fn(); ctx.restore(); }
function redondo(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w), h, Math.min(r, w / 2)); }

// ---------- comprar / cambiar fichas ----------
function tienda(mostrar = true) {
  const d = document.getElementById('ru-tienda');
  if (!d) return;
  d.classList.toggle('hidden', !mostrar);
  if (mostrar) pintarTienda(true);
}
function pintarTienda(forzar) {
  const d = document.getElementById('ru-tienda');
  if (!d || (d.classList.contains('hidden') && !forzar)) return;
  if (d.dataset.hecha) { d.querySelector('.ru-t-oro').textContent = R.gld.toLocaleString('es-AR'); d.querySelector('.ru-t-fichas').textContent = R.fichas.toLocaleString('es-AR'); return; }
  d.dataset.hecha = 1;
  d.innerHTML = `<div class="ru-t-tit">Comprar Fichas</div>
    <div class="ru-t-info">Tu oro: <b class="ru-t-oro">${R.gld.toLocaleString('es-AR')}</b> · Tus fichas: <b class="ru-t-fichas">${R.fichas.toLocaleString('es-AR')}</b></div>
    ${R.valores.map((v) => `<div class="ru-t-fila"><canvas width="44" height="44" data-f="${v}"></canvas><span>Ficha de <b>${v}</b></span><span class="ru-t-precio">${(R.precios[v] || 0).toLocaleString('es-AR')} de oro</span>
      <input type="number" min="1" value="1" data-cant="${v}"><button data-comprar="${v}">Comprar</button></div>`).join('')}
    <div class="ru-t-sep">Cambiar fichas por oro (${R.cambio} de oro cada una)</div>
    <div class="ru-t-fila"><span>Cantidad</span><input type="number" min="1" value="100" id="ru-t-cambiar"><button id="ru-t-cambiar-b">Cambiar</button></div>
    <div class="ru-t-pie"><button id="ru-t-cerrar">Volver a la mesa</button></div>`;
  d.querySelectorAll('canvas[data-f]').forEach((c) => { const g0 = ctx; ctx = c.getContext('2d'); ficha(22, 21, +c.dataset.f, 18); ctx = g0; });
  d.querySelectorAll('[data-comprar]').forEach((b) => { b.onclick = () => { const v = +b.dataset.comprar; const cant = Math.max(1, Math.floor(+d.querySelector(`[data-cant="${v}"]`).value || 1)); H.send({ t: 'ruleta', a: 'comprar', v, cant }); }; });
  d.querySelector('#ru-t-cambiar-b').onclick = () => H.send({ t: 'ruleta', a: 'cambiar', cant: Math.floor(+d.querySelector('#ru-t-cambiar').value || 0) });
  d.querySelector('#ru-t-cerrar').onclick = () => tienda(false);
}
