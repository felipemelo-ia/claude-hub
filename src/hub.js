// Núcleo do hub (sem Electron): junta os monitores, guarda os pedidos de permissão e monta o estado.
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const config = require('./config');
const { SystemMonitor } = require('./system');
const { ClaudeWatcher, toolSummary, shortToolName, clip } = require('./claude');
const { UsageTracker } = require('./usage');
const { Weather } = require('./weather');
const { PushWard } = require('./pushward');
const Theme = require('../ui/theme');
const { ExportWatcher } = require('./exports');

function sizeLabel(b) {
  return b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.max(0.1, b / 1048576).toFixed(1).replace('.', ',') + ' MB';
}
function durLabel(s) {
  if (!s) return '';
  s = Math.round(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function lanAddress() {
  const skip = /vEthernet|VMware|VirtualBox|Hyper-V|WSL|Loopback|Bluetooth|Tailscale|ZeroTier|Docker/i;
  let best = null;
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (skip.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      const score = /wi-?fi|wlan|ethernet/i.test(name) ? 2 : 1;
      if (!best || score > best.score) best = { address: a.address, score };
    }
  }
  return best ? best.address : '127.0.0.1';
}

function detailFor(tool, input) {
  input = input || {};
  const c = (s, n) => clip(s, n);
  if (tool === 'Bash' || tool === 'PowerShell') return c(input.command, 1200);
  if (tool === 'Write') return `${input.file_path || ''}\n\n${c(input.content, 500)}`;
  if (tool === 'Edit' || tool === 'MultiEdit') return `${input.file_path || ''}\n\n- ${c(input.old_string, 260)}\n+ ${c(input.new_string, 260)}`;
  try { return c(JSON.stringify(input, null, 1), 1200); } catch { return ''; }
}

class Hub extends EventEmitter {
  constructor() {
    super();
    this.cfg = config.load();
    this.system = new SystemMonitor();
    this.claude = new ClaudeWatcher();
    this.usage = new UsageTracker();
    this.weather = new Weather(() => this.cfg);
    this.pushward = new PushWard(this);
    this.exports = new ExportWatcher(() => this.cfg, path.join(config.DIR, 'thumbs'));
    this.approvals = new Map();
    this.notices = [];
    this.sessionExtra = new Map(); // dados da statusline (modelo, contexto) por sessão
    this.lan = lanAddress();
  }

  start() {
    this.system.start();
    this.claude.start();
    this.usage.start();
    this.weather.start();
    this.pushward.start();
    this.exports.start();
    this.exports.on('ready', (f) => {
      if (this.cfg.exports.notify === false) return;
      const extra = [sizeLabel(f.size), durLabel(f.duration)].filter(Boolean).join(' · ');
      this.notice({ kind: 'file', title: f.kind === 'video' ? 'Vídeo pronto' : 'Imagem pronta', text: `${f.name} · ${extra}`, fileId: f.id });
    });
    this.claude.on('finished', (s) => this.notice({ kind: 'done', title: 'Claude terminou', text: s.name, detail: s.last, sessionId: s.id }));
    this.claude.on('waiting', (s) => {
      if ([...this.approvals.values()].some((a) => a.sessionId === s.id)) return;
      this.notice({ kind: 'waiting', title: 'Claude está esperando você', text: `${s.name} · ${s.waitingFor || 'responder'}`, sessionId: s.id });
    });
    this.timer = setInterval(() => {
      this.lan = lanAddress();
      const now = Date.now();
      this.notices = this.notices.filter((n) => now - n.at < 10 * 60000);
      this.emit('state', this.state());
    }, 1000);
  }

  stop() {
    clearInterval(this.timer);
    this.system.stop(); this.claude.stop(); this.usage.stop(); this.weather.stop(); this.pushward.stop(); this.exports.stop();
    for (const a of this.approvals.values()) this._finish(a, { behavior: 'pass' });
  }

  phoneUrl() {
    return `http://${this.lan}:${this.cfg.port}/?t=${this.cfg.token}`;
  }

  isAway() {
    const s = this.system.latest;
    if (this.cfg.awayManual) return true;
    if (!s) return false;
    return s.idle >= this.cfg.awayAfterSec || s.notify === 1; // 1 = tela bloqueada / protetor de tela
  }

  notice(n) {
    const item = { id: crypto.randomBytes(6).toString('hex'), at: Date.now(), ...n };
    this.notices.unshift(item);
    this.notices = this.notices.slice(0, 20);
    this.emit('notice', item);
    return item;
  }

  sessionLabel(payload) {
    const s = this.claude.sessions.find((x) => x.id === payload.session_id);
    return { name: s ? s.name : path.basename(payload.cwd || '') || 'Claude', project: path.basename(payload.cwd || '') };
  }

  // Chamado pelo gancho PermissionRequest. respond({behavior}) devolve a decisão para o Claude Code.
  requestPermission(payload, respond) {
    const tool = String(payload.tool_name || 'Ferramenta');
    const shortTool = shortToolName(tool);
    const label = this.sessionLabel(payload);
    const mode = this.cfg.approvalMode;
    const routed = mode === 'always' || (mode === 'auto' && this.isAway());
    const base = {
      sessionId: payload.session_id, session: label.name, project: label.project,
      tool: shortTool, summary: toolSummary(tool, payload.tool_input), detail: detailFor(tool, payload.tool_input),
    };
    if (!routed) {
      this.notice({ kind: 'permission', title: 'Claude pediu permissão', text: `${shortTool}: ${base.summary}`, sessionId: payload.session_id, session: label.name });
      respond({ behavior: 'pass' });
      return null;
    }
    const a = {
      id: crypto.randomBytes(8).toString('hex'),
      createdAt: Date.now(),
      expiresAt: Date.now() + this.cfg.approvalTimeoutSec * 1000,
      ...base,
      respond,
    };
    a.timer = setTimeout(() => this._finish(a, { behavior: 'pass' }, 'tempo esgotado'), this.cfg.approvalTimeoutSec * 1000);
    this.approvals.set(a.id, a);
    this.emit('approval', this.publicApproval(a));
    this.emit('state', this.state());
    return a.id;
  }

  // behavior: allow | deny | pass (pass = deixa o Claude mostrar a pergunta normal no PC)
  decide(id, behavior, via) {
    const a = this.approvals.get(id);
    if (!a || !['allow', 'deny', 'pass'].includes(behavior)) return false;
    const where = { phone: 'página do celular', iphone: 'ilha do iPhone' }[via] || 'ilha no PC';
    const message = behavior === 'deny' ? `O usuário negou pelo Claude Hub (${where}). Não tente de novo sem perguntar.` : undefined;
    this._finish(a, { behavior, message }, via);
    return true;
  }

  cancel(id) {
    const a = this.approvals.get(id);
    if (a) this._finish(a, null, 'cancelado');
  }

  _finish(a, result, via) {
    if (!this.approvals.has(a.id)) return;
    clearTimeout(a.timer);
    this.approvals.delete(a.id);
    if (result) { try { a.respond(result); } catch {} }
    const verb = !result ? 'cancelado' : result.behavior === 'allow' ? 'permitido' : result.behavior === 'deny' ? 'negado' : 'respondido no PC';
    this.emit('decided', { id: a.id, verb, via });
    this.emit('state', this.state());
  }

  publicApproval(a) {
    const { respond, timer, ...rest } = a;
    return rest;
  }

  onStatusline(data) {
    if (data.rate_limits) this.usage.setReal(data.rate_limits);
    if (data.session_id) {
      const cw = data.context_window || {};
      this.sessionExtra.set(data.session_id, {
        model: data.model && data.model.display_name,
        ctxPct: typeof cw.used_percentage === 'number' ? cw.used_percentage : null,
        at: Date.now(),
      });
    }
  }

  setSettings(patch) {
    const allowed = {};
    if (['auto', 'always', 'notify'].includes(patch.approvalMode)) allowed.approvalMode = patch.approvalMode;
    if (typeof patch.awayManual === 'boolean') allowed.awayManual = patch.awayManual;
    if (typeof patch.hideInFullscreen === 'boolean') allowed.hideInFullscreen = patch.hideInFullscreen;
    if (typeof patch.hideWhenClaudeClosed === 'boolean') allowed.hideWhenClaudeClosed = patch.hideWhenClaudeClosed;
    if (typeof patch.pinned === 'boolean') allowed.pinned = patch.pinned;
    if (['top', 'desktop'].includes(patch.screenMode)) allowed.screenMode = patch.screenMode;
    if (typeof patch.autostart === 'boolean') allowed.autostart = patch.autostart;
    if (typeof patch.mini === 'boolean') allowed.mini = patch.mini;
    if (patch.theme === null) allowed.theme = null;
    else if (patch.theme && typeof patch.theme === 'object') allowed.theme = Theme.merge(this.cfg.theme, patch.theme);
    if (typeof patch.hoverOpen === 'boolean') allowed.hoverOpen = patch.hoverOpen;
    if (patch.pos === null || (patch.pos && Number.isFinite(patch.pos.x) && Number.isFinite(patch.pos.y))) allowed.pos = patch.pos && { x: patch.pos.x, y: patch.pos.y };
    if (patch.weather && typeof patch.weather.enabled === 'boolean') allowed.weather = { enabled: patch.weather.enabled };
    this.cfg = config.update(allowed);
    this.emit('settings', this.cfg);
    if (allowed.weather) this.weather.refresh();
    return this.cfg;
  }

  // Ajustes do PushWard (ilha do iPhone). A chave nunca volta no estado, só o final dela.
  setPushward(patch) {
    const p = {};
    if (typeof patch.key === 'string') {
      const key = patch.key.trim();
      if (key && !/^hlk_[A-Za-z0-9]{20,64}$/.test(key)) throw new Error('A chave do PushWard começa com hlk_ (copie em Ajustes → Integration Key no app).');
      p.key = key;
      p.enabled = !!key;
    }
    for (const k of ['enabled', 'approvals', 'notify', 'status', 'unlimited']) if (typeof patch[k] === 'boolean') p[k] = patch[k];
    this.cfg = config.update({ pushward: p });
    this.emit('settings', this.cfg);
    return this.pushward.snapshot();
  }

  async setCity(name) {
    const r = await this.weather.setCity(name);
    this.cfg = config.update({ weather: { city: r.city, lat: r.lat, lon: r.lon, enabled: true } });
    await this.weather.refresh();
    return r;
  }

  state() {
    const sys = this.system.snapshot();
    const claude = this.claude.snapshot();
    for (const s of claude.sessions) {
      const x = this.sessionExtra.get(s.id);
      if (x && Date.now() - x.at < 3600000) { s.model = x.model; s.ctxPct = x.ctxPct; }
    }
    let media = null;
    if (sys && sys.media) {
      const { art, ...m } = sys.media;
      media = { ...m, artId: art ? crypto.createHash('md5').update(art).digest('hex').slice(0, 10) : null };
    }
    return {
      t: Date.now(),
      system: sys ? { ...sys, media: undefined } : null,
      media,
      claude,
      usage: this.usage.snapshot(),
      weather: this.weather.snapshot(),
      approvals: [...this.approvals.values()].map((a) => this.publicApproval(a)),
      files: this.exports.recent(8),
      notices: this.notices.slice(0, 8),
      away: this.isAway(),
      settings: {
        approvalMode: this.cfg.approvalMode,
        awayManual: this.cfg.awayManual,
        awayAfterSec: this.cfg.awayAfterSec,
        hideInFullscreen: this.cfg.hideInFullscreen,
        hideWhenClaudeClosed: this.cfg.hideWhenClaudeClosed,
        pinned: this.cfg.pinned,
        screenMode: this.cfg.screenMode,
        mini: this.cfg.mini,
        theme: Theme.merge(this.cfg.theme),
        hoverOpen: this.cfg.hoverOpen,
        autostart: this.cfg.autostart,
        weather: { enabled: this.cfg.weather.enabled, city: this.cfg.weather.city },
        pushward: this.pushward.snapshot(),
      },
    };
  }

  mediaArt() {
    return this.system.media && this.system.media.art;
  }
}

module.exports = { Hub };
