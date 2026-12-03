/* Claude Hub - página do celular. Recebe o estado do PC por Server-Sent Events (só na rede local). */
const $ = (s) => document.querySelector(s);
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
let S = null, es = null, seenAsks = new Set(), audio = null;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clock = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const hm = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
const ago = (ts) => { const s = (Date.now() - ts) / 1000; return s < 60 ? 'agora' : s < 3600 ? Math.floor(s / 60) + ' min' : Math.floor(s / 3600) + ' h'; };
const gb = (b) => nf1.format(b / 1073741824) + ' GB';
const rate = (b) => (b >= 1048576 ? nf1.format(b / 1048576) + ' MB/s' : b >= 1024 ? nf0.format(b / 1024) + ' KB/s' : nf0.format(b) + ' B/s');
const level = (v, a = 60, b = 85) => (v < a ? '' : v < b ? 'warn' : 'bad');
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const WX = {
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>',
  partly: '<svg viewBox="0 0 24 24"><path d="M9 4.5v1.3M3.8 9.7h1.3M5.3 6l.9.9M12.7 6l-.9.9"/><path d="M6.6 11.6A3.5 3.5 0 0 1 12.4 8"/><path d="M8 20h9a3.8 3.8 0 0 0 .4-7.6A5 5 0 0 0 8 13.4 3.3 3.3 0 0 0 8 20z"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 19h10.5a4.2 4.2 0 0 0 .5-8.4A6 6 0 0 0 6.6 11 4 4 0 0 0 7 19z"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M7 15h10.5a4 4 0 0 0 .5-8A6 6 0 0 0 6.6 7.4 3.8 3.8 0 0 0 7 15z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M7 15h10.5a4 4 0 0 0 .5-8A6 6 0 0 0 6.6 7.4 3.8 3.8 0 0 0 7 15z"/><path d="M12.5 15l-2 3.5h3l-2 3.5"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M7 14h10.5a4 4 0 0 0 .5-8A6 6 0 0 0 6.6 6.4 3.8 3.8 0 0 0 7 14z"/><path d="M8.5 18h.01M12 20h.01M15.5 18h.01M10 21.5h.01M14 21.5h.01"/></svg>',
  fog: '<svg viewBox="0 0 24 24"><path d="M4 9h16M6 13h12M4 17h16M8 21h8"/></svg>',
};

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' } : { credentials: 'same-origin' });
  if (r.status === 401) { $('#unpaired').hidden = false; throw new Error('não pareado'); }
  return r.json();
}

/* som + vibração para pedidos novos (o navegador só libera o som depois do primeiro toque) */
document.addEventListener('pointerdown', () => {
  if (!audio) try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
}, { once: true });
function chime() {
  try { navigator.vibrate && navigator.vibrate([180, 90, 180]); } catch {}
  if (!audio) return;
  const t = audio.currentTime;
  [880, 1320].forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t + i * 0.14);
    g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.14 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.14 + 0.32);
    o.connect(g).connect(audio.destination);
    o.start(t + i * 0.14); o.stop(t + i * 0.14 + 0.35);
  });
}

function connect() {
  if (es) es.close();
  es = new EventSource('/api/events');
  es.addEventListener('state', (e) => { S = JSON.parse(e.data); setConn(true); render(); });
  es.addEventListener('approval', (e) => { const a = JSON.parse(e.data); if (!seenAsks.has(a.id)) { seenAsks.add(a.id); chime(); } });
  es.addEventListener('notice', (e) => { const n = JSON.parse(e.data); if (n.kind === 'file' || n.kind === 'done') try { navigator.vibrate && navigator.vibrate(120); } catch {} });
  es.onerror = () => { setConn(false); fetch('/api/state', { credentials: 'same-origin' }).then((r) => { if (r.status === 401) { $('#unpaired').hidden = false; es.close(); } }).catch(() => {}); };
}

function setConn(ok) {
  $('#chip-conn').innerHTML = ok ? '<i class="dot"></i>PC online' : '<i class="dot bad"></i>Sem conexão';
}

/* ---------------- render ---------------- */
// aparência: a mesma da ilha (sem transparência, que no celular só atrapalha a leitura)
let themeSig = '';
function paint() {
  const t = Theme.merge(S && S.settings && S.settings.theme), sig = JSON.stringify(t);
  if (sig === themeSig) return;
  themeSig = sig;
  const el = document.documentElement;
  Theme.apply(el, { ...t, glass: 0 });
  el.style.colorScheme = t.preset === 'gelo' || t.preset === 'claude' ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]').content = Theme.PRESETS[t.preset].vars.ink;
  document.querySelectorAll('#st-preset button').forEach((b) => b.classList.toggle('on', b.dataset.v === t.preset));
  document.querySelectorAll('#st-accent button').forEach((b) => b.classList.toggle('on', b.dataset.v.toLowerCase() === t.accent.toLowerCase()));
}
document.getElementById('st-preset').innerHTML = Object.entries(Theme.PRESETS).map(([id, p]) => `<button data-v="${id}" style="background:linear-gradient(160deg,${p.vars.ink2},${p.vars.ink});color:${p.vars.t1}">${p.name}</button>`).join('');
document.getElementById('st-accent').innerHTML = '<button class="auto" data-v="" aria-label="Cor do tema"></button>' + Theme.ACCENTS.map((c) => `<button data-v="${c}" style="background:${c}" aria-label="${c}"></button>`).join('');
for (const [id, patch] of [['st-preset', (v) => ({ preset: v, accent: '' })], ['st-accent', (v) => ({ accent: v })]]) {
  document.getElementById(id).addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) api('/api/settings', { theme: patch(b.dataset.v) }).catch(() => {}); });
}

function render() {
  if (S) paint();
  if (!S) return;
  $('#chip-away').textContent = S.away ? 'Longe do PC' : 'No PC';
  renderAsks(); renderFiles(); renderSessions(); renderPC(); renderUsage(); renderMusic(); renderWeather(); renderNotices(); renderSettings();
  const n = S.approvals.length;
  document.title = n ? `(${n}) Permissão pendente · Claude Hub` : 'Claude Hub';
}

function renderAsks() {
  const box = $('#approvals');
  const ids = S.approvals.map((a) => a.id).join();
  if (box.dataset.sig !== ids) {
    box.dataset.sig = ids;
    S.approvals.forEach((a) => { if (!seenAsks.has(a.id)) { seenAsks.add(a.id); chime(); } });
    box.innerHTML = S.approvals.map((a) => `
      <div class="ask" data-id="${a.id}">
        <div class="t"><i class="dot warn pulse"></i>Claude quer usar ${esc(a.tool)}</div>
        <div class="s">${esc(a.session)}${a.project && a.project !== a.session ? ' · ' + esc(a.project) : ''}</div>
        <pre>${esc(a.detail || a.summary)}</pre>
        <div class="b"><button class="btn no" data-d="deny">Negar</button><button class="btn yes" data-d="allow">Permitir</button></div>
        <button class="pass" data-d="pass">Responder no PC</button>
        <i class="timer"></i>
      </div>`).join('');
  }
  for (const a of S.approvals) {
    const el = box.querySelector(`[data-id="${a.id}"] .timer`);
    if (el) el.style.width = Math.max(0, ((a.expiresAt - Date.now()) / (a.expiresAt - a.createdAt)) * 100) + '%';
  }
}
$('#approvals').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-d]');
  if (!b) return;
  const card = b.closest('.ask');
  card.style.opacity = '0.5';
  card.querySelectorAll('button').forEach((x) => (x.disabled = true));
  try { navigator.vibrate && navigator.vibrate(30); } catch {}
  await api('/api/decide', { id: card.dataset.id, behavior: b.dataset.d, via: 'phone' }).catch(() => {});
});

const sizeTxt = (b) => (b >= 1073741824 ? nf1.format(b / 1073741824) + ' GB' : nf1.format(Math.max(0.1, b / 1048576)) + ' MB');
const durTxt = (s) => { if (!s) return ''; s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function renderFiles() {
  const files = S.files || [];
  $('#sec-files').hidden = !files.length;
  const sig = files.map((f) => f.id + f.mtime + Math.floor((Date.now() - f.mtime) / 60000)).join();
  const box = $('#files');
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.innerHTML = files.map((f) => {
    const fresh = Date.now() - f.mtime < 3 * 3600000;
    const meta = [f.folder, sizeTxt(f.size), durTxt(f.duration), ago(f.mtime)].filter(Boolean).join(' · ');
    const th = f.hasThumb ? `background-image:url('/api/thumb?id=${f.id}&v=${Math.round(f.mtime)}')` : '';
    return `<div class="file" data-id="${f.id}"><span class="th ${f.kind}" style="${th}"></span><div style="min-width:0"><div class="n">${esc(f.name)}</div><div class="m">${esc(meta)}</div></div>${fresh ? '<span class="new">novo</span>' : '<span></span>'}</div>`;
  }).join('');
}
$('#files').addEventListener('click', (e) => {
  const row = e.target.closest('.file');
  if (!row) return;
  const f = (S.files || []).find((x) => x.id === row.dataset.id);
  if (!f) return;
  const src = `/api/file?id=${f.id}&v=${Math.round(f.mtime)}`;
  $('#sheet-title').textContent = f.name;
  $('#sheet-body').innerHTML = (f.kind === 'video'
    ? `<video class="player" src="${src}" controls playsinline autoplay preload="metadata"></video>`
    : `<img class="player" src="${src}" alt="${esc(f.name)}" style="object-fit:contain" />`) +
    `<div class="file-meta">${esc([f.folder, sizeTxt(f.size), durTxt(f.duration), f.width ? `${f.width}×${f.height}` : ''].filter(Boolean).join(' · '))}</div>` +
    `<a class="dl" href="${src}&dl=1" download="${esc(f.name)}">Baixar para o celular</a>`;
  $('#sheet').hidden = false;
});
function closeSheet() {
  const v = document.querySelector('#sheet-body video');
  if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
  $('#sheet-body').innerHTML = '';
  $('#sheet').hidden = true;
}

function renderSessions() {
  const box = $('#sessions');
  const cl = S.claude;
  const sig = JSON.stringify(cl.sessions.map((s) => [s.id, s.status, s.last, s.ctxPct, Math.floor((Date.now() - s.updatedAt) / 60000)]));
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  if (!cl.sessions.length) { box.innerHTML = '<p class="hint">Nenhuma sessão do Claude Code aberta no PC.</p>'; return; }
  box.innerHTML = cl.sessions.map((s) => {
    const dot = s.status === 'busy' ? 'blue pulse' : s.status === 'waiting' ? 'warn' : 'idle';
    const st = s.status === 'busy' ? 'Trabalhando' : s.status === 'waiting' ? 'Esperando você' : 'Pronto';
    const meta = [st, s.app === 'desktop' ? 'app' : 'terminal', s.model, s.ctxPct != null ? `contexto ${Math.round(s.ctxPct)}%` : ''].filter(Boolean).join(' · ');
    return `<div class="sess" data-id="${s.id}" data-name="${esc(s.name)}"><i class="dot ${dot}"></i><span class="n">${esc(s.name)}</span><span class="w">${ago(s.updatedAt)}</span><span class="m">${esc(meta)}</span><span class="l">${esc(s.last)}</span></div>`;
  }).join('');
}
$('#sessions').addEventListener('click', async (e) => {
  const row = e.target.closest('.sess');
  if (!row) return;
  $('#sheet-title').textContent = row.dataset.name;
  $('#sheet-body').innerHTML = '<p class="hint">Carregando…</p>';
  $('#sheet').hidden = false;
  const msgs = await api('/api/messages?id=' + encodeURIComponent(row.dataset.id)).catch(() => []);
  $('#sheet-body').innerHTML = msgs.length ? msgs.map((m) => m.role === 'tool'
    ? `<div class="msg tool">↳ ${esc(m.tool)}${m.count > 1 ? ` ×${m.count}` : ''}: ${esc(m.text)}</div>`
    : `<div class="msg ${m.role}">${esc(m.text)}</div>`).join('') : '<p class="hint">Sem mensagens para mostrar.</p>';
  const b = $('#sheet-body'); b.scrollTop = b.scrollHeight;
});
$('#sheet-close').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

function spark(arr) {
  const pts = (arr || []).map((v) => (v == null ? 0 : v));
  if (pts.length < 2) return '';
  const max = 100, n = pts.length;
  const d = pts.map((v, i) => `${(i / (n - 1)) * 100},${34 - (Math.min(max, v) / max) * 32}`).join(' L');
  return `<svg viewBox="0 0 100 34" preserveAspectRatio="none"><path class="f" d="M0,34 L${d} L100,34 Z"/><path class="l" d="M${d}"/></svg>`;
}
function sparkNet(arr) {
  const pts = (arr || []).map((v) => Math.log10(1 + (v || 0)) / 7.5 * 100);
  return spark(pts);
}

function renderPC() {
  const s = S.system;
  if (!s) { $('#pc').innerHTML = '<p class="hint">Lendo os sensores…</p>'; return; }
  const met = (k, v, lv, sp) => `<div class="met"><small>${k}</small><b>${lv !== null ? `<i class="dot ${lv}"></i>` : ''}${v}</b>${sp}</div>`;
  $('#pc').innerHTML =
    met('CPU', nf0.format(Math.max(0, s.cpu)) + '%', level(s.cpu), spark(s.hist.cpu)) +
    met('RAM', nf0.format(s.ram.pct) + '%', level(s.ram.pct, 70, 88), spark(s.hist.ram)) +
    met('GPU', s.gpu < 0 ? '–' : nf0.format(s.gpu) + '%', level(s.gpu), spark(s.hist.gpu)) +
    met('REDE', rate(s.net.down), null, sparkNet(s.hist.down));
  const b = s.battery || {};
  const rows = [
    ['Memória', `${gb(s.ram.used)} de ${gb(s.ram.total)}`],
    ['Disco C:', s.diskSpace ? `${gb(s.diskSpace.free)} livres` : '–'],
    ['Envio', rate(s.net.up)],
    ['Bateria', b.present ? `${b.percent}%${b.plugged ? ' · na tomada' : ''}` : 'sem bateria'],
    ['Ligado há', hm(s.uptime * 1000)],
  ];
  $('#pc-rows').innerHTML = rows.map(([a, v]) => `<div class="row"><span>${a}</span><span>${esc(v)}</span></div>`).join('');
}

function usageView(us) {
  if (us.real && us.real.five_hour) return { pct: us.real.five_hour.pct, label: nf0.format(us.real.five_hour.pct) + '%', src: 'limite real · 5 h', resetsAt: us.real.five_hour.resetsAt };
  if (us.block && us.block.pct != null) return { pct: us.block.pct, label: '≈' + nf0.format(us.block.pct) + '%', src: 'estimado · 5 h', resetsAt: us.block.end };
  return { pct: 0, label: '0%', src: us.block ? 'janela ativa' : 'sem uso agora', resetsAt: us.block ? us.block.end : null };
}

function renderUsage() {
  const us = S.usage;
  if (!us) return;
  const u = usageView(us);
  const pct = Math.min(100, u.pct || 0);
  const ring = $('#u-ring');
  ring.style.strokeDashoffset = (314.16 * (1 - pct / 100)).toFixed(2);
  ring.style.stroke = pct >= 85 ? 'var(--bad)' : pct >= 65 ? 'var(--warn)' : 'var(--blue)';
  $('#u-pct').textContent = u.label;
  $('#u-src').textContent = u.src;
  const b = us.block;
  let proj = '–';
  if (b && b.projectedPct != null && us.limitEst) {
    proj = `≈${nf0.format(b.projectedPct)}% até ${clock(b.end)}`;
    if (b.projectedPct >= 100 && b.burnPerMin > 0) {
      const at = Date.now() + Math.max(0, (us.limitEst - b.cost) / b.burnPerMin) * 60000;
      proj = at <= Date.now() ? 'no limite agora' : `limite ~${clock(at)}`;
    }
  }
  const rows = [
    ['Renova', u.resetsAt ? `${clock(u.resetsAt)} (em ${hm(u.resetsAt - Date.now())})` : '–'],
    ['Ritmo atual', proj],
    ['Semana', us.real && us.real.seven_day ? `${nf0.format(us.real.seven_day.pct)}% do limite` : `≈ US$ ${nf0.format(us.week.cost)}`],
    ['Modelo', b ? b.model : '–'],
  ];
  $('#u-rows').innerHTML = rows.map(([a, v]) => `<div class="row"><span>${a}</span><span>${esc(v)}</span></div>`).join('');
  const days = us.week.days, max = Math.max(...days.map((d) => d.cost), 0.01);
  $('#u-days').innerHTML = days.map((d, i) => `<div class="day ${i === days.length - 1 ? 'today' : ''}"><i style="height:${Math.max(4, (d.cost / max) * 56)}px"></i><span>${WD[new Date(d.day + 'T12:00:00').getDay()]}</span></div>`).join('');
  $('#u-note').textContent = u.real ? 'Número oficial informado pelo Claude Code.' : 'Estimativa feita no PC (comparando com sua janela de 5 h mais pesada do mês). Valores em US$ são o equivalente em preço de API, não uma cobrança.';
}

function renderMusic() {
  const m = S.media;
  $('#sec-music').hidden = !m;
  if (!m) return;
  $('#m-title').textContent = m.title || 'Sem título';
  $('#m-artist').textContent = m.artist || '';
  $('#m-bar').style.width = m.dur ? Math.min(100, (m.pos / m.dur) * 100) + '%' : '0%';
  const art = $('#m-art');
  if (art.dataset.k !== (m.artId || '')) {
    art.dataset.k = m.artId || '';
    art.style.backgroundImage = m.artId ? `url("/api/art?k=${m.artId}")` : '';
  }
  $('#m-play').innerHTML = m.status === 'Playing' ? '<svg viewBox="0 0 24 24"><path d="M8 5h3v14H8zM13 5h3v14h-3z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
}
document.querySelectorAll('[data-media]').forEach((b) => b.addEventListener('click', () => api('/api/media', { cmd: b.dataset.media }).catch(() => {})));

function renderWeather() {
  const w = S.weather;
  $('#sec-weather').hidden = !w;
  if (!w) return;
  $('#wx-city').textContent = w.city;
  $('#wx-ic').innerHTML = WX[w.icon] || WX.cloud;
  $('#wx-temp').textContent = w.temp + '°';
  const t = w.days[0] || {};
  $('#wx-text').textContent = `${w.text} · máx ${t.max}° mín ${t.min}° · chuva ${t.rain || 0}%`;
  const sig = JSON.stringify(w.days);
  if ($('#wx-days').dataset.sig !== sig) {
    $('#wx-days').dataset.sig = sig;
    $('#wx-days').innerHTML = w.days.slice(1, 4).map((d) => `<div class="wx-day"><span>${WD[new Date(d.day + 'T12:00:00').getDay()]}</span><span class="wx-ic">${WX[d.icon] || WX.cloud}</span><b>${d.max}°</b><span>${d.min}° · ${d.rain || 0}%</span></div>`).join('');
  }
}

function renderNotices() {
  const box = $('#notices');
  const sig = S.notices.map((n) => n.id).join();
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.innerHTML = S.notices.length ? S.notices.map((n) => {
    const d = n.kind === 'done' ? '' : n.kind === 'waiting' ? 'warn' : 'blue';
    return `<div class="ntc"><time>${clock(n.at)}</time><i class="dot ${d}"></i><span>${esc(n.title)} · ${esc(n.text)}</span></div>`;
  }).join('') : '<p class="hint">Nada por enquanto.</p>';
}

function renderSettings() {
  const st = S.settings;
  document.querySelectorAll('#seg-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.approvalMode));
  $('#mode-hint').textContent = {
    auto: `Quando você fica ${Math.round(st.awayAfterSec / 60)} min sem mexer no PC, os pedidos vêm para cá.`,
    always: 'Todo pedido de permissão vem para cá e para a ilha.',
    notify: 'O Claude pergunta no PC; aqui só aparece o aviso.',
  }[st.approvalMode];
  if (document.activeElement !== $('#sw-away')) $('#sw-away').checked = st.awayManual;
  document.querySelectorAll('#seg-screen button').forEach((b) => b.classList.toggle('on', b.dataset.v === (st.screenMode || 'top')));
  $('#city').placeholder = st.weather.city || 'Ex.: Curitiba';
  const pw = st.pushward || {};
  $('#pw-approvals').checked = pw.approvals;
  $('#pw-notify').checked = pw.notify;
  $('#pw-status').checked = pw.status;
  $('#pw-unlimited').checked = pw.unlimited;
  $('#pw-usage').textContent = pwUsageText(pw);
  $('#pw-key').placeholder = pw.configured ? `conectado (${pw.keyHint})` : 'hlk_…';
  if (!pwBusy) $('#pw-msg').textContent = pw.lastError ? `Erro: ${pw.lastError}` : pw.configured ? 'Conectado. Os pedidos aparecem na ilha quando você estiver longe do PC (ou em "Sempre aqui").' : '';
}
// uso do mês contado pelo hub (conta para mais); no grátis o cartão ao vivo é econômico e tem teto próprio
function pwUsageText(pw) {
  const u = pw.usage;
  if (!pw.configured || !u) return '';
  if (pw.unlimited) return `Este mês: ${u.updates} atualizações e ${u.notifications} avisos (plano pago, sem limite).`;
  const live = pw.status ? (pw.statusCapped
    ? ' O status ao vivo chegou ao teto e volta no mês que vem; os pedidos continuam.'
    : ` Status ao vivo econômico: ${u.status} de ${u.statusBudget}, muda no máximo a cada 30 min.`) : '';
  return `Este mês: ${u.updates} de ${u.freeUpdates} atualizações e ${u.notifications} de ${u.freeNotifications} avisos.${live}`;
}
let pwBusy = false;
['approvals', 'notify', 'status', 'unlimited'].forEach((k) => $('#pw-' + k).addEventListener('change', (e) => api('/api/pushward', { [k]: e.target.checked }).catch(() => {})));
$('#pw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  pwBusy = true;
  const r = await api('/api/pushward', { key: $('#pw-key').value }).catch(() => ({ ok: false, error: 'Sem conexão com o PC.' }));
  $('#pw-key').value = '';
  $('#pw-msg').textContent = r.ok ? (r.pushward.configured ? 'Chave salva. Toque em "Testar no iPhone".' : 'PushWard desconectado.') : r.error;
  setTimeout(() => (pwBusy = false), 4000);
});
$('#pw-test').addEventListener('click', async () => {
  pwBusy = true;
  $('#pw-msg').textContent = 'Enviando…';
  const r = await api('/api/pushward/test', {}).catch(() => ({ ok: false, error: 'Sem conexão com o PC.' }));
  $('#pw-msg').textContent = r.ok ? 'Enviado: deve chegar uma notificação do PushWard agora.' : `Não foi: ${r.error}`;
  setTimeout(() => (pwBusy = false), 6000);
});
$('#seg-mode').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) api('/api/settings', { approvalMode: b.dataset.v }).catch(() => {}); });
$('#seg-screen').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) api('/api/settings', { screenMode: b.dataset.v }).catch(() => {}); });
$('#sw-away').addEventListener('change', (e) => api('/api/settings', { awayManual: e.target.checked }).catch(() => {}));
$('#city-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#city').value.trim();
  if (!name) return;
  $('#city-msg').textContent = 'Procurando…';
  const r = await api('/api/city', { name }).catch(() => ({ ok: false }));
  $('#city-msg').textContent = r.ok ? `Tempo de ${r.city}.` : (r.error || 'Não encontrei essa cidade.');
  if (r.ok) $('#city').value = '';
});

setInterval(() => { if (S) { renderAsks(); } }, 1000);
connect();
