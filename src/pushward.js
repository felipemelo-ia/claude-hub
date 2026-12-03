// Ponte com o PushWard (app da App Store) para mostrar o hub na ilha dinâmica do iPhone.
//  - pedidos de permissão: cartão "approval" com Permitir / Negar; a resposta volta lendo a atividade (?wait=25),
//    então funciona até no 4G e nada do PC fica exposto na internet;
//  - avisos (Claude terminou / esperando você) como notificação, só quando você está longe do PC;
//  - opcional: cartão de status ao vivo (template "board": CPU, RAM, GPU e uso do Claude).
//    Econômico por padrão (plano grátis: 250 atualizações/mês, divididas com os pedidos de permissão).
// Atenção: o texto desses cartões passa pelos servidores do PushWard (é assim que a Apple entrega no iPhone).
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { DIR } = require('./config');

const STATUS_SLUG = 'claude-hub-status';
const FREE_UPDATES = 250, FREE_NOTIFICATIONS = 500;
const USAGE_FILE = path.join(DIR, 'pushward-usage.json');
const monthKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const dayKey = () => { const d = new Date(); return `${monthKey()}-${String(d.getDate()).padStart(2, '0')}`; };
const BLUE = '#2c63e6', GOOD = '#2fc46b', WARN = '#f2a93b', BAD = '#ef4c4c';
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const lvl = (v, a = 60, b = 85) => (v < a ? GOOD : v < b ? WARN : BAD);

class PushWard {
  constructor(hub) {
    this.hub = hub;
    this.pending = new Map(); // id da aprovação -> { slug }
    this.status = { live: false, sig: '', at: 0, claudeState: '', closedSince: 0, capped: false };
    this.lastError = null;
    this.lastOkAt = 0;
    this._usage = null;
  }

  /* ---------- contagem do mês (feita pelo hub; conta para mais, nunca para menos) ---------- */
  usage() {
    const month = monthKey();
    if (this._usage && this._usage.month === month) return this._usage;
    let u = null;
    try { u = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')); } catch {}
    if (!u || u.month !== month) u = { month, status: 0, approvals: 0, notifications: 0 };
    return (this._usage = u);
  }

  count(bucket) {
    const u = this.usage();
    u[bucket] = (u[bucket] || 0) + 1;
    if (bucket === 'status') {
      if (u.day !== dayKey()) { u.day = dayKey(); u.statusToday = 0; }
      u.statusToday += 1;
    }
    try { fs.writeFileSync(USAGE_FILE, JSON.stringify(u)); } catch {}
  }

  statusBudget() {
    return this.cfg.unlimited ? Infinity : Math.max(10, Number(this.cfg.statusBudget) || 150);
  }

  get cfg() { return this.hub.cfg.pushward || {}; }
  enabled() { return !!(this.cfg.enabled && this.cfg.key); }

  start() {
    this.hub.on('approval', (a) => this.onApproval(a).catch((e) => this.fail(e)));
    this.hub.on('decided', (d) => this.onDecided(d).catch((e) => this.fail(e)));
    this.hub.on('notice', (n) => this.onNotice(n).catch((e) => this.fail(e)));
    this.timer = setInterval(() => this.tickStatus().catch((e) => this.fail(e)), 10000);
  }

  stop() { clearInterval(this.timer); }

  fail(e) { this.lastError = String((e && e.message) || e); }

  request(method, route, body, { merge = false, timeout = 15000, bucket = null } = {}) {
    const base = new URL(this.cfg.apiBase || 'https://api.pushward.app');
    const url = new URL(route, base);
    const lib = url.protocol === 'http:' ? http : https;
    const data = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = lib.request(url, {
        method,
        timeout,
        headers: {
          authorization: `Bearer ${this.cfg.key}`,
          accept: 'application/json',
          'user-agent': 'claude-hub/1.0',
          ...(data ? { 'content-type': merge ? 'application/merge-patch+json' : 'application/json', 'content-length': Buffer.byteLength(data) } : {}),
        },
      }, (res) => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (b += d));
        res.on('end', () => {
          let json = null;
          try { json = b ? JSON.parse(b) : null; } catch {}
          if (res.statusCode >= 400) {
            const code = json && (json.code || json.title || json.detail);
            const err = new Error(`PushWard ${res.statusCode}${code ? ' ' + code : ''}`);
            err.status = res.statusCode; err.retryAfter = Number(res.headers['retry-after']) || 0;
            return reject(err);
          }
          this.lastOkAt = Date.now(); this.lastError = null;
          if (bucket) this.count(bucket);
          resolve(json);
        });
      });
      req.on('timeout', () => req.destroy(new Error('PushWard: sem resposta')));
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  // Botão "Testar" dos ajustes: manda uma notificação simples
  async test() {
    await this.request('POST', '/notifications', {
      title: 'Claude Hub conectado',
      body: 'Os pedidos de permissão do Claude vão aparecer na ilha do seu iPhone.',
      level: 'active',
    }, { bucket: 'notifications' });
    return true;
  }

  /* ---------- pedidos de permissão ---------- */
  async onApproval(a) {
    if (!this.enabled() || this.cfg.approvals === false) return;
    const slug = 'claude-perm-' + a.id.slice(0, 10);
    this.pending.set(a.id, { slug });
    await this.request('POST', '/activities', { slug, name: clip(`Permitir ${a.tool}?`, 40), priority: 9, ended_ttl: 120, dismissal_ttl: 15 }, { bucket: 'approvals' });
    const label = /bash|powershell/i.test(a.tool) ? 'Comando' : /edit|write/i.test(a.tool) ? 'Arquivo' : a.tool;
    await this.request('PATCH', `/activities/${slug}`, {
      state: 'ongoing',
      content: {
        template: 'approval',
        state: clip(`${a.session}: ${a.summary || a.tool}`, 250),
        source: 'Claude Code',
        icon: 'terminal',
        accent_color: BLUE,
        details: [
          { label: 'Sessão', value: clip(a.session, 64) },
          { label: clip(label, 24), value: clip(a.summary || a.tool, 64) },
        ],
        options: [
          { id: 'allow', title: 'Permitir', style: 'primary' },
          { id: 'deny', title: 'Negar', style: 'destructive' },
        ],
        end_date: Math.floor(a.expiresAt / 1000),
        on_expire: 'none',
      },
    }, { merge: true, bucket: 'approvals' });
    this.waitAnswer(a.id);
  }

  async waitAnswer(id) {
    while (this.pending.has(id)) {
      const { slug } = this.pending.get(id);
      let act;
      try {
        act = await this.request('GET', `/activities/${slug}?wait=25`, undefined, { timeout: 35000 });
      } catch (e) {
        this.fail(e);
        await new Promise((r) => setTimeout(r, Math.max(3, e.retryAfter || 0) * 1000));
        continue;
      }
      const ans = act && act.content && act.content.answer;
      if (ans && (ans.option === 'allow' || ans.option === 'deny')) {
        this.pending.get(id).answered = true;
        this.hub.decide(id, ans.option, 'iphone');
        return;
      }
      if (act && act.state === 'ended') { this.pending.delete(id); return; }
    }
  }

  async onDecided(d) {
    const p = this.pending.get(d.id);
    if (!p) return;
    this.pending.delete(d.id);
    // respondido no PC, na página do celular ou expirou: tira o cartão do iPhone na hora
    if (!p.answered) await this.request('DELETE', `/activities/${p.slug}`, undefined, { bucket: 'approvals' });
  }

  /* ---------- avisos quando você está longe ---------- */
  // também aparece no Apple Watch (o iPhone repassa as notificações quando está bloqueado)
  async onNotice(n) {
    if (!this.enabled() || this.cfg.notify === false || !this.hub.isAway()) return;
    if (!['done', 'waiting', 'file'].includes(n.kind)) return;
    const title = n.kind === 'file' ? `🎬 ${n.title}` : n.title;
    const body = n.kind === 'done' && n.detail ? `${n.text}\n${clip(n.detail, 160)}` : clip(n.text, 180);
    await this.request('POST', '/notifications', { title, body, level: n.kind === 'waiting' ? 'time-sensitive' : 'active' }, { bucket: 'notifications' });
  }

  /* ---------- cartão de status ao vivo (opcional) ---------- */
  // Econômico (padrão, plano grátis): o cartão abre quando o Claude abre e fecha quando ele fecha. No meio, só muda
  // quando o estado do Claude muda, dentro de uma cota por dia que espalha o teto do mês (statusBudget, 200 de 250),
  // para sobrar atualização para os pedidos de Permitir / Negar. "Pronto" e "Esperando você" saem na hora;
  // o resto espera de 5 a 30 min, conforme o que sobra da cota do dia.
  // Plano pago (unlimited): estado na hora e números a cada 2 min.
  async tickStatus() {
    if (this.status.busy) return;
    this.status.busy = true;
    try { await this.stepStatus(); } finally { this.status.busy = false; }
  }

  async endStatus() {
    this.status.live = false;
    await this.request('PATCH', `/activities/${STATUS_SLUG}`, { state: 'ended' }, { merge: true, bucket: 'status' }).catch(() => {});
  }

  // quantas atualizações do cartão cabem hoje: o que sobra do teto do mês dividido pelos dias que faltam
  dayAllows(extra) {
    const u = this.usage();
    const d = new Date();
    const usedToday = u.day === dayKey() ? u.statusToday || 0 : 0;
    const daysLeft = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
    const allowance = Math.ceil((this.statusBudget() - (u.status - usedToday)) / daysLeft);
    return usedToday + extra <= allowance;
  }

  // quantas atualizações ainda cabem hoje (já descontando 1 para fechar o cartão)
  dayLeft() {
    const u = this.usage();
    const d = new Date();
    const usedToday = u.day === dayKey() ? u.statusToday || 0 : 0;
    const daysLeft = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
    const allowance = Math.ceil((this.statusBudget() - (u.status - usedToday)) / daysLeft);
    return Math.max(0, allowance - usedToday - 1);
  }

  // espaço entre atualizações comuns: o resto do dia dividido pelo que sobra da cota de hoje (entre 5 e 30 min)
  ecoGapMs(now) {
    const end = new Date(now); end.setHours(23, 59, 59, 999);
    const left = this.dayLeft();
    if (left <= 0) return Infinity;
    const gap = (end - now) / left;
    return Math.min(30 * 60000, Math.max(5 * 60000, gap));
  }

  async stepStatus() {
    const want = this.enabled() && this.cfg.status;
    const st = this.hub.state();
    const sys = st.system;
    const now = Date.now();
    const claudeOpen = (sys && sys.claudeProc && (sys.claudeProc.desktop || sys.claudeProc.cli > 0)) || st.claude.total > 0;
    // só fecha depois de 1 min com o Claude fechado (reabrir rápido não gasta um cartão novo)
    if (claudeOpen) this.status.closedSince = 0;
    else if (!this.status.closedSince) this.status.closedSince = now;
    const closed = !claudeOpen && now - this.status.closedSince >= 60000;
    if (!want || !sys || closed) { if (this.status.live) await this.endStatus(); return; }
    if (!claudeOpen) return;
    const eco = !this.cfg.unlimited;
    const budget = this.statusBudget();
    const used = this.usage().status;
    // teto do mês: guarda 1 para fechar o cartão
    if (used + 1 >= budget) { this.status.capped = true; if (this.status.live) await this.endStatus(); return; }
    this.status.capped = false;
    const cl = st.claude;
    const claudeState = cl.waiting || st.approvals.length ? 'Esperando você' : cl.busy ? 'Trabalhando' : cl.total ? 'Pronto' : 'Claude aberto';
    const u = st.usage || {};
    const usagePct = u.real && u.real.five_hour ? u.real.five_hour.pct : u.block && u.block.pct != null ? u.block.pct : 0;
    const round5 = (v) => String(Math.max(0, Math.round(v / 5) * 5));
    const tiles = [
      { label: 'CPU', value: String(Math.max(0, Math.round(sys.cpu))), unit: '%', icon: 'cpu', color: lvl(sys.cpu) },
      { label: 'RAM', value: String(Math.round(sys.ram.pct)), unit: '%', icon: 'memorychip', color: lvl(sys.ram.pct, 70, 88) },
      { label: 'GPU', value: sys.gpu < 0 ? '–' : String(Math.round(sys.gpu)), unit: sys.gpu < 0 ? '' : '%', icon: 'display', color: lvl(Math.max(0, sys.gpu)) },
      { label: u.real ? 'Limite 5h' : 'Uso 5h', value: String(Math.round(usagePct)), unit: '%', icon: 'gauge.with.needle', color: usagePct >= 85 ? BAD : usagePct >= 65 ? WARN : BLUE },
    ];
    // no econômico os números ficam parados entre uma atualização e outra: no lugar da GPU, mostra a hora deles
    if (eco) {
      const t = new Date(now);
      tiles[2] = { label: 'Atualizado', value: `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`, unit: '', icon: 'clock', color: BLUE };
    }
    const name = cl.sessions[0] ? clip(cl.sessions[0].name, 28) : '';
    const content = {
      template: 'board',
      state: name ? `${claudeState} · ${name}` : claudeState,
      icon: 'asterisk',
      accent_color: BLUE,
      tiles,
    };
    const sig = eco
      ? `${claudeState}|${name}`
      : [claudeState, name, round5(sys.cpu), round5(sys.ram.pct), round5(Math.max(0, sys.gpu)), round5(usagePct)].join('|');
    if (this.status.live) {
      if (sig === this.status.sig) return;
      if (eco) {
        // mudanças que importam (o Claude terminou ou está esperando você) saem na hora, com só 1 min de folga;
        // as outras esperam um espaço que se ajusta à cota que sobra no dia
        const important = claudeState === 'Esperando você' || (claudeState === 'Pronto' && this.status.claudeState !== 'Pronto');
        const gap = important ? 60000 : this.ecoGapMs(now);
        if (now - this.status.at < gap || this.dayLeft() < 1) return;
      } else {
        const every = Math.max(60, Number(this.cfg.statusIntervalSec) || 120) * 1000;
        if (claudeState === this.status.claudeState && now - this.status.at < every) return;
      }
    } else if (used + 3 > budget) {
      this.status.capped = true; // abrir custa 2 e fechar 1
      return;
    }
    if (!this.status.live) {
      await this.request('POST', '/activities', { slug: STATUS_SLUG, name: 'Claude Hub', priority: 3, stale_ttl: eco ? 14400 : 1800, ended_ttl: 60 }, { bucket: 'status' });
    }
    await this.request('PATCH', `/activities/${STATUS_SLUG}`, { state: 'ongoing', content }, { merge: true, bucket: 'status' });
    this.status = { ...this.status, live: true, sig, at: now, claudeState };
  }

  snapshot() {
    const c = this.cfg;
    return {
      enabled: !!c.enabled, configured: !!c.key, keyHint: c.key ? '…' + c.key.slice(-4) : '',
      approvals: c.approvals !== false, notify: c.notify !== false, status: !!c.status,
      lastError: this.lastError, lastOkAt: this.lastOkAt, statusLive: this.status.live,
      unlimited: !!c.unlimited, statusCapped: this.status.capped,
      usage: this.usageSummary(),
    };
  }

  usageSummary() {
    const u = this.usage();
    return {
      month: u.month, updates: (u.status || 0) + (u.approvals || 0), status: u.status || 0, approvals: u.approvals || 0,
      notifications: u.notifications || 0, freeUpdates: FREE_UPDATES, freeNotifications: FREE_NOTIFICATIONS,
      statusBudget: this.cfg.unlimited ? null : this.statusBudget(),
    };
  }
}

module.exports = { PushWard };
