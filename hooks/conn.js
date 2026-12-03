// Porta e token do hub para os ganchos.
// Lê primeiro o hub.json, que o hub aberto agora escreve ao iniciar, e depois o config.json.
// Assim os ganchos acertam o token mesmo numa sessão do Claude que enxerga uma cópia antiga do config.json.
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'ClaudeHub');

function read(name) {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')); } catch { return null; }
}

module.exports = function conn() {
  const cfg = read('config.json');
  const live = read('hub.json');
  if (!cfg && !(live && live.token)) return null;
  const out = { ...(cfg || {}) };
  if (live && live.token && live.port) { out.token = live.token; out.port = live.port; }
  return out;
};
