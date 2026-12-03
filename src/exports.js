// Vigia a pasta de exportados: quando um vídeo (ou capa) novo termina de ser gravado, avisa e guarda para a página do celular.
// "Terminou" = o tamanho parou de mudar por alguns segundos (o render/ffmpeg ainda está escrevendo enquanto cresce).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');

const VIDEO = new Set(['.mp4', '.mov', '.m4v', '.webm']);
const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const SKIP = /(^~|\.tmp$|\.part$|\.crdownload$|^\.)/i;
const STABLE_MS = 6000;

function run(cmd, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

class ExportWatcher extends EventEmitter {
  constructor(getCfg, thumbsDir) {
    super();
    this.getCfg = getCfg;
    this.thumbsDir = thumbsDir;
    this.files = new Map(); // caminho -> item
    this.watch = new Map(); // caminho -> { size, mtime, since } enquanto está sendo escrito
    this.firstScan = true;
    this.hasFfmpeg = null;
  }

  start() {
    fs.mkdirSync(this.thumbsDir, { recursive: true });
    this.scan();
    this.timer = setInterval(() => this.scan(), 8000);
  }

  stop() { clearInterval(this.timer); }

  folders() {
    const c = this.getCfg().exports || {};
    return (c.folders || []).filter((f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } });
  }

  list(dir, depth = 0, out = []) {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const it of items) {
      if (SKIP.test(it.name)) continue;
      const p = path.join(dir, it.name);
      if (it.isDirectory()) { if (depth < 3) this.list(p, depth + 1, out); continue; }
      const ext = path.extname(it.name).toLowerCase();
      if (VIDEO.has(ext) || IMAGE.has(ext)) out.push(p);
    }
    return out;
  }

  scan() {
    const now = Date.now();
    const seen = new Set();
    for (const root of this.folders()) {
      for (const p of this.list(root)) {
        seen.add(p);
        let st;
        try { st = fs.statSync(p); } catch { continue; }
        const known = this.files.get(p);
        if (known && known.size === st.size && known.mtime === st.mtimeMs) continue;
        if (this.firstScan) { this.add(p, root, st, false, false); continue; }
        const w = this.watch.get(p);
        if (!w || w.size !== st.size || w.mtime !== st.mtimeMs) { this.watch.set(p, { size: st.size, mtime: st.mtimeMs, since: now }); continue; }
        if (st.size > 0 && now - w.since >= STABLE_MS) {
          this.watch.delete(p);
          this.add(p, root, st, true);
        }
      }
    }
    for (const p of [...this.files.keys()]) if (!seen.has(p)) this.files.delete(p);
    // na abertura, só os mais recentes ganham miniatura (um de cada vez)
    if (this.firstScan) for (const i of [...this.files.values()].sort((a, b) => b.mtime - a.mtime).slice(0, 30)) this.enrich(i);
    this.firstScan = false;
  }

  // ffprobe/ffmpeg em fila: abrir um por arquivo de uma vez travava o computador
  enrich(item) {
    if (item.kind !== 'video') { item.thumb = item.path; return Promise.resolve(); }
    this.queue = (this.queue || Promise.resolve()).then(() => this.probe(item)).catch(() => {});
    return this.queue;
  }

  async add(p, root, st, fresh, probe = true) {
    const ext = path.extname(p).toLowerCase();
    const id = crypto.createHash('sha1').update(p).digest('hex').slice(0, 12);
    const item = {
      id, path: p,
      name: path.basename(p),
      folder: path.relative(root, path.dirname(p)) || path.basename(root),
      kind: VIDEO.has(ext) ? 'video' : 'image',
      ext, size: st.size, mtime: st.mtimeMs,
      duration: null, thumb: null,
    };
    this.files.set(p, item);
    if (probe) await this.enrich(item);
    if (fresh) this.emit('ready', this.public(item));
  }

  async probe(item) {
    if (this.hasFfmpeg === false) return;
    const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=width,height', '-of', 'json', item.path]);
    if (out === null) { if (this.hasFfmpeg === null) this.hasFfmpeg = false; return; }
    this.hasFfmpeg = true;
    try {
      const j = JSON.parse(out);
      item.duration = Number(j.format && j.format.duration) || null;
      const v = (j.streams || []).find((s) => s.width);
      if (v) { item.width = v.width; item.height = v.height; }
    } catch {}
    const thumb = path.join(this.thumbsDir, `${item.id}-${Math.round(item.mtime)}.jpg`);
    if (!fs.existsSync(thumb)) {
      const at = item.duration ? Math.min(2, item.duration / 3) : 0.5;
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(at), '-i', item.path, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '5', thumb], 30000);
    }
    if (fs.existsSync(thumb)) item.thumb = thumb;
  }

  public(item) {
    const { path: _p, thumb, ...rest } = item;
    return { ...rest, hasThumb: !!thumb };
  }

  recent(n = 12) {
    return [...this.files.values()].sort((a, b) => b.mtime - a.mtime).slice(0, n).map((i) => this.public(i));
  }

  byId(id) {
    for (const i of this.files.values()) if (i.id === id) return i;
    return null;
  }
}

module.exports = { ExportWatcher };
