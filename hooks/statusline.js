// Statusline do Claude Code (terminal): mostra modelo, contexto e limites, e repassa os limites reais ao hub.
const http = require('http');
const conn = require('./conn');

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  let j = {};
  try { j = JSON.parse(input); } catch {}
  const parts = [];
  if (j.model && j.model.display_name) parts.push(j.model.display_name);
  const cw = j.context_window || {};
  if (typeof cw.used_percentage === 'number') parts.push(`contexto ${Math.round(cw.used_percentage)}%`);
  const rl = j.rate_limits || {};
  if (rl.five_hour) parts.push(`5h ${Math.round(rl.five_hour.used_percentage)}%`);
  if (rl.seven_day) parts.push(`semana ${Math.round(rl.seven_day.used_percentage)}%`);
  process.stdout.write(parts.join(' · '));

  const cfg = conn();
  if (!cfg) return process.exit(0);
  const body = JSON.stringify({ session_id: j.session_id, model: j.model, context_window: { used_percentage: cw.used_percentage }, rate_limits: j.rate_limits });
  const req = http.request({
    host: '127.0.0.1', port: cfg.port, path: '/hook/statusline', method: 'POST', timeout: 400,
    headers: { 'content-type': 'application/json', 'x-hub-token': cfg.token },
  }, (res) => { res.resume(); res.on('end', () => process.exit(0)); });
  req.on('timeout', () => req.destroy());
  req.on('error', () => process.exit(0));
  req.end(body);
});
