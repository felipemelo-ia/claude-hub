// Gancho SessionStart: garante que o Claude Hub esteja aberto quando uma sessão do Claude começa.
// Não imprime nada (o que um SessionStart imprime vira contexto para o Claude).
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const conn = require('./conn');

const APP = path.join(__dirname, '..');
const LNK = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Claude Hub.lnk');

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', run);
setTimeout(() => process.exit(0), 2500);

function launch() {
  // Abre pelo atalho do menu Iniciar, via Explorer: o hub nasce fora da área isolada da sessão do Claude
  // e lê o config.json de verdade (chave do PushWard e token do celular).
  if (fs.existsSync(LNK)) {
    spawn('explorer.exe', [LNK], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    const exe = path.join(APP, 'node_modules', 'electron', 'dist', 'electron.exe');
    if (!fs.existsSync(exe)) return process.exit(0);
    spawn(exe, [APP], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  setTimeout(() => process.exit(0), 300);
}

function run() {
  const cfg = conn();
  if (!cfg) return launch();
  let body = {};
  try { const j = JSON.parse(input); body = { cwd: j.cwd, session_id: j.session_id, source: j.source }; } catch {}
  const req = http.request({
    host: '127.0.0.1', port: cfg.port, path: '/hook/session', method: 'POST', timeout: 800,
    headers: { 'content-type': 'application/json', 'x-hub-token': cfg.token },
  }, (res) => { res.resume(); res.on('end', () => process.exit(0)); });
  // sem resposta (hub fechado ou travado): abre
  req.on('timeout', () => req.destroy());
  req.on('error', () => launch());
  req.end(JSON.stringify(body));
}
