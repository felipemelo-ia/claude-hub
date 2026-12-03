// Gera os ícones (bandeja do Windows e atalho do celular) em PNG, sem dependências.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// distância até uma caixa arredondada centrada em (cx, cy)
function box(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// pinta camadas [distância(x,y), [r,g,b,a]] com antisserrilhado 4x4
function render(size, layers) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let R = 0, G = 0, B = 0, A = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4, py = y + (sy + 0.5) / 4;
      let c = [0, 0, 0, 0];
      for (const [dist, col] of layers) {
        if (dist(px, py) <= 0) {
          const a = col[3], ia = 1 - a;
          c = [col[0] * a + c[0] * ia, col[1] * a + c[1] * ia, col[2] * a + c[2] * ia, a + c[3] * ia];
        }
      }
      R += c[0]; G += c[1]; B += c[2]; A += c[3];
    }
    const i = (y * size + x) * 4;
    const a = A / 16;
    out[i] = a ? Math.round(R / 16 / a) : 0; out[i + 1] = a ? Math.round(G / 16 / a) : 0; out[i + 2] = a ? Math.round(B / 16 / a) : 0; out[i + 3] = Math.round(a * 255);
  }
  return out;
}

const BLUE = [44, 99, 230, 1];

function trayIcon(size = 32) {
  const s = size / 32;
  return png(size, size, render(size, [
    [(x, y) => box(x, y, 16 * s, 16 * s, 14.5 * s, 7.5 * s, 7.5 * s), [236, 240, 247, 1]],
    [(x, y) => box(x, y, 16 * s, 16 * s, 12.5 * s, 5.5 * s, 5.5 * s), [8, 9, 12, 1]],
    [(x, y) => Math.hypot(x - 22.5 * s, y - 16 * s) - 3 * s, BLUE],
  ]));
}

function appIcon(size) {
  const s = size / 512;
  return png(size, size, render(size, [
    [(x, y) => box(x, y, 256 * s, 256 * s, 256 * s, 256 * s, 112 * s), [0, 0, 0, 1]],
    [(x, y) => box(x, y, 256 * s, 256 * s, 170 * s, 58 * s, 58 * s), [30, 33, 41, 1]],
    [(x, y) => Math.hypot(x - 352 * s, y - 256 * s) - 24 * s, BLUE],
    [(x, y) => box(x, y, 196 * s, 256 * s, 64 * s, 9 * s, 9 * s), [210, 216, 228, 1]],
  ]));
}

// .ico com o PNG dentro (aceito pelo Windows desde o Vista), usado no atalho do menu Iniciar
function ico(pngBuf, size) {
  const h = Buffer.alloc(22);
  h.writeUInt16LE(0, 0); h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4);
  h[6] = size >= 256 ? 0 : size; h[7] = size >= 256 ? 0 : size; h[8] = 0; h[9] = 0;
  h.writeUInt16LE(1, 10); h.writeUInt16LE(32, 12); h.writeUInt32LE(pngBuf.length, 14); h.writeUInt32LE(22, 18);
  return Buffer.concat([h, pngBuf]);
}

function ensureIcons(root) {
  const files = {
    [path.join(root, 'assets', 'tray.png')]: () => trayIcon(32),
    [path.join(root, 'assets', 'icon.png')]: () => appIcon(256),
    [path.join(root, 'assets', 'icon.ico')]: () => ico(appIcon(256), 256),
    [path.join(root, 'web', 'icon-192.png')]: () => appIcon(192),
    [path.join(root, 'web', 'icon-512.png')]: () => appIcon(512),
  };
  for (const [f, make] of Object.entries(files)) {
    if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, make()); }
  }
}

module.exports = { ensureIcons };
if (require.main === module) ensureIcons(path.join(__dirname, '..'));
