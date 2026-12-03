// Instala (ou remove, com --remove) a integração do Claude Hub:
//  - ganchos no ~/.claude/settings.json (com backup): PermissionRequest, SessionStart e statusline
//  - atalho "Claude Hub" no menu Iniciar
// A inicialização com o Windows é ligada pelo próprio app (ajuste "Iniciar com o Windows").
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const config = require('./src/config');
const { ensureIcons } = require('./src/icons');

const ROOT = __dirname;
const FWD = ROOT.replace(/\\/g, '/');
const SETTINGS = path.join(os.homedir(), '.claude', 'settings.json');
// a pasta pode ter outro nome (ex.: claude-hub-main do GitHub); o 2º valor cobre instalações antigas
const MARKS = [`${FWD}/hooks/`, 'ClaudeHub/hooks/'];
const remove = process.argv.includes('--remove');

const cmd = (file) => `node "${FWD}/hooks/${file}"`;

const ours = (c) => MARKS.some((m) => String(c || '').includes(m));

function stripOurs(groups) {
  return (groups || [])
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h.command)) }))
    .filter((g) => g.hooks.length);
}

function editSettings() {
  let s = {};
  if (fs.existsSync(SETTINGS)) {
    s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
    const bak = SETTINGS + '.claudehub-backup';
    if (!fs.existsSync(bak)) fs.copyFileSync(SETTINGS, bak);
  }
  s.hooks = s.hooks || {};
  for (const ev of ['PermissionRequest', 'SessionStart']) {
    s.hooks[ev] = stripOurs(s.hooks[ev]);
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  if (s.statusLine && ours(s.statusLine.command)) delete s.statusLine;

  if (!remove) {
    // timeout do gancho (s) um pouco maior que o tempo que o hub espera sua resposta
    const wait = (config.load().approvalTimeoutSec || 570) + 30;
    s.hooks.PermissionRequest = [...(s.hooks.PermissionRequest || []), { hooks: [{ type: 'command', command: cmd('permission.js'), timeout: wait }] }];
    s.hooks.SessionStart = [...(s.hooks.SessionStart || []), { hooks: [{ type: 'command', command: cmd('session-start.js'), timeout: 5 }] }];
    if (!s.statusLine) s.statusLine = { type: 'command', command: cmd('statusline.js') };
  }
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2) + '\n');
}

function shortcut() {
  if (process.platform !== 'win32') return; // atalho do menu Iniciar só existe no Windows; no resto: npm start
  const lnk = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Claude Hub.lnk');
  if (remove) { try { fs.unlinkSync(lnk); } catch {} return; }
  const exe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk.replace(/'/g, "''")}');` +
    `$s.TargetPath='${exe.replace(/'/g, "''")}';$s.Arguments='"${ROOT.replace(/'/g, "''")}"';` +
    `$s.WorkingDirectory='${ROOT.replace(/'/g, "''")}';$s.IconLocation='${path.join(ROOT, 'assets', 'icon.ico').replace(/'/g, "''")}';` +
    `$s.Description='Claude Hub: monitor do PC e do Claude Code';$s.Save()`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
}

function autostartOff() {
  try { execFileSync('reg.exe', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ClaudeHub', '/f'], { stdio: 'ignore' }); } catch {}
}

ensureIcons(ROOT);
config.load(); // cria o token de pareamento
editSettings();
shortcut();
if (remove) autostartOff();
console.log(remove ? 'Claude Hub removido do Claude Code e do menu Iniciar.' : 'Claude Hub instalado: ganchos no Claude Code + atalho no menu Iniciar.');
