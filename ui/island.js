/* Claude Hub - ilha flutuante (renderer). Recebe o estado do hub a cada segundo pelo preload (window.hub). */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const island = $('#island');
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

let S = null;               // último estado
let cfg = { port: 0, token: '' };
let visible = false;
let hovering = false, opened = false, tab = 'sys', sheet = null;
let toast = null, toastTimer = null, alertIdx = 0;
let hoverT = null, leaveT = null;

/* ---------------- mola (forma da ilha) ---------------- */
const SIZES = {
  hidden: [40, 38, 19], mini: [58, 30, 15], compact: [252, 38, 19], compactWide: [282, 38, 19],
  peek: [444, 118, 30], full: [624, 418, 34], alert: [548, 214, 32], toast: [408, 62, 31],
};
const sp = { w: { x: 40, v: 0 }, h: { x: 38, v: 0 }, r: { x: 19, v: 0 }, target: [40, 38, 19], k: 220, c: 23 };
let rafOn = false, lastT = 0;

// ponto escolhido pelo usuário (centro e topo da ilha, dentro da janela); o processo principal manda
const anchor = { ax: 340, ay: 10 };
const theme = () => (S && S.settings && S.settings.theme) || Theme.DEFAULT;
const scale = () => Theme.SIZE[theme().size] || 1;
function position() {
  const k = scale(), w = sp.w.x * k, h = sp.h.x * k;
  island.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, anchor.ax - w / 2)).toFixed(2) + 'px';
  island.style.top = Math.max(4, Math.min(window.innerHeight - h - 4, anchor.ay)).toFixed(2) + 'px';
}

function setSpring(target, bouncy) {
  // nada mudou: não reanima (o estado chega a cada segundo)
  if (!rafOn && target.every((v, i) => v === sp.target[i] && v === sp[['w', 'h', 'r'][i]].x)) return;
  // resposta ~0,42 s; amortecimento 0,8 crescendo (leve "pulo", como a ilha do iPhone) e 1,0 encolhendo
  const [response, z] = Theme.MOTION[theme().motion];
  const zeta = bouncy ? z : 1.0;
  sp.k = (2 * Math.PI / response) ** 2;
  sp.c = 4 * Math.PI * zeta / response;
  sp.target = target;
  if (!rafOn) { rafOn = true; lastT = performance.now(); requestAnimationFrame(tickSpring); }
}

function tickSpring(now) {
  let dt = Math.min(0.032, (now - lastT) / 1000);
  lastT = now;
  let moving = false;
  ['w', 'h', 'r'].forEach((key, i) => {
    const s = sp[key], tgt = sp.target[i];
    // integra em passos pequenos para ficar estável
    for (let t = 0; t < dt; t += 0.004) {
      const h = Math.min(0.004, dt - t);
      const a = -sp.k * (s.x - tgt) - sp.c * s.v;
      s.v += a * h; s.x += s.v * h;
    }
    if (Math.abs(s.x - tgt) > 0.3 || Math.abs(s.v) > 2) moving = true; else { s.x = tgt; s.v = 0; }
  });
  island.style.width = sp.w.x.toFixed(2) + 'px';
  island.style.height = sp.h.x.toFixed(2) + 'px';
  island.style.borderRadius = Math.max(6, sp.r.x * Theme.RADIUS[theme().radius]).toFixed(2) + 'px';
  position();
  if (moving) requestAnimationFrame(tickSpring); else rafOn = false;
}

/* ---------------- modo ---------------- */
let mode = 'hidden';
function wantedMode() {
  if (!visible) return 'hidden';
  if (S && S.approvals && S.approvals.length) return 'alert';
  if (S && S.settings && S.settings.mini && !opened) return 'mini';
  if (opened) return 'full';
  if (toast) return 'toast';
  if (hovering) return 'peek';
  return 'compact';
}

function applyMode(force) {
  const m = wantedMode();
  if (m === mode && !force) return;
  const prev = mode;
  mode = m;
  island.dataset.mode = m;
  setSmallWindow(m === 'mini');
  let size = SIZES[m] || SIZES.compact;
  if (m === 'compact') size = [compactWidth(), size[1], size[2]];
  if (m === 'alert') {
    // a altura acompanha o tamanho do comando/arquivo pedido
    const a = currentAlert();
    const d = a ? String(a.detail || a.summary || '') : '';
    const lines = d.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 66)), 0);
    size = [SIZES.alert[0], 124 + Math.min(8, Math.max(1, lines)) * 17, SIZES.alert[2]];
  }
  const grow = size[0] * size[1] > (SIZES[prev] || SIZES.compact)[0] * (SIZES[prev] || SIZES.compact)[1];
  if (m !== 'hidden') island.classList.remove('is-hidden');
  setSpring(size, grow);
  if (m === 'full') requestAnimationFrame(moveInk);
  const layer = { mini: 'l-mini', compact: 'l-compact', peek: 'l-peek', full: 'l-full', alert: 'l-alert', toast: 'l-toast' }[m];
  $$('.layer').forEach((l) => l.classList.toggle('show', l.id === layer));
  if (m === 'full') drawChart();
  if (m === 'hidden') {
    setTimeout(() => { if (mode === 'hidden') { island.classList.add('is-hidden'); window.hub.hidden(); } }, 360);
  }
}

// minimizada, a janela fica do tamanho da pílula e recebe o mouse direto (sem depender do "clique atravessa")
let small = false, smallT = 0;
function setSmallWindow(v) {
  if (v === small) return;
  small = v;
  clearTimeout(smallT);
  if (v) smallT = setTimeout(() => window.hub.small(true), 350); // depois que a ilha termina de encolher
  else { over = false; window.hub.small(false); }
}
window.addEventListener('resize', () => position());

/* ---------------- mouse: só a ilha recebe cliques, o resto da janela é "vazado" ---------------- */
let over = false, down = null, dragging = false, dragged = false, rest = { x: 0, y: 0 };
const setting = (k, d) => (S && S.settings && S.settings[k] !== undefined ? S.settings[k] : d);
document.addEventListener('mousemove', (e) => {
  if (dragging || down || small) return; // com o botão apertado, a janela continua recebendo o mouse
  const now = !!(e.target && e.target.closest && e.target.closest('#island')) && mode !== 'hidden';
  if (now !== over) { over = now; window.hub.hit(over); rest = { x: e.clientX, y: e.clientY }; onHover(over); }
  else if (over && !hovering && !opened && Math.hypot(e.clientX - rest.x, e.clientY - rest.y) > 4) {
    rest = { x: e.clientX, y: e.clientY }; onHover(true); // ainda passando por cima: recomeça a espera
  }
});
document.addEventListener('mouseleave', () => { if (over && !dragging && !down && !small) { over = false; window.hub.hit(false); onHover(false); } });

function onHover(on) {
  clearTimeout(hoverT); clearTimeout(leaveT);
  if (on) {
    if (mode === 'mini' || !setting('hoverOpen', true)) return;
    // só abre se o mouse parar em cima: quem está indo clicar numa aba ou botão não dispara
    hoverT = setTimeout(() => { hovering = true; applyMode(); }, 550);
  } else {
    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    leaveT = setTimeout(() => {
      if (typing) return;
      hovering = false;
      if (opened) { opened = false; closeSheet(); }
      applyMode();
    }, opened ? 1100 : 450);
  }
}

/* arrastar para mudar de lugar */
island.addEventListener('pointerdown', (e) => {
  dragged = false;
  if (e.button !== 0 || e.target.closest('button, input, label, form, .al-detail, .cl-list, .sheet')) return;
  down = { x: e.screenX, y: e.screenY, id: e.pointerId };
  island.setPointerCapture(e.pointerId);
});
// no documento: um movimento rápido sai da ilha antes de passar dos 6 px
document.addEventListener('pointermove', (e) => {
  if (!down) return;
  const dx = e.screenX - down.x, dy = e.screenY - down.y;
  if (!dragging) {
    if (Math.hypot(dx, dy) < 6) return;
    dragging = dragged = true;
    island.classList.add('dragging');
    clearTimeout(hoverT); hovering = false;
    window.hub.drag('start');
    applyMode();
  }
  window.hub.drag('move', dx, dy);
});
function endDrag() {
  if (dragging) { window.hub.drag('end'); island.classList.remove('dragging'); }
  down = null; dragging = false;
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
window.hub.onAnchor((v) => { anchor.ax = v.ax; anchor.ay = v.ay; position(); });

function setMini(v) {
  if (S && S.settings) S.settings.mini = v;
  opened = false; hovering = false; clearTimeout(hoverT); closeSheet(); clearToast();
  window.hub.settings({ mini: v });
  applyMode();
}
island.addEventListener('contextmenu', (e) => { if (mode === 'compact' || mode === 'peek' || mode === 'mini') { e.preventDefault(); setMini(mode !== 'mini'); } });

island.addEventListener('click', () => {
  clearTimeout(hoverT);
  if (dragged) { dragged = false; return; }
  if (mode === 'mini') { setMini(false); return; }
  if (mode === 'compact' || mode === 'peek' || mode === 'toast') {
    opened = true;
    clearToast();
  }
});

/* ---------------- abas e folhas ---------------- */
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  selectTab(b.dataset.tab);
  if (tab === 'sys') drawChart();
  render();
});

function openSheet(id) {
  sheet = id;
  $$('.sheet').forEach((s) => s.classList.toggle('on', s.id === id));
  $('#l-full').classList.add('sheet-open');
}
function closeSheet() {
  sheet = null;
  $$('.sheet').forEach((s) => s.classList.remove('on'));
  $('#l-full').classList.remove('sheet-open');
  window.hub.focusable(false);
}
$$('[data-close]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); closeSheet(); }));

$('#btn-mini').addEventListener('click', (e) => { e.stopPropagation(); setMini(true); });
$('#set-top').addEventListener('click', (e) => { e.stopPropagation(); window.hub.settings({ pos: null }); });
$('#btn-phone').addEventListener('click', async (e) => {
  e.stopPropagation();
  const q = await window.hub.qr();
  $('#qr').src = q.dataUrl;
  $('#qr-url').textContent = q.url.replace(/\?t=.*/, '');
  openSheet('sheet-phone');
});
$('#btn-settings').addEventListener('click', (e) => { e.stopPropagation(); fillSettings(); openSheet('sheet-settings'); });
$('#btn-quit').addEventListener('click', () => window.hub.quit());

function fillSettings() {
  if (!S) return;
  const st = S.settings;
  $('#set-autostart').checked = st.autostart;
  $('#set-hideclosed').checked = st.hideWhenClaudeClosed;
  $('#set-fullscreen').checked = st.hideInFullscreen;
  $('#set-pinned').checked = st.pinned;
  $('#set-hover').checked = st.hoverOpen !== false;
  $$('#seg-screen button').forEach((b) => b.classList.toggle('on', b.dataset.v === (st.screenMode || 'top')));
  $('#set-weather').checked = st.weather.enabled;
  $('#city').placeholder = st.weather.city || 'Ex.: Curitiba';
  const pw = st.pushward || {};
  $('#pw-approvals').checked = pw.approvals;
  $('#pw-notify').checked = pw.notify;
  $('#pw-status').checked = pw.status;
  $('#pw-key').placeholder = pw.configured ? `conectado (${pw.keyHint})` : 'hlk_…';
  const u = pw.usage;
  const used = u ? (pw.unlimited ? ` Este mês: ${u.updates} atualizações.` : ` Este mês: ${u.updates} de ${u.freeUpdates} atualizações.`) : '';
  txt($('#pw-msg'), pw.lastError ? `Erro: ${pw.lastError}` : pw.configured ? `iPhone conectado pelo PushWard.${used}` : 'Instale o PushWard no iPhone e cole a chave (Integration Key).');
}
['approvals', 'notify', 'status'].forEach((k) => $('#pw-' + k).addEventListener('change', (e) => window.hub.pushward({ [k]: e.target.checked })));
const pwKey = $('#pw-key');
pwKey.addEventListener('mousedown', () => window.hub.focusable(true));
pwKey.addEventListener('blur', () => window.hub.focusable(false));
$('#pw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await window.hub.pushward({ key: pwKey.value });
  pwKey.value = '';
  pwKey.blur();
  txt($('#pw-msg'), r.ok ? (r.pushward.configured ? 'Chave salva. Toque em "Testar iPhone".' : 'PushWard desconectado.') : r.error);
});
$('#pw-test').addEventListener('click', async (e) => {
  e.stopPropagation();
  txt($('#pw-msg'), 'Enviando…');
  const r = await window.hub.pushwardTest();
  txt($('#pw-msg'), r.ok ? 'Pronto: chegou uma notificação no iPhone?' : `Não foi: ${r.error}`);
});
$('#seg-screen').addEventListener('click', (e) => {
  e.stopPropagation();
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  $$('#seg-screen button').forEach((x) => x.classList.toggle('on', x === b));
  window.hub.settings({ screenMode: b.dataset.v });
});
const bindSwitch = (id, key) => $(id).addEventListener('change', (e) => window.hub.settings({ [key]: e.target.checked }));
bindSwitch('#set-autostart', 'autostart');
bindSwitch('#set-hideclosed', 'hideWhenClaudeClosed');
bindSwitch('#set-fullscreen', 'hideInFullscreen');
bindSwitch('#set-pinned', 'pinned');
bindSwitch('#set-hover', 'hoverOpen');
$('#set-weather').addEventListener('change', (e) => window.hub.settings({ weather: { enabled: e.target.checked } }));
$('#sw-away').addEventListener('change', (e) => window.hub.settings({ awayManual: e.target.checked }));
$('#seg-mode').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) window.hub.settings({ approvalMode: b.dataset.v });
});

const city = $('#city');
city.addEventListener('mousedown', () => window.hub.focusable(true));
city.addEventListener('blur', () => window.hub.focusable(false));
$('#city-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = city.value.trim();
  if (!name) return;
  $('#city-msg').textContent = 'Procurando…';
  const r = await window.hub.city(name);
  $('#city-msg').textContent = r.ok ? `Tempo de ${r.city}.` : (r.error || 'Não encontrei essa cidade.');
  if (r.ok) { city.value = ''; city.placeholder = r.city; city.blur(); }
});

$$('[data-media]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); window.hub.media(b.dataset.media); }));

/* ---------------- aparência ---------------- */
// largura da ilha fechada conforme o que a pessoa escolheu mostrar nela
function compactWidth() {
  const c = theme().compact;
  let w = 26 + (c.label ? 146 : 30) + (c.cpu ? 80 : 0) + (c.ram ? 72 : 0) + (c.usage ? 76 : 0) + (c.clock ? 48 : 0);
  if (S && S.media && S.media.status === 'Playing') w += 24;
  return Math.max(96, Math.min(600, w));
}
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim();
function moveInk() {
  const b = $('#tabs button.on'), ink = $('#tab-ink');
  if (!b || !b.offsetWidth) return;
  ink.style.width = b.offsetWidth + 'px';
  ink.style.transform = `translateX(${b.offsetLeft - 3}px)`;
}
function selectTab(name) {
  tab = name;
  $$('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
  $$('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + name));
  moveInk();
}
let themeSig = '';
function applyTheme() {
  const t = theme(), sig = JSON.stringify(t);
  if (sig === themeSig) return;
  themeSig = sig;
  Theme.apply(document.documentElement, t);
  for (const k of ['cpu', 'ram', 'usage', 'clock']) $('#c-i-' + k).classList.toggle('on', t.compact[k]);
  $('#l-compact').classList.toggle('sem-texto', !t.compact.label);
  $$('#tabs button').forEach((b) => { b.hidden = !t.tabs[b.dataset.tab]; });
  if (!t.tabs[tab]) selectTab(Theme.TABS.find((n) => t.tabs[n]));
  fillStyle();
  position();
  if (mode !== 'hidden') applyMode(true);
  requestAnimationFrame(() => { moveInk(); drawChart(); });
}
function setTheme(patch, save = true) {
  if (!S) return;
  S.settings.theme = patch === null ? Theme.merge() : Theme.merge(theme(), patch);
  applyTheme();
  if (save) window.hub.settings({ theme: patch });
}
$('#st-preset').innerHTML = Object.entries(Theme.PRESETS).map(([id, p]) => `<button data-v="${id}" style="background:linear-gradient(160deg,${p.vars.ink2},${p.vars.ink});color:${p.vars.t1}">${p.name}</button>`).join('');
$('#st-accent').innerHTML = '<button class="auto" data-v="" title="Cor do tema"></button>' + Theme.ACCENTS.map((c) => `<button data-v="${c}" style="background:${c}" title="${c}"></button>`).join('');
function fillStyle() {
  const t = theme();
  $$('#st-preset button').forEach((b) => b.classList.toggle('on', b.dataset.v === t.preset));
  $$('#st-accent button').forEach((b) => b.classList.toggle('on', b.dataset.v.toLowerCase() === t.accent.toLowerCase()));
  $$('#sheet-style .seg').forEach((s) => s.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === t[s.dataset.theme])));
  $$('#sheet-style [data-c]').forEach((i) => { i.checked = t.compact[i.dataset.c]; });
  $$('#sheet-style [data-t]').forEach((i) => { i.checked = t.tabs[i.dataset.t]; });
  if (document.activeElement !== $('#st-glass')) $('#st-glass').value = t.glass;
}
$('#sheet-style').addEventListener('click', (e) => {
  e.stopPropagation();
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  const box = b.parentElement;
  if (box.id === 'st-preset') setTheme({ preset: b.dataset.v, accent: '' });
  else if (box.id === 'st-accent') setTheme({ accent: b.dataset.v });
  else if (box.dataset.theme) setTheme({ [box.dataset.theme]: b.dataset.v });
});
$$('#sheet-style [data-c]').forEach((i) => i.addEventListener('change', () => setTheme({ compact: { [i.dataset.c]: i.checked } })));
$$('#sheet-style [data-t]').forEach((i) => i.addEventListener('change', () => setTheme({ tabs: { [i.dataset.t]: i.checked } })));
$('#st-glass').addEventListener('input', (e) => setTheme({ glass: Number(e.target.value) }, false));
$('#st-glass').addEventListener('change', (e) => { setTheme({ glass: Number(e.target.value) }); e.target.blur(); });
$('#st-reset').addEventListener('click', () => setTheme(null));
const hex = $('#st-hex');
hex.addEventListener('mousedown', () => window.hub.focusable(true));
hex.addEventListener('blur', () => window.hub.focusable(false));
$('#hex-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = hex.value.trim().replace(/^#?/, '#');
  if (/^#[0-9a-f]{6}$/i.test(v)) { setTheme({ accent: v }); hex.value = ''; hex.blur(); } else { hex.value = ''; hex.placeholder = 'Ex.: #1D5BFF'; }
});
$('#btn-style').addEventListener('click', (e) => { e.stopPropagation(); fillStyle(); openSheet('sheet-style'); });

/* ---------------- pedido de permissão ---------------- */
function currentAlert() {
  const list = (S && S.approvals) || [];
  if (!list.length) return null;
  alertIdx = Math.min(alertIdx, list.length - 1);
  return list[alertIdx];
}
$('#al-allow').addEventListener('click', (e) => { e.stopPropagation(); const a = currentAlert(); if (a) window.hub.decide(a.id, 'allow'); });
$('#al-deny').addEventListener('click', (e) => { e.stopPropagation(); const a = currentAlert(); if (a) window.hub.decide(a.id, 'deny'); });
$('#al-pass').addEventListener('click', (e) => { e.stopPropagation(); const a = currentAlert(); if (a) { window.hub.decide(a.id, 'pass'); window.hub.openClaude(); } });

/* ---------------- avisos rápidos ---------------- */
const ICONS = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5h4"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5.5c0 4.3-3 7.7-7 9.5-4-1.8-7-5.2-7-9.5V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  film: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10 9.5v5l4.5-2.5z"/></svg>',
};
function showToast(t) {
  toast = t;
  $('#t-title').textContent = t.title;
  $('#t-text').textContent = t.text || '';
  const ic = $('#t-ic');
  ic.className = 't-ic ' + (t.tone || '');
  ic.innerHTML = ICONS[t.icon || 'check'];
  clearTimeout(toastTimer);
  toastTimer = setTimeout(clearToast, t.ms || 4200);
  applyMode();
}
function clearToast() { toast = null; clearTimeout(toastTimer); applyMode(); }

/* ---------------- utilidades ---------------- */
const level = (v, a = 60, b = 85) => (v == null || v < 0 ? '' : v < a ? 'good' : v < b ? 'warn' : 'bad');
const COLORS = { good: 'var(--good)', warn: 'var(--warn)', bad: 'var(--bad)', '': 'var(--t3)' };
function gb(b) { return nf1.format(b / 1073741824) + ' GB'; }
function rate(b) {
  if (b >= 1048576) return nf1.format(b / 1048576) + ' MB/s';
  if (b >= 1024) return nf0.format(b / 1024) + ' KB/s';
  return nf0.format(b) + ' B/s';
}
function hm(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}
function clock(ts) { return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  return Math.floor(s / 3600) + ' h';
}
function txt(el, v) { if (el && el.textContent !== String(v)) el.textContent = v; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function mmss(s) { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

const WX = {
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>',
  partly: '<svg viewBox="0 0 24 24"><path d="M9 4.5v1.3M3.8 9.7h1.3M5.3 6l.9.9M12.7 6l-.9.9"/><path d="M6.6 11.6A3.5 3.5 0 0 1 12.4 8"/><path d="M8 20h9a3.8 3.8 0 0 0 .4-7.6A5 5 0 0 0 8 13.4 3.3 3.3 0 0 0 8 20z"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 19h10.5a4.2 4.2 0 0 0 .5-8.4A6 6 0 0 0 6.6 11 4 4 0 0 0 7 19z"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M7 15h10.5a4 4 0 0 0 .5-8A6 6 0 0 0 6.6 7.4 3.8 3.8 0 0 0 7 15z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M7 15h10.5a4 4 0 0 0 .5-8A6 6 0 0 0 6.6 7.4 3.8 3.8 0 0 0 7 15z"/><path d="M12.5 15l-2 3.5h3l-2 3.5"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M7 14h10.5a4 4 0 0 0 .5-8A6 6 0 0 0 6.6 6.4 3.8 3.8 0 0 0 7 14z"/><path d="M8.5 18h.01M12 20h.01M15.5 18h.01M10 21.5h.01M14 21.5h.01"/></svg>',
  fog: '<svg viewBox="0 0 24 24"><path d="M4 9h16M6 13h12M4 17h16M8 21h8"/></svg>',
};
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/* ---------------- gráfico de desempenho ---------------- */
function drawChart() {
  const cv = $('#s-chart');
  if (!S || !S.system || mode !== 'full' || tab !== 'sys') return;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.strokeStyle = cssVar('line'); g.lineWidth = 1;
  for (const p of [0.25, 0.5, 0.75]) { g.beginPath(); g.moveTo(0, Math.round(H * p) + 0.5); g.lineTo(W, Math.round(H * p) + 0.5); g.stroke(); }
  const N = 90;
  const line = (arr, color, width, fill) => {
    const pts = arr.slice(-N);
    if (pts.length < 2) return;
    // logo depois de abrir há poucas amostras: elas ocupam o gráfico em vez de um canto
    const x = (i) => W - (pts.length - 1 - i) * (W / (Math.max(30, pts.length) - 1));
    const y = (v) => H - 2 - (Math.max(0, Math.min(100, v || 0)) / 100) * (H - 4);
    g.beginPath();
    pts.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
    if (fill) {
      g.save();
      g.lineTo(x(pts.length - 1), H); g.lineTo(x(0), H); g.closePath();
      const gr = g.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, cssVar('accent-soft')); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fill(); g.restore();
      g.beginPath(); pts.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
    }
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.stroke();
  };
  const h = S.system.hist;
  line(h.ram, cssVar('t3'), 1.4);
  line(h.gpu, 'rgba(139,124,255,0.9)', 1.4);
  line(h.cpu, cssVar('blue'), 2.2, true);
}

/* ---------------- render ---------------- */
function render() {
  if (!S) return;
  const sys = S.system, cl = S.claude, us = S.usage, md = S.media;

  // --- compacta
  const spark = $('#c-spark');
  let label = 'Claude', sparkCls = '';
  if (cl.waiting || (S.approvals && S.approvals.length)) { label = 'Esperando você'; sparkCls = 'waiting'; }
  else if (cl.busy) { label = cl.busy > 1 ? `Trabalhando · ${cl.busy}` : 'Trabalhando'; sparkCls = 'busy'; }
  else if (md && md.status === 'Playing') { label = md.title; }
  else if (cl.total) { label = cl.total > 1 ? `Pronto · ${cl.total}` : 'Pronto'; }
  spark.className = 'spark ' + sparkCls;
  $('#mi-dot').className = sparkCls;
  txt($('#c-label'), label);
  const eq = $('#c-eq');
  eq.classList.toggle('on', !!(md && (md.status === 'Playing' || md.status === 'Paused')));
  eq.classList.toggle('paused', !!(md && md.status !== 'Playing'));
  if (sys) {
    const lv = level(sys.cpu);
    txt($('#c-cpu'), nf0.format(Math.max(0, sys.cpu)) + '%');
    txt($('#c-ram'), nf0.format(sys.ram.pct) + '%');
    const rv = $('#c-ring-val');
    rv.style.strokeDashoffset = (47.12 * (1 - Math.max(0, Math.min(100, sys.cpu)) / 100)).toFixed(2);
    rv.style.stroke = COLORS[lv];
  }
  if (mode === 'compact' || mode === 'alert') applyMode(true);
  else if (mode === 'mini' && wantedMode() !== 'mini') applyMode();

  txt($('#c-usage'), usageView(us).label);
  txt($('#c-clock'), clock(Date.now()));

  // --- espiada
  if (sys) {
    const mini = (k, val, pct, lv) => {
      const el = $(`.mini[data-k="${k}"]`);
      txt($('.v', el), val);
      const u = $('.bar u', el);
      u.style.width = Math.max(0, Math.min(100, pct)) + '%';
      if (k !== 'net') u.style.background = COLORS[lv];
    };
    mini('cpu', nf0.format(Math.max(0, sys.cpu)) + '%', sys.cpu, level(sys.cpu));
    mini('ram', nf0.format(sys.ram.pct) + '%', sys.ram.pct, level(sys.ram.pct, 70, 88));
    mini('gpu', sys.gpu < 0 ? '–' : nf0.format(sys.gpu) + '%', sys.gpu, level(sys.gpu));
    const net = sys.net.down + sys.net.up;
    mini('net', rate(sys.net.down), Math.min(100, (Math.log10(1 + net) / 7.5) * 100), '');
  }
  let pc = 'Nenhuma sessão do Claude aberta';
  if (cl.total) {
    const s = cl.sessions[0];
    const st = s.status === 'busy' ? 'trabalhando' : s.status === 'waiting' ? 'esperando você' : 'pronto';
    pc = `${s.name} · ${st}` + (cl.total > 1 ? ` · +${cl.total - 1}` : '');
  }
  txt($('#p-claude'), pc);
  const u = usageView(us);
  txt($('#p-usage-lbl'), u.real ? 'Limite 5h' : 'Uso 5h');
  txt($('#p-usage-val'), u.label);
  $('#p-usage-bar').style.width = Math.min(100, u.pct || 0) + '%';
  $('#p-usage-bar').style.background = u.pct >= 85 ? 'var(--bad)' : u.pct >= 65 ? 'var(--warn)' : 'var(--blue)';

  if (mode === 'full') renderFull();
  if (mode === 'alert') renderAlert();
}

function usageView(us) {
  if (!us) return { pct: 0, label: '–' };
  if (us.real && us.real.five_hour) {
    const r = us.real.five_hour;
    return { pct: r.pct, label: nf0.format(r.pct) + '%', real: true, resetsAt: r.resetsAt };
  }
  if (us.block && us.block.pct != null) return { pct: us.block.pct, label: '≈' + nf0.format(us.block.pct) + '%', resetsAt: us.block.end };
  if (us.block) return { pct: 0, label: 'US$ ' + nf1.format(us.block.cost), resetsAt: us.block.end };
  return { pct: 0, label: '0%' };
}

function renderFull() {
  const sys = S.system, cl = S.claude, us = S.usage;
  if (tab === 'sys' && sys) {
    txt($('#s-cpu'), nf0.format(Math.max(0, sys.cpu)) + '%');
    txt($('#s-cpuname'), (sys.cpuName || '').replace(/\(R\)|\(TM\)|CPU|@.*$/g, '').replace(/\s+/g, ' ').trim() + ` · ${sys.cores} núcleos`);
    txt($('#s-uptime'), 'ligado há ' + hm(sys.uptime * 1000));
    const tile = (id, v, s, lv) => {
      const el = $(id);
      $('.v', el).innerHTML = (lv ? `<i class="dot ${lv === 'good' ? '' : lv}"></i>` : '') + esc(v);
      txt($('.s', el), s);
    };
    tile('#t-ram', nf0.format(sys.ram.pct) + '%', `${nf1.format(sys.ram.used / 1073741824)} de ${gb(sys.ram.total)}`, level(sys.ram.pct, 70, 88));
    tile('#t-gpu', sys.gpu < 0 ? '–' : nf0.format(sys.gpu) + '%', '3D, vídeo e IA', level(sys.gpu));
    const ds = sys.diskSpace;
    const freePct = ds ? (ds.free / ds.total) * 100 : 50;
    tile('#t-disk', ds ? gb(ds.free) : '–', `livres · ativo ${nf0.format(sys.diskActive)}%`, freePct < 8 ? 'bad' : freePct < 15 ? 'warn' : 'good');
    tile('#t-net', '↓ ' + rate(sys.net.down), '↑ ' + rate(sys.net.up), '');
    const b = sys.battery;
    if (b && b.present) {
      const lv = b.plugged ? 'good' : b.percent > 40 ? 'good' : b.percent > 15 ? 'warn' : 'bad';
      tile('#t-bat', b.percent + '%', b.plugged ? 'na tomada' : b.remaining > 0 ? `~${hm(b.remaining * 1000)} restantes` : 'na bateria', lv);
    } else tile('#t-bat', 'Tomada', 'sem bateria', '');
    tile('#t-away', S.away ? 'Longe' : 'No PC', sys.idle >= 60 ? `parado há ${hm(sys.idle * 1000)}` : 'mexendo agora', '');
    drawChart();
  }

  if (tab === 'claude') {
    const list = $('#cl-list');
    const sig = JSON.stringify(cl.sessions.map((s) => [s.id, s.status, s.last, s.name, s.ctxPct, Math.floor((Date.now() - s.updatedAt) / 60000)]));
    if (list.dataset.sig !== sig) {
      list.dataset.sig = sig;
      list.innerHTML = cl.sessions.length ? cl.sessions.map((s) => {
        const dot = s.status === 'busy' ? 'blue' : s.status === 'waiting' ? 'warn' : 'idle';
        const extra = [s.app === 'desktop' ? 'app' : 'terminal', s.model, s.ctxPct != null ? `contexto ${Math.round(s.ctxPct)}%` : ''].filter(Boolean).join(' · ');
        return `<div class="sess"><i class="dot ${dot}"></i><span class="n">${esc(s.name)}</span><span class="w">${esc(ago(s.updatedAt))}</span>` +
          `<span class="l">${esc(s.status === 'waiting' ? 'Esperando você: ' + (s.waitingFor || 'resposta') : s.last || extra)}</span></div>`;
      }).join('') : '<p class="empty">Nenhuma sessão do Claude Code aberta.<br>Quando abrir uma, ela aparece aqui e no celular.</p>';
    }
    const st = S.settings;
    $$('#seg-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.approvalMode));
    txt($('#mode-hint'), {
      auto: `Se você ficar ${Math.round(st.awayAfterSec / 60)} min sem mexer no PC, os pedidos vêm para cá e para o celular.`,
      always: 'Todo pedido de permissão vem para a ilha e para o celular.',
      notify: 'O Claude pergunta normalmente; aqui e no celular só aparece o aviso.',
    }[st.approvalMode]);
    $('#sw-away').checked = st.awayManual;
    const nt = $('#cl-notices');
    const nsig = S.notices.map((n) => n.id).join();
    if (nt.dataset.sig !== nsig) {
      nt.dataset.sig = nsig;
      nt.innerHTML = S.notices.slice(0, 6).map((n) => {
        const d = n.kind === 'done' ? '' : n.kind === 'waiting' ? 'warn' : 'blue';
        return `<div class="ntc"><i class="dot ${d}"></i><span>${clock(n.at)} · ${esc(n.title)} · ${esc(n.text)}</span></div>`;
      }).join('');
    }
  }

  if (tab === 'usage' && us) {
    const u = usageView(us);
    const pct = Math.min(100, u.pct || 0);
    const rv = $('#u-ring-val');
    rv.style.strokeDashoffset = (314.16 * (1 - pct / 100)).toFixed(2);
    rv.style.stroke = pct >= 85 ? 'var(--bad)' : pct >= 65 ? 'var(--warn)' : 'var(--blue)';
    txt($('#u-pct'), u.label);
    txt($('#u-src'), u.real ? 'limite real · 5 h' : us.block ? 'estimado · 5 h' : 'sem uso agora');
    txt($('#u-reset'), u.resetsAt ? `${clock(u.resetsAt)} (em ${hm(u.resetsAt - Date.now())})` : 'quando você usar');
    const b = us.block;
    if (b && b.projectedPct != null && us.limitEst) {
      const p = b.projectedPct;
      let msg = `≈${nf0.format(p)}% até ${clock(b.end)}`;
      if (p >= 100 && b.burnPerMin > 0) {
        // em que horário o ritmo atual chega no limite estimado
        const at = Date.now() + Math.max(0, (us.limitEst - b.cost) / b.burnPerMin) * 60000;
        msg = at <= Date.now() ? 'no limite agora' : `chega ao limite ~${clock(at)}`;
      }
      $('#u-proj').innerHTML = `<i class="dot ${p >= 100 ? 'bad' : p >= 80 ? 'warn' : ''}" style="display:inline-block;margin-right:6px"></i>${esc(msg)}`;
    } else txt($('#u-proj'), b ? `US$ ${nf1.format(b.projected)} em preço de API` : '–');
    const wk = us.real && us.real.seven_day ? `${nf0.format(us.real.seven_day.pct)}% do limite semanal` : `≈ US$ ${nf0.format(us.week.cost)} em preço de API`;
    txt($('#u-week'), wk);
    txt($('#u-model'), b ? b.model : '–');
    const days = us.week.days;
    const max = Math.max(...days.map((d) => d.cost), 0.01);
    const dsig = days.map((d) => d.cost.toFixed(2)).join();
    const box = $('#u-days');
    if (box.dataset.sig !== dsig) {
      box.dataset.sig = dsig;
      box.innerHTML = days.map((d, i) => {
        const wd = WD[new Date(d.day + 'T12:00:00').getDay()];
        return `<div class="u-day ${i === days.length - 1 ? 'today' : ''}" title="${esc(d.day)}: US$ ${nf1.format(d.cost)}"><i style="height:${Math.max(4, (d.cost / max) * 56)}px"></i><span>${wd}</span></div>`;
      }).join('');
    }
    txt($('#u-note'), u.real ? 'Número oficial informado pelo Claude Code.' : 'Estimativa local: compara a janela atual com a sua janela de 5 h mais pesada do último mês. Se usar o Claude Code no terminal, o número real aparece aqui.');
  }

  if (tab === 'widgets') {
    const md = S.media;
    if (md) {
      txt($('#m-title'), md.title || 'Sem título');
      txt($('#m-artist'), [md.artist, appName(md.app)].filter(Boolean).join(' · '));
      $('#m-bar').style.width = md.dur ? Math.min(100, (md.pos / md.dur) * 100) + '%' : '0%';
      txt($('#m-time'), md.dur ? `${mmss(md.pos)} / ${mmss(md.dur)}` : '');
      const art = $('#m-art');
      const key = md.artId || '';
      if (art.dataset.k !== key) {
        art.dataset.k = key;
        art.style.backgroundImage = key ? `url("http://127.0.0.1:${cfg.port}/api/art?t=${cfg.token}&k=${key}")` : '';
        art.classList.toggle('has-img', !!key);
      }
      $('#m-play').innerHTML = md.status === 'Playing'
        ? '<svg viewBox="0 0 24 24"><path d="M8 5h3v14H8zM13 5h3v14h-3z"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
    } else {
      txt($('#m-title'), 'Nada tocando');
      txt($('#m-artist'), 'Toque algo no Spotify, YouTube ou outro player');
      $('#m-bar').style.width = '0%'; txt($('#m-time'), '');
      $('#m-art').style.backgroundImage = ''; $('#m-art').dataset.k = ''; $('#m-art').classList.remove('has-img');
    }
    const w = S.weather;
    if (w) {
      $('#wx-ic').innerHTML = WX[w.icon] || WX.cloud;
      txt($('#wx-temp'), w.temp + '°');
      txt($('#wx-city'), w.city);
      txt($('#wx-text'), `${w.text} · sensação ${w.feels}°`);
      const t0 = w.days[0] || {};
      $('#wx-today').innerHTML = `<span>Hoje <b>${t0.max}°</b> / ${t0.min}°</span><span>Chuva <b>${t0.rain || 0}%</b></span><span>Vento <b>${w.wind} km/h</b></span><span>Umidade <b>${w.humidity}%</b></span>`;
      const sig = JSON.stringify(w.days);
      const box = $('#wx-days');
      if (box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        box.innerHTML = w.days.slice(1, 4).map((d) => `<div class="wx-day"><span>${WD[new Date(d.day + 'T12:00:00').getDay()]}</span><span class="wx-ic">${WX[d.icon] || WX.cloud}</span><b>${d.max}°</b><span>${d.min}° · ${d.rain || 0}%</span></div>`).join('');
      }
    } else {
      $('#wx-ic').innerHTML = WX.cloud;
      txt($('#wx-temp'), '–');
      txt($('#wx-city'), S.settings.weather.enabled ? 'Carregando o tempo…' : 'Previsão desligada');
      txt($('#wx-text'), S.settings.weather.enabled ? '' : 'Ligue nos ajustes');
      $('#wx-days').innerHTML = ''; $('#wx-today').innerHTML = '';
    }
  }
}

function appName(id) {
  if (!id) return '';
  const s = String(id).toLowerCase();
  if (s.includes('spotify')) return 'Spotify';
  if (s.includes('chrome')) return 'Chrome';
  if (s.includes('msedge') || s.includes('edge')) return 'Edge';
  if (s.includes('firefox')) return 'Firefox';
  if (s.includes('zune') || s.includes('media')) return 'Mídia';
  return '';
}

function renderAlert() {
  const a = currentAlert();
  if (!a) return;
  txt($('#al-title'), `Claude quer usar ${a.tool} · ${a.session}`);
  txt($('#al-count'), S.approvals.length > 1 ? `${alertIdx + 1} de ${S.approvals.length}` : '');
  txt($('#al-detail'), a.detail || a.summary);
  const total = a.expiresAt - a.createdAt;
  $('#al-timer').style.width = Math.max(0, ((a.expiresAt - Date.now()) / total) * 100) + '%';
}

/* ---------------- ligação com o processo principal ---------------- */
window.hub.onState((st) => {
  const hadAlert = S && S.approvals && S.approvals.length;
  S = st;
  applyTheme();
  if (!st.approvals.length && hadAlert) alertIdx = 0;
  applyMode();
  render();
});
window.hub.onVisible((v) => { visible = v; if (!v) { opened = false; hovering = false; closeSheet(); } applyMode(); });
window.hub.onNotice((n) => {
  if (mode === 'full' || mode === 'alert' || mode === 'mini' || dragging) return; // minimizada não abre aviso
  const map = {
    done: { icon: 'check', tone: '' },
    waiting: { icon: 'bell', tone: 'warn' },
    permission: { icon: 'shield', tone: 'blue', ms: 6500 },
    file: { icon: 'film', tone: 'blue', ms: 6000 },
  }[n.kind] || { icon: 'bell', tone: 'blue' };
  showToast({ title: n.title, text: n.text, ...map });
});
window.hub.onDecided((d) => {
  const ok = d.verb === 'permitido', no = d.verb === 'negado';
  if (!ok && !no) return;
  const where = { phone: 'pelo celular', iphone: 'pela ilha do iPhone' }[d.via] || 'pela ilha';
  showToast({ title: ok ? 'Permitido' : 'Negado', text: where, icon: ok ? 'check' : 'x', tone: ok ? '' : 'warn', ms: 2200 });
});
window.hub.config().then((c) => { cfg = c; });

// usado só pelo modo de captura de telas (--snap)
window.__debug = (m, t) => {
  if (t) { tab = t; $$('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === t)); $$('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t)); }
  visible = true; hovering = m === 'peek'; opened = m === 'full'; toast = null;
  if (m === 'toast') showToast({ title: 'Claude terminou', text: 'EDIÇÃO DE VÍDEOS · pronto para revisar', icon: 'check' });
  applyMode(true); render();
};
