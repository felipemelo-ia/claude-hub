// Sessões do Claude Code, lidas dos arquivos locais que o próprio Claude mantém:
//   ~/.claude/sessions/<pid>.json   -> sessões abertas agora (status busy / idle / waiting)
//   ~/.claude/projects/**/<id>.jsonl -> conversa (para mostrar as últimas mensagens)
const fs = require('fs');
const path = require('path');
const os = require('os');
const { EventEmitter } = require('events');

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const SESS_DIR = path.join(CLAUDE_DIR, 'sessions');
const PROJ_DIR = path.join(CLAUDE_DIR, 'projects');

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function clip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function shortToolName(name) {
  return String(name || '').replace(/^mcp__.+?__/, '');
}

function toolSummary(name, input) {
  input = input || {};
  if (name === 'Bash' || name === 'PowerShell') return clip(input.command, 160);
  for (const k of ['file_path', 'path', 'url', 'pattern', 'query', 'action_summary', 'description', 'prompt', 'title', 'name', 'text']) {
    if (typeof input[k] === 'string' && input[k].trim()) return clip(input[k], 160);
  }
  // ações em lote (ex.: navegador): resume pela primeira
  if (Array.isArray(input.actions) && input.actions[0]) return clip(`${input.actions.length} ações: ${input.actions.map((a) => a.name).join(', ')}`, 160);
  const firstStr = Object.values(input).find((v) => typeof v === 'string' && v.trim());
  return firstStr ? clip(firstStr, 160) : '';
}

// Lê só o fim do arquivo (as conversas podem ter dezenas de MB)
function tailLines(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return lines;
  } catch { return []; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

function parseMessages(file, max = 14) {
  const out = [];
  for (const line of tailLines(file, 400000)) {
    if (!line.startsWith('{')) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.isSidechain || !j.message) continue;
    const ts = j.timestamp;
    const c = j.message.content;
    if (j.type === 'user') {
      if (typeof c === 'string') {
        if (!c.startsWith('<') ) out.push({ role: 'user', text: clip(c, 600), ts });
      } else if (Array.isArray(c)) {
        const t = c.filter((b) => b.type === 'text' && b.text && !b.text.startsWith('<')).map((b) => b.text).join(' ');
        if (t) out.push({ role: 'user', text: clip(t, 600), ts });
      }
    } else if (j.type === 'assistant' && Array.isArray(c)) {
      for (const b of c) {
        if (b.type === 'text' && b.text && b.text.trim()) out.push({ role: 'assistant', text: clip(b.text, 900), ts });
        else if (b.type === 'tool_use') {
          const name = shortToolName(b.name);
          if (/update_plan|wrap_up|mark_chapter/.test(name)) continue;
          out.push({ role: 'tool', tool: name, text: toolSummary(b.name, b.input), ts });
        }
      }
    }
  }
  // junta ferramentas seguidas para não poluir
  const merged = [];
  for (const m of out) {
    const prev = merged[merged.length - 1];
    if (m.role === 'tool' && prev && prev.role === 'tool' && prev.count < 99) {
      prev.count = (prev.count || 1) + 1;
      prev.tool = m.tool; prev.text = m.text; prev.ts = m.ts;
    } else merged.push({ ...m });
  }
  return merged.slice(-max);
}

// prévia da sessão em texto limpo (a conversa vem em markdown)
const plain = (s) => String(s || '')
  .replace(/\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?/g, ' ')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[*`#>|]+/g, ' ')
  .replace(/\s+/g, ' ').trim();

class ClaudeWatcher extends EventEmitter {
  constructor() {
    super();
    this.sessions = [];
    this.prev = new Map();
    this.transcripts = new Map(); // sessionId -> file
    this.lastMsg = new Map(); // sessionId -> {mtime, text}
  }

  start() {
    this.poll();
    this.timer = setInterval(() => this.poll(), 1500);
  }

  stop() { clearInterval(this.timer); }

  findTranscript(id) {
    if (this.transcripts.has(id)) return this.transcripts.get(id);
    try {
      for (const d of fs.readdirSync(PROJ_DIR)) {
        const f = path.join(PROJ_DIR, d, id + '.jsonl');
        if (fs.existsSync(f)) { this.transcripts.set(id, f); return f; }
      }
    } catch {}
    return null;
  }

  lastText(id) {
    const f = this.findTranscript(id);
    if (!f) return '';
    let mtime = 0;
    try { mtime = fs.statSync(f).mtimeMs; } catch { return ''; }
    const cached = this.lastMsg.get(id);
    if (cached && cached.mtime === mtime) return cached.text;
    const msgs = parseMessages(f, 6);
    const last = [...msgs].reverse().find((m) => m.role === 'assistant') || msgs[msgs.length - 1];
    const text = plain(last ? (last.role === 'tool' ? `${last.tool}: ${last.text}` : last.text) : '');
    this.lastMsg.set(id, { mtime, text: clip(text, 220) });
    return clip(text, 220);
  }

  messages(id) {
    const f = this.findTranscript(id);
    return f ? parseMessages(f, 30) : [];
  }

  poll() {
    let files = [];
    try { files = fs.readdirSync(SESS_DIR).filter((f) => f.endsWith('.json')); } catch {}
    const list = [];
    for (const f of files) {
      let s;
      try { s = JSON.parse(fs.readFileSync(path.join(SESS_DIR, f), 'utf8')); } catch { continue; }
      if (!s.pid || !alive(s.pid)) continue;
      list.push({
        id: s.sessionId,
        pid: s.pid,
        name: s.name || path.basename(s.cwd || '') || 'Sessão',
        project: path.basename(s.cwd || ''),
        cwd: s.cwd,
        status: s.status || 'idle', // busy | idle | waiting
        waitingFor: s.waitingFor || null,
        app: s.entrypoint === 'claude-desktop' ? 'desktop' : 'cli',
        startedAt: s.startedAt,
        updatedAt: s.statusUpdatedAt || s.updatedAt,
        last: this.lastText(s.sessionId),
      });
    }
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    // cópias paradas da mesma conversa (fork) aparecem uma vez só
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const k = `${list[i].name}\n${list[i].last}`;
      if (list[i].status === 'idle' && list[i].last && seen.has(k)) list.splice(i--, 1);
      else seen.add(k);
    }

    for (const s of list) {
      const before = this.prev.get(s.id);
      if (before && before !== s.status) {
        if (before === 'busy' && s.status === 'idle') this.emit('finished', s);
        if (s.status === 'waiting') this.emit('waiting', s);
      }
    }
    this.prev = new Map(list.map((s) => [s.id, s.status]));
    this.sessions = list;
  }

  snapshot() {
    const busy = this.sessions.filter((s) => s.status === 'busy').length;
    const waiting = this.sessions.filter((s) => s.status === 'waiting').length;
    return { sessions: this.sessions, busy, waiting, total: this.sessions.length };
  }
}

module.exports = { plain, ClaudeWatcher, toolSummary, shortToolName, clip, CLAUDE_DIR };
