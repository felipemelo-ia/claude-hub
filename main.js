// Claude Hub - processo principal (Electron): janela da ilha, ícone na bandeja e servidor local.
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const { Hub } = require('./src/hub');
const { createServer } = require('./src/server');
const { ensureIcons } = require('./src/icons');

const SNAP = (process.argv.find((a) => a.startsWith('--snap=')) || '').slice(7);
const W = 680, H = 470;

app.setName('Claude Hub');
app.setAppUserModelId('ClaudeHub');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

if (!SNAP && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null, tray = null, hub = null, server = null;
  let visible = false, lastClaudeSeen = 0, manualUntil = 0, hintUntil = 0, ready = false, onDesktop = true;

  app.on('second-instance', () => { manualUntil = Date.now() + 60000; });

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let dragPos = null, dragFrom = null, small = false;
  const SW = 70, SH = 40; // janela da pílula minimizada

  // ponto da ilha na tela: centro (x) e topo (y)
  function islandPoint() {
    const p = dragPos || (hub && hub.cfg.pos);
    const wa = (p ? screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }) : screen.getPrimaryDisplay()).workArea;
    if (!p) return { x: wa.x + wa.width / 2, y: wa.y + 10, wa };
    return { x: clamp(p.x, wa.x + 30, wa.x + wa.width - 30), y: clamp(p.y, wa.y + 4, wa.y + wa.height - 44), wa };
  }

  // a janela (transparente) fica sempre inteira na tela; a ilha é posicionada dentro dela
  function place() {
    if (!win) return;
    const { x, y, wa } = islandPoint();
    const w = small ? SW : W, h = small ? SH : H;
    const wx = Math.round(clamp(x - w / 2, wa.x, wa.x + wa.width - w));
    const wy = Math.round(clamp(y - (small ? 4 : 10), wa.y, wa.y + wa.height - h));
    win.setBounds({ x: wx, y: wy, width: w, height: h });
    send('anchor', { ax: x - wx, ay: y - wy });
  }

  function onDrag(_e, { phase, dx, dy } = {}) {
    if (phase === 'start') { const p = islandPoint(); dragFrom = { x: p.x, y: p.y }; return; }
    if (!dragFrom) return;
    if (phase === 'move' && Number.isFinite(dx) && Number.isFinite(dy)) { dragPos = { x: dragFrom.x + dx, y: dragFrom.y + dy }; place(); return; }
    if (phase === 'end') {
      let pos = null;
      if (dragPos) {
        const { x, y, wa } = islandPoint();
        // perto do lugar original (topo, no meio), a ilha "gruda" de volta
        if (Math.abs(x - (wa.x + wa.width / 2)) > 40 || y - wa.y > 40 || wa.x !== screen.getPrimaryDisplay().workArea.x) pos = { x, y };
      }
      const moved = !!dragPos;
      dragFrom = dragPos = null;
      if (moved) { hub.setSettings({ pos }); place(); }
    }
  }

  function applyAutostart() {
    if (SNAP) return;
    app.setLoginItemSettings({ openAtLogin: !!hub.cfg.autostart, path: process.execPath, args: [app.getAppPath()], name: 'ClaudeHub' });
  }

  function shouldShow(st) {
    const cfg = hub.cfg, now = Date.now(), sys = st.system;
    const claudeOpen = (sys && sys.claudeProc && (sys.claudeProc.desktop || sys.claudeProc.cli > 0)) || st.claude.total > 0;
    if (claudeOpen) lastClaudeSeen = now;
    const alert = st.approvals.length > 0;
    const manual = now < manualUntil;
    const desktopOnly = cfg.screenMode === 'desktop';
    let show = cfg.pinned || manual || alert || !cfg.hideWhenClaudeClosed || (cfg.showWithClaude && now - lastClaudeSeen < 6000)
      || (!desktopOnly && now < hintUntil);
    const fullscreen = sys && [2, 3, 4].includes(sys.notify); // app em tela cheia / jogo / apresentação
    if (cfg.hideInFullscreen && fullscreen && !alert) show = false;
    // "só na área de trabalho": some quando um programa vem para a frente.
    // Pedido de permissão esperando e "Mostrar a ilha agora" (bandeja) aparecem mesmo assim.
    const front = desktopInFront(sys); // calcula sempre, para lembrar o último estado ao trocar de modo
    if (desktopOnly && !alert && !manual && !front) show = false;
    return show;
  }

  function desktopInFront(sys) {
    const [kind, pid] = String((sys && sys.fg) || '').split(':');
    // barra de tarefas, menu Iniciar, Alt+Tab ou a própria ilha (digitando a cidade/chave): mantém como estava
    if (kind === 'desktop') onDesktop = true;
    else if (kind === 'app' && Number(pid) !== process.pid) onDesktop = false;
    return onDesktop;
  }

  function setVisible(v) {
    if (!win || !ready || v === visible) return;
    visible = v;
    if (v) {
      place();
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    win.webContents.send('visible', v);
  }

  function send(ch, payload) {
    if (win && !win.isDestroyed()) win.webContents.send(ch, payload);
  }

  function createWindow() {
    win = new BrowserWindow({
      width: W, height: H, x: 0, y: 0,
      transparent: true, frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false, show: false,
      backgroundColor: '#00000000', title: 'Claude Hub',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
    });
    place();
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    win.loadFile(path.join(__dirname, 'ui', 'island.html'));
    win.webContents.on('did-finish-load', () => { ready = true; place(); });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    screen.on('display-metrics-changed', place);
    screen.on('display-added', place);
    screen.on('display-removed', place);
  }

  function createTray() {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
    tray.setToolTip('Claude Hub');
    const build = () => Menu.buildFromTemplate([
      { label: 'Mostrar a ilha agora', click: () => { manualUntil = Date.now() + 10 * 60000; } },
      { label: 'Minimizar a ilha (Ctrl+Alt+I)', type: 'checkbox', checked: !!hub.cfg.mini, click: (i) => { hub.setSettings({ mini: i.checked }); } },
      { label: 'Voltar a ilha para o topo', enabled: !!hub.cfg.pos, click: () => { hub.setSettings({ pos: null }); place(); } },
      { label: 'Sempre visível', type: 'checkbox', checked: !!hub.cfg.pinned, click: (i) => { hub.setSettings({ pinned: i.checked }); } },
      { type: 'separator' },
      { label: 'Ilha sobre todas as janelas', type: 'radio', checked: hub.cfg.screenMode !== 'desktop', click: () => hub.setSettings({ screenMode: 'top' }) },
      { label: 'Ilha só na área de trabalho', type: 'radio', checked: hub.cfg.screenMode === 'desktop', click: () => hub.setSettings({ screenMode: 'desktop' }) },
      { type: 'separator' },
      { label: 'Iniciar com o Windows', type: 'checkbox', checked: !!hub.cfg.autostart, click: (i) => { hub.setSettings({ autostart: i.checked }); applyAutostart(); } },
      { type: 'separator' },
      { label: 'Abrir a página do celular aqui no PC', click: () => shell.openExternal(hub.phoneUrl().replace(/\/\/[^:]+:/, '//127.0.0.1:')) },
      { type: 'separator' },
      { label: 'Sair do Claude Hub', click: () => app.quit() },
    ]);
    tray.setContextMenu(build());
    hub.on('settings', () => tray.setContextMenu(build()));
    tray.on('click', () => { manualUntil = visible && manualUntil > Date.now() ? 0 : Date.now() + 10 * 60000; });
  }

  function log(msg) {
    try { fs.appendFileSync(path.join(require('./src/config').DIR, 'hub.log'), `${new Date().toISOString()} ${msg}\n`); } catch {}
  }

  app.whenReady().then(() => {
    ensureIcons(__dirname);
    hub = new Hub();
    if (!SNAP) {
      log(`iniciado · config ${require('./src/config').FILE} · porta ${hub.cfg.port} · token ${hub.cfg.token.slice(0, 4)}…`);
      // porta e token do hub aberto agora, para os ganchos do Claude (ver hooks/conn.js)
      try {
        fs.writeFileSync(path.join(require('./src/config').DIR, 'hub.json'),
          JSON.stringify({ port: hub.cfg.port, token: hub.cfg.token, pid: process.pid, startedAt: Date.now() }));
      } catch (e) { log('hub.json: ' + e.message); }
    }
    // captura de testes: outra porta e sem falar com o iPhone (não gasta atualizações do PushWard)
    if (SNAP) hub.cfg = { ...hub.cfg, port: 47898, approvalMode: 'always', pushward: { ...hub.cfg.pushward, enabled: false } };
    hub.start();
    server = createServer(hub);
    server.on('error', (e) => log('servidor: ' + e.message));
    server.listen(hub.cfg.port, '0.0.0.0');

    createWindow();
    if (!SNAP) { createTray(); applyAutostart(); }

    hub.on('state', (st) => {
      if (SNAP) visible = true; else setVisible(shouldShow(st));
      send('state', st);
    });
    hub.on('notice', (n) => send('notice', n));
    hub.on('decided', (d) => send('decided', d));
    // uma sessão do Claude começou: mostra a ilha por uns segundos (no modo "só na área de trabalho", não)
    hub.on('show', () => { hintUntil = Date.now() + 8000; });
    // janela da frente mudou: decide na hora, sem esperar o próximo segundo
    hub.system.on('fg', () => { if (!SNAP) setVisible(shouldShow(hub.state())); });

    ipcMain.on('drag', onDrag);
    ipcMain.on('small', (_e, v) => { if (!win) return; small = !!v; win.setIgnoreMouseEvents(!small, { forward: true }); place(); });
    if (!SNAP) globalShortcut.register('Control+Alt+I', () => hub.setSettings({ mini: !hub.cfg.mini }));
    hub.on('settings', () => { if (!dragFrom) place(); });
    ipcMain.on('hit', (_e, over) => { if (win && !small) win.setIgnoreMouseEvents(!over, { forward: true }); });
    ipcMain.on('hidden', () => { if (win && !visible) win.hide(); });
    ipcMain.on('focusable', (_e, v) => { if (!win) return; win.setFocusable(v); if (v) win.focus(); });
    ipcMain.on('decide', (_e, d) => hub.decide(d.id, d.behavior, 'island'));
    ipcMain.on('media', (_e, cmd) => hub.system.mediaCommand(cmd));
    ipcMain.on('settings', (_e, patch) => { hub.setSettings(patch || {}); if (patch && 'autostart' in patch) applyAutostart(); });
    ipcMain.on('open-claude', () => shell.openExternal('claude://').catch(() => {}));
    ipcMain.on('quit', () => app.quit());
    ipcMain.handle('city', async (_e, name) => {
      try { return { ok: true, ...(await hub.setCity(name)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
    });
    ipcMain.handle('pushward', (_e, patch) => {
      try { return { ok: true, pushward: hub.setPushward(patch || {}) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
    });
    ipcMain.handle('pushward-test', async () => {
      try { await hub.pushward.test(); return { ok: true }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
    });
    ipcMain.handle('qr', async () => {
      const url = hub.phoneUrl();
      return { url, dataUrl: await QRCode.toDataURL(url, { margin: 1, width: 392, errorCorrectionLevel: 'M' }) };
    });
    ipcMain.handle('config', () => ({ port: hub.cfg.port, token: hub.cfg.token }));

    if (SNAP) runSnaps(SNAP).catch((e) => { fs.writeFileSync(path.join(SNAP, 'erro.txt'), String(e && e.stack || e)); app.exit(1); });
  });

  app.on('window-all-closed', (e) => e.preventDefault());
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('before-quit', () => { try { hub && hub.stop(); server && server.close(); } catch {} });

  // auto-teste da interação (só no modo --snap): parar o mouse, arrastar, minimizar, restaurar
  async function selfTest(dir, wait) {
    const js = (c) => win.webContents.executeJavaScript(c);
    const out = {};
    const mode = () => js("document.querySelector('#island').dataset.mode");
    const center = () => js("(()=>{const r=document.querySelector('#island').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:Math.round(r.width)}})()");
    const mouse = (type, x, y, extra = {}) => { const b = win.getBounds(); win.webContents.sendInputEvent({ type, x, y, globalX: b.x + x, globalY: b.y + y, ...extra }); };
    for (const a of hub.approvals.keys()) hub.decide(a, 'pass', 'island');
    await js("__debug('compact','sys')"); await wait(2500);
    let c = await center();
    mouse('mouseMove', 5, 460); await wait(200);
    mouse('mouseMove', c.x, c.y); await wait(250); out.passandoRapido = await mode();
    await wait(900); out.paradoEmCima = await mode();
    mouse('mouseMove', 5, 460); await wait(1500); c = await center();
    const before = { ...win.getBounds() }, start = { x: before.x + c.x, y: before.y + c.y };
    mouse('mouseMove', c.x, c.y); await wait(60);
    mouse('mouseDown', c.x, c.y, { button: 'left', clickCount: 1 });
    for (let i = 1; i <= 10; i++) {
      const b = win.getBounds(), gx = start.x + 30 * i, gy = start.y + 20 * i;
      win.webContents.sendInputEvent({ type: 'mouseMove', x: gx - b.x, y: gy - b.y, globalX: gx, globalY: gy, button: 'left', modifiers: ['leftButtonDown'] });
      await wait(60);
    }
    { const b = win.getBounds(); win.webContents.sendInputEvent({ type: 'mouseUp', x: start.x + 300 - b.x, y: start.y + 200 - b.y, globalX: start.x + 300, globalY: start.y + 200, button: 'left', clickCount: 1 }); }
    await wait(1200);
    c = await center(); const after = win.getBounds();
    out.arrastou = { pos: hub.cfg.pos, deslocou: { x: after.x + c.x - start.x, y: after.y + c.y - start.y }, modo: await mode() };
    fs.writeFileSync(path.join(dir, 'arrastada.png'), (await win.webContents.capturePage()).toPNG());
    mouse('mouseMove', 5, 5); await wait(1300); c = await center();
    mouse('mouseMove', c.x, c.y); await wait(60);
    await js("document.querySelector('#island').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))"); await wait(1500);
    out.minimizada = { mini: hub.cfg.mini, modo: await mode() };
    c = await center(); out.larguraMini = c.w;
    fs.writeFileSync(path.join(dir, 'mini.png'), (await win.webContents.capturePage()).toPNG());
    mouse('mouseMove', 5, 5); await wait(200); mouse('mouseMove', c.x, c.y); await wait(1200); out.miniComMouseEmCima = await mode();
    {
      const b0 = win.getBounds(); out.janelaMini = [b0.width, b0.height];
      const from = { x: b0.x + c.x, y: b0.y + c.y }, p0 = { ...hub.cfg.pos };
      const ev = (type, gx, gy, extra) => { const b = win.getBounds(); win.webContents.sendInputEvent({ type, x: gx - b.x, y: gy - b.y, globalX: gx, globalY: gy, ...extra }); };
      ev('mouseDown', from.x, from.y, { button: 'left', clickCount: 1 });
      for (let i = 1; i <= 8; i++) { ev('mouseMove', from.x - 25 * i, from.y - 12 * i, { button: 'left', modifiers: ['leftButtonDown'] }); await wait(60); }
      ev('mouseUp', from.x - 200, from.y - 96, { button: 'left', clickCount: 1 }); await wait(900);
      out.moveuMini = { antes: p0, depois: hub.cfg.pos, continuaMini: hub.cfg.mini };
      c = await center();
      fs.writeFileSync(path.join(dir, 'mini-movida.png'), (await win.webContents.capturePage()).toPNG());
    }
    mouse('mouseDown', c.x, c.y, { button: 'left', clickCount: 1 }); mouse('mouseUp', c.x, c.y, { button: 'left', clickCount: 1 }); await wait(1500);
    out.janelaDepois = [win.getBounds().width, win.getBounds().height];
    out.cliqueRestaura = { mini: hub.cfg.mini, modo: await mode() };
    fs.writeFileSync(path.join(dir, 'teste.json'), JSON.stringify(out, null, 1));
  }

  // Modo de captura (só para testes): salva PNGs de cada estado da ilha em uma pasta.
  async function runSnaps(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    while (!ready) await wait(200);
    win.showInactive();
    await wait(4500);
    await win.webContents.executeJavaScript("document.body.style.background='linear-gradient(160deg,#2b3a55 0%,#55617a 45%,#b89a82 100%)'");
    win.webContents.send('visible', true);
    const shots = [
      ['compact'], ['peek'], ['full', 'sys'], ['full', 'claude'], ['full', 'usage'], ['full', 'widgets'], ['toast'],
      ['phone', 'sys'], ['settings', 'sys'], ['alert'],
    ];
    for (const [m, t] of shots) {
      if (m === 'phone' || m === 'settings') {
        await win.webContents.executeJavaScript(`__debug('full','${t}'); document.querySelector('#btn-${m}').click();`);
      } else if (m === 'alert') {
        await win.webContents.executeJavaScript("document.querySelectorAll('.sheet').forEach(s=>s.classList.remove('on'))");
        hub.requestPermission({ session_id: 'demo', cwd: 'C:/Projetos/site', tool_name: 'Bash', tool_input: { command: 'npm install && npm run build -- --prod' } }, () => {});
      } else {
        await win.webContents.executeJavaScript(`__debug('${m}','${t || ''}')`);
      }
      await wait(1600);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(dir, `${m}${t ? '-' + t : ''}.png`), img.toPNG());
    }
    // uma captura de cada tema, e o menu de personalização
    for (const a of hub.approvals.keys()) hub.decide(a, 'pass', 'island');
    await win.webContents.executeJavaScript("document.querySelectorAll('.sheet').forEach((s) => s.classList.remove('on')); document.querySelector('#l-full').classList.remove('sheet-open')");
    for (const preset of ['gelo', 'noite', 'preto', 'claude']) {
      hub.setSettings({ theme: { preset } }); await wait(1300);
      for (const [m, t] of [['full', 'sys'], ['compact', 'sys']]) { await win.webContents.executeJavaScript(`__debug('${m}','${t}')`); await wait(1300); fs.writeFileSync(path.join(dir, `tema-${preset}-${m}.png`), (await win.webContents.capturePage()).toPNG()); }
    }
    hub.setSettings({ theme: { preset: 'gelo', compact: { ram: true, usage: true, clock: true }, size: 'grande' } });
    await wait(1300); await win.webContents.executeJavaScript("__debug('compact','sys')"); await wait(1200);
    fs.writeFileSync(path.join(dir, 'compacta-cheia.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript("__debug('full','sys'); document.querySelector('#btn-style').click()"); await wait(1400);
    fs.writeFileSync(path.join(dir, 'menu-estilo.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript("document.querySelector('#st-preset [data-v=noite]').click(); document.querySelector('#st-accent button:nth-child(5)').click()"); await wait(1300);
    fs.writeFileSync(path.join(dir, 'menu-aplicado.png'), (await win.webContents.capturePage()).toPNG());
    const salvo = hub.cfg.theme; hub.setSettings({ theme: null });
    // a página do celular, no tamanho de um telefone
    const tel = new BrowserWindow({ width: 390, height: 844, show: false, webPreferences: { offscreen: true } });
    await tel.loadURL(`http://127.0.0.1:${server.address().port}/?t=${hub.cfg.token}`); await wait(3000);
    fs.writeFileSync(path.join(dir, 'celular.png'), (await tel.webContents.capturePage()).toPNG()); tel.destroy();
    await selfTest(dir, wait);
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'teste.json'), 'utf8'));
    j.temaPeloMenu = salvo && { preset: salvo.preset, accent: salvo.accent, size: salvo.size };
    fs.writeFileSync(path.join(dir, 'teste.json'), JSON.stringify(j, null, 1));
    app.quit();
  }
}
