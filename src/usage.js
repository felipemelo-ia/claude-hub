// Consumo do Claude, calculado das conversas locais (~/.claude/projects/**/*.jsonl).
// Os limites dos planos não são publicados em tokens, então:
//  - quando o Claude Code (terminal) informa o limite real pela statusline, usamos o número real;
//  - senão, estimamos: janela de 5 h atual comparada com a sua janela mais pesada dos últimos 30 dias.
const fs = require('fs');
const { StringDecoder } = require('string_decoder');
const path = require('path');
const os = require('os');

const PROJ_DIR = path.join(os.homedir(), '.claude', 'projects');
const DAY = 86400000;
const WINDOW = 5 * 3600000;
const KEEP_DAYS = 31;

// US$ por 1M tokens: [entrada, saída, leitura de cache]. Escrita de cache = 1,25x (5 min) ou 2x (1 h) a entrada.
const PRICES = [
  [/opus-5-5/, 4, 20, 0.2],
  [/opus-5/, 5, 25, 0.5],
  [/opus-4-(5|6|7|8)/, 5, 25, 0.5],
  [/opus/, 15, 75, 1.5],
  [/sonnet-5-5/, 2, 10, 0.1],
  [/sonnet-5/, 2, 10, 0.2],
  [/sonnet/, 3, 15, 0.3],
  [/haiku-5-5/, 0.1, 0.5, 0.01],
  [/haiku/, 1, 5, 0.1],
  [/(fable|mythos)-5-2/, 8, 40, 0.2],
  [/(fable|mythos)/, 10, 50, 1],
];

function price(model) {
  for (const [re, i, o, r] of PRICES) if (re.test(model)) return { i, o, r };
  return null;
}

function niceModel(m) {
  const x = String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '');
  const [fam, ...v] = x.split('-');
  return fam.charAt(0).toUpperCase() + fam.slice(1) + ' ' + v.join('.');
}

function localDay(ts) {
  return new Date(ts).toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local
}

const CHUNK = 1 << 20; // 1 MB por vez

class UsageTracker {
  constructor() {
    this.files = new Map(); // file -> {offset, rest}
    this.seen = new Set();
    this.entries = [];
    this.real = null;
    this.ready = false;
  }

  start() {
    setTimeout(() => this.scan(), 1500);
    this.timer = setInterval(() => this.scan(), 15000);
  }

  stop() { this.stopped = true; clearInterval(this.timer); }

  setReal(rl) {
    if (!rl) return;
    this.real = { ...rl, at: Date.now() };
  }

  listFiles() {
    const out = [];
    const cutoff = Date.now() - KEEP_DAYS * DAY;
    const walk = (dir, depth) => {
      let items = [];
      try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const it of items) {
        const p = path.join(dir, it.name);
        if (it.isDirectory()) { if (depth < 4) walk(p, depth + 1); }
        else if (it.name.endsWith('.jsonl')) {
          try { if (fs.statSync(p).mtimeMs >= cutoff) out.push(p); } catch {}
        }
      }
    };
    walk(PROJ_DIR, 0);
    return out;
  }

  // lê as conversas em pedaços e devolve o controle entre eles: a primeira leitura passa de 700 MB
  // e, feita de uma vez, congelava a ilha por segundos a cada abertura
  async scan() {
    if (this.scanning) return;
    this.scanning = true;
    try {
      for (const file of this.listFiles()) {
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        const rec = this.files.get(file) || { offset: 0, rest: '', dec: new StringDecoder('utf8') };
        if (st.size < rec.offset) { rec.offset = 0; rec.rest = ''; rec.dec = new StringDecoder('utf8'); }
        let fd;
        try {
          while (rec.offset < st.size && !this.stopped) {
            if (fd === undefined) fd = fs.openSync(file, 'r');
            const buf = Buffer.alloc(Math.min(CHUNK, st.size - rec.offset));
            const n = fs.readSync(fd, buf, 0, buf.length, rec.offset);
            if (!n) break;
            rec.offset += n;
            const lines = (rec.rest + rec.dec.write(buf.subarray(0, n))).split('\n');
            rec.rest = lines.pop();
            for (const l of lines) if (l.includes('"usage"') && l.includes('"assistant"')) this.ingest(l);
            await new Promise(setImmediate);
          }
        } catch {} finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
        this.files.set(file, rec);
        if (this.stopped) return;
      }
      const cutoff = Date.now() - KEEP_DAYS * DAY;
      this.entries = this.entries.filter((e) => e.ts >= cutoff).sort((a, b) => a.ts - b.ts);
      this.ready = true;
    } finally { this.scanning = false; }
  }

  ingest(line) {
    let j;
    try { j = JSON.parse(line); } catch { return; }
    const m = j.message;
    if (j.type !== 'assistant' || !m || !m.usage || !m.model) return;
    const key = (m.id || '') + ':' + (j.requestId || '');
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const p = price(m.model);
    if (!p) return;
    const u = m.usage;
    const cc = u.cache_creation || {};
    const w1h = cc.ephemeral_1h_input_tokens || 0;
    const w5m = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
    const input = u.input_tokens || 0, output = u.output_tokens || 0, read = u.cache_read_input_tokens || 0;
    const cost = (input * p.i + output * p.o + read * p.r + w5m * p.i * 1.25 + w1h * p.i * 2) / 1e6;
    const ts = Date.parse(j.timestamp);
    if (!ts) return;
    this.entries.push({ ts, cost, tokens: input + output + read + w5m + w1h, out: output, model: m.model });
  }

  blocks() {
    if (!this.ready) this.entries.sort((a, b) => a.ts - b.ts);
    const blocks = [];
    let cur = null, last = 0;
    for (const e of this.entries) {
      if (!cur || e.ts >= cur.start + WINDOW || e.ts - last >= WINDOW) {
        const start = Math.floor(e.ts / 3600000) * 3600000;
        cur = { start, end: start + WINDOW, cost: 0, tokens: 0, msgs: 0, last: e.ts, models: {} };
        blocks.push(cur);
      }
      cur.cost += e.cost; cur.tokens += e.tokens; cur.msgs++; cur.last = e.ts;
      cur.models[e.model] = (cur.models[e.model] || 0) + e.cost;
      last = e.ts;
    }
    return blocks;
  }

  snapshot() {
    const now = Date.now();
    const blocks = this.blocks();
    const lastB = blocks[blocks.length - 1];
    const active = lastB && now < lastB.end && now - lastB.last < WINDOW ? lastB : null;
    const past = blocks.filter((b) => b !== active && b.end > now - 30 * DAY);
    const limitEst = past.length >= 2 ? Math.max(...past.map((b) => b.cost)) : null;

    let block = null;
    if (active) {
      const recent = this.entries.filter((e) => e.ts >= Math.max(active.start, now - 30 * 60000));
      const span = Math.max(5, (now - Math.max(active.start, now - 30 * 60000)) / 60000);
      const burn = recent.reduce((s, e) => s + e.cost, 0) / span; // US$/min
      const remainingMin = Math.max(0, (active.end - now) / 60000);
      const projected = active.cost + burn * remainingMin;
      const topModel = Object.entries(active.models).sort((a, b) => b[1] - a[1])[0];
      block = {
        start: active.start, end: active.end, cost: active.cost, tokens: active.tokens, msgs: active.msgs,
        burnPerMin: burn, projected,
        pct: limitEst ? Math.min(999, (active.cost / limitEst) * 100) : null,
        projectedPct: limitEst ? Math.min(999, (projected / limitEst) * 100) : null,
        model: topModel ? niceModel(topModel[0]) : '',
      };
    }

    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = localDay(now - i * DAY);
      days.push({ day: d, cost: 0, tokens: 0 });
    }
    const idx = new Map(days.map((d, i) => [d.day, i]));
    let weekCost = 0, weekTokens = 0;
    for (const e of this.entries) {
      if (e.ts < now - 7 * DAY) continue;
      weekCost += e.cost; weekTokens += e.tokens;
      const k = idx.get(localDay(e.ts));
      if (k !== undefined) { days[k].cost += e.cost; days[k].tokens += e.tokens; }
    }

    let real = null;
    if (this.real) {
      const r = {};
      for (const k of ['five_hour', 'seven_day']) {
        const w = this.real[k];
        if (w && typeof w.used_percentage === 'number' && (!w.resets_at || w.resets_at * 1000 > now)) {
          r[k] = { pct: w.used_percentage, resetsAt: w.resets_at ? w.resets_at * 1000 : null };
        }
      }
      if (r.five_hour || r.seven_day) real = { ...r, at: this.real.at };
    }

    return {
      ready: this.ready,
      block, limitEst,
      week: { cost: weekCost, tokens: weekTokens, days },
      today: days[days.length - 1],
      real,
    };
  }
}

module.exports = { UsageTracker };
