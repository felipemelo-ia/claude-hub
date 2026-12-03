// Gancho PermissionRequest do Claude Code -> Claude Hub.
// Se o hub não estiver aberto (ou der qualquer erro), sai sem responder e o Claude pergunta normalmente.
const http = require('http');
const conn = require('./conn');

let finished = false;
function done(obj) {
  if (finished) return;
  finished = true;
  if (obj) process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const cfg = conn();
  if (!cfg) return done();
  // limite de segurança: um pouco antes do timeout do gancho no settings.json
  setTimeout(() => done(), ((cfg.approvalTimeoutSec || 570) + 15) * 1000);
  const req = http.request({
    host: '127.0.0.1', port: cfg.port, path: '/hook/permission', method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-token': cfg.token },
  }, (res) => {
    let b = '';
    res.setEncoding('utf8');
    res.on('data', (d) => (b += d));
    res.on('end', () => {
      let r = {};
      try { r = JSON.parse(b); } catch {}
      if (r.behavior === 'allow') return done({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
      if (r.behavior === 'deny') return done({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: r.message || 'Negado pelo Claude Hub.' } } });
      done(); // 'pass': o Claude mostra a pergunta de sempre
    });
  });
  req.on('error', () => done());
  req.end(input);
});
