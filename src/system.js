// Monitor do PC: o sensor PowerShell (helper.ps1) + memória e disco lidos pelo Node.
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const os = require('os');
const fs = require('fs');
const path = require('path');

const HISTORY = 90; // pontos (1/s)

class SystemMonitor extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.buf = '';
    this.restarts = 0;
    this.latest = null;
    this.media = null;
    this.hist = { cpu: [], ram: [], gpu: [], disk: [], down: [], up: [] };
    this.diskSpace = null;
    this.lastDiskCheck = 0;
  }

  // fora do Windows não há o sensor PowerShell: o Node lê o essencial (sem GPU, rede, bateria e música)
  _startBasic() {
    const times = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return { idle: a.idle + c.times.idle, total: a.total + t }; }, { idle: 0, total: 0 });
    let last = times();
    this.timer = setInterval(() => {
      const now = times(), total = now.total - last.total;
      const cpu = total > 0 ? Math.round((1 - (now.idle - last.idle) / total) * 100) : 0;
      last = now;
      this._onSample({ t: Date.now(), cpu, gpu: -1, disk: 0, down: 0, up: 0, battery: null, idle: 0, notify: 0, fg: '', media: null, claude: { desktop: false, cli: 0 } });
    }, 1000);
  }

  start() {
    if (process.platform !== 'win32' || process.env.CLAUDEHUB_BASIC_SENSOR) return this._startBasic();
    const script = path.join(__dirname, 'helper.ps1');
    this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d) => this._onData(d));
    this.proc.on('exit', () => {
      this.proc = null;
      if (this.stopped) return;
      const wait = Math.min(30000, 1000 * 2 ** this.restarts++);
      setTimeout(() => this.start(), wait);
    });
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    try { this.proc && this.proc.stdin.write('quit\n'); } catch {}
    setTimeout(() => { try { this.proc && this.proc.kill(); } catch {} }, 800);
  }

  mediaCommand(cmd) {
    if (!['toggle', 'next', 'prev'].includes(cmd) || !this.proc) return;
    try { this.proc.stdin.write(`media:${cmd}\n`); } catch {}
  }

  _onData(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      let s;
      try { s = JSON.parse(line); } catch { continue; }
      if (s.fgOnly) {
        // mudou a janela da frente (entre as amostras de 1 s)
        this.fg = s.fg;
        if (this.latest) this.latest.fg = s.fg;
        this.emit('fg', s.fg);
        continue;
      }
      try { this._onSample(s); } catch {}
    }
  }

  _onSample(s) {
    this.restarts = 0;
    const total = os.totalmem();
    const free = os.freemem();
    const ramPct = ((total - free) / total) * 100;

    const now = Date.now();
    if (now - this.lastDiskCheck > 30000) {
      this.lastDiskCheck = now;
      try {
        const st = fs.statfsSync(process.platform === 'win32' ? 'C:\\' : '/');
        this.diskSpace = { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
      } catch {}
    }

    if (s.media) {
      // o sensor só manda a capa quando a música muda
      if (!s.media.art && this.media && this.media.artKey === s.media.artKey) s.media.art = this.media.art;
      this.media = s.media;
    } else {
      this.media = null;
    }

    const push = (k, v) => {
      const h = this.hist[k];
      h.push(v < 0 ? null : Math.round(v * 10) / 10);
      if (h.length > HISTORY) h.shift();
    };
    push('cpu', s.cpu);
    push('ram', ramPct);
    push('gpu', s.gpu);
    push('disk', s.disk);
    push('down', s.down);
    push('up', s.up);

    this.latest = {
      t: s.t,
      cpu: s.cpu,
      gpu: s.gpu,
      diskActive: s.disk,
      ram: { pct: Math.round(ramPct * 10) / 10, used: total - free, total },
      diskSpace: this.diskSpace,
      net: { down: s.down, up: s.up },
      battery: s.battery,
      uptime: os.uptime(),
      idle: s.idle,
      notify: s.notify,
      fg: s.fg || this.fg || '',
      claudeProc: s.claude,
      cpuName: (os.cpus()[0] || {}).model || '',
      cores: os.cpus().length,
    };
    this.emit('sample', this.latest);
  }

  snapshot() {
    if (!this.latest) return null;
    const m = this.media;
    return {
      ...this.latest,
      hist: this.hist,
      media: m && m.title ? { title: m.title, artist: m.artist, status: m.status, app: m.app, pos: m.pos, dur: m.dur, art: m.art || null } : null,
    };
  }
}

module.exports = { SystemMonitor };
