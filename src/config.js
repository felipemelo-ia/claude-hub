// Configuração do hub em %APPDATA%\ClaudeHub\config.json (fora do projeto: guarda o token de pareamento).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// pasta de configuração de cada sistema
const BASE = process.env.APPDATA || (process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
  : process.platform === 'linux' ? process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config') : path.join(os.homedir(), 'AppData', 'Roaming'));
const DIR = path.join(BASE, 'ClaudeHub');
const FILE = path.join(DIR, 'config.json');

const DEFAULTS = {
  port: 47821,
  token: '',
  // aprovação: 'auto' = vai pro hub quando você está longe do PC; 'always' = sempre pelo hub; 'notify' = só avisa
  approvalMode: 'auto',
  awayAfterSec: 120,
  awayManual: false,
  approvalTimeoutSec: 570,
  showWithClaude: true,
  hideWhenClaudeClosed: true,
  hideInFullscreen: true,
  pinned: false,
  // ilha no PC: 'top' = sobre todas as janelas; 'desktop' = só quando a área de trabalho está na frente
  screenMode: 'top',
  // posição da ilha escolhida arrastando ({x: centro, y: topo} na tela); null = topo, no meio
  pos: null,
  mini: false, // minimizada: só uma pílula pequena, não abre sozinha
  theme: null, // aparência (ui/theme.js); null = padrão Gelo
  hoverOpen: true, // abrir a espiada ao parar o mouse em cima
  autostart: true,
  weather: { enabled: true, city: 'São Paulo', lat: -23.55, lon: -46.63 },
  // ilha do iPhone pelo app PushWard (chave hlk_ criada no app)
  // status: econômico salvo se unlimited (plano pago); statusBudget = teto do cartão no mês (o grátis tem 250 no total)
  pushward: { enabled: false, key: '', approvals: true, notify: true, status: false, unlimited: false, statusBudget: 200, statusMinGapSec: 1800, statusIntervalSec: 120 },
  // pastas vigiadas: vídeo/capa novo aqui vira aviso "pronto" + prévia na página do celular
  exports: { notify: true, folders: [path.join(os.homedir(), 'Videos', 'ClaudeHub')] }, // vídeo novo aqui vira aviso "pronto"
};
const NESTED = ['weather', 'pushward', 'exports'];

let cfg = null;

function load() {
  if (cfg) return cfg;
  let disk = {};
  try { disk = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  cfg = { ...DEFAULTS, ...disk };
  for (const k of NESTED) cfg[k] = { ...DEFAULTS[k], ...(disk[k] || {}) };
  if (!cfg.token) {
    cfg.token = crypto.randomBytes(24).toString('hex');
    save();
  }
  return cfg;
}

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
}

function update(patch) {
  load();
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'token' || k === 'port') continue;
    if (NESTED.includes(k) && v && typeof v === 'object') cfg[k] = { ...cfg[k], ...v };
    else if (k in DEFAULTS) cfg[k] = v;
  }
  save();
  return cfg;
}

module.exports = { load, save, update, FILE, DIR };
