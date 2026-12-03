const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => ipcRenderer.on(ch, (_e, v) => cb(v));

contextBridge.exposeInMainWorld('hub', {
  onState: on('state'),
  onVisible: on('visible'),
  onNotice: on('notice'),
  onDecided: on('decided'),
  onAnchor: on('anchor'),
  small: (v) => ipcRenderer.send('small', !!v),
  drag: (phase, dx, dy) => ipcRenderer.send('drag', { phase, dx, dy }),
  hit: (over) => ipcRenderer.send('hit', !!over),
  hidden: () => ipcRenderer.send('hidden'),
  focusable: (v) => ipcRenderer.send('focusable', !!v),
  decide: (id, behavior) => ipcRenderer.send('decide', { id, behavior }),
  media: (cmd) => ipcRenderer.send('media', cmd),
  settings: (patch) => ipcRenderer.send('settings', patch),
  openClaude: () => ipcRenderer.send('open-claude'),
  quit: () => ipcRenderer.send('quit'),
  city: (name) => ipcRenderer.invoke('city', name),
  pushward: (patch) => ipcRenderer.invoke('pushward', patch),
  pushwardTest: () => ipcRenderer.invoke('pushward-test'),
  qr: () => ipcRenderer.invoke('qr'),
  config: () => ipcRenderer.invoke('config'),
});
