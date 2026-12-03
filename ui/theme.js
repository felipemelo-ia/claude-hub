// Aparência da ilha: temas, opções e validação. O mesmo arquivo serve o app (Node), a ilha e a página do celular.
(function (root, factory) {
  const T = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = T;
  else root.Theme = T;
})(this, function () {
  const PRESETS = {
    gelo: {
      name: 'Gelo', accent: '#1D5BFF',
      vars: { ink: '#EEF4FF', ink2: '#FFFFFF', g1: '#FFFFFF', g2: '#E3ECFC', g3: '#D3E0F8', t1: '#08183A', t2: '#3B4C72', t3: '#6F82A8',
        line: 'rgba(8,24,58,.09)', track: 'rgba(8,24,58,.11)', edge: 'rgba(8,24,58,.12)', shadow: 'rgba(20,55,130,.30)', knob: '#FFFFFF',
        good: '#128A4F', warn: '#B86E00', bad: '#CF3434' },
    },
    noite: {
      name: 'Azul noite', accent: '#5B8BFF',
      vars: { ink: '#08183A', ink2: '#102758', g1: '#102656', g2: '#17336D', g3: '#214282', t1: '#F4F8FF', t2: '#B4C6EC', t3: '#8098C8',
        line: 'rgba(180,200,255,.12)', track: 'rgba(180,200,255,.16)', edge: 'rgba(160,190,255,.20)', shadow: 'rgba(0,0,0,.45)', knob: '#E8EEFB',
        good: '#3FD07F', warn: '#F5B24A', bad: '#FF6B6B' },
    },
    preto: {
      name: 'Preto', accent: '#2C63E6',
      vars: { ink: '#000000', ink2: '#000000', g1: '#0D0E12', g2: '#15171D', g3: '#1E2129', t1: '#F3F5F9', t2: '#A4AAB6', t3: '#6C7280',
        line: 'rgba(255,255,255,.07)', track: 'rgba(255,255,255,.10)', edge: 'rgba(255,255,255,.07)', shadow: 'rgba(0,0,0,.42)', knob: '#CFD4DE',
        good: '#2FC46B', warn: '#F2A93B', bad: '#EF4C4C' },
    },
    claude: {
      name: 'Claude', accent: '#D97757',
      vars: { ink: '#F5F2EA', ink2: '#FDFCF9', g1: '#FFFFFF', g2: '#EFEBE0', g3: '#E3DDCD', t1: '#1F1E1D', t2: '#57534D', t3: '#857F75',
        line: 'rgba(31,30,29,.09)', track: 'rgba(31,30,29,.11)', edge: 'rgba(31,30,29,.12)', shadow: 'rgba(90,60,40,.28)', knob: '#FFFFFF',
        good: '#1F8A55', warn: '#B06A00', bad: '#C93B32' },
    },
  };
  const ACCENTS = ['#1D5BFF', '#5B8BFF', '#00A6C8', '#7C5CFF', '#E0479E', '#D97757', '#17995A', '#E5A100'];
  const RADIUS = { redondo: 1, suave: 0.62, reto: 0.34 };
  const SIZE = { pequena: 0.86, normal: 1, grande: 1.07 };
  // resposta (s) e amortecimento da mola: quanto menor o amortecimento, mais "gelatina"
  const MOTION = { fluida: [0.5, 0.76], rapida: [0.3, 0.9], calma: [0.62, 1] };
  const COMPACT = ['label', 'cpu', 'ram', 'usage', 'clock'];
  const TABS = ['sys', 'claude', 'usage', 'widgets'];
  const DEFAULT = {
    preset: 'gelo', accent: '', glass: 0, radius: 'redondo', size: 'normal', motion: 'fluida',
    compact: { label: true, cpu: true, ram: false, usage: false, clock: false },
    tabs: { sys: true, claude: true, usage: true, widgets: true },
  };

  // junta uma mudança ao tema atual, aceitando só valores conhecidos (vem da rede e do disco)
  function merge(base, patch) {
    const b = base || {}, p = patch || {};
    const pick = (k, ok) => (ok(p[k]) ? p[k] : ok(b[k]) ? b[k] : DEFAULT[k]);
    const flags = (k, keys) => {
      const o = {};
      for (const n of keys) {
        const v = p[k] && typeof p[k][n] === 'boolean' ? p[k][n] : b[k] && typeof b[k][n] === 'boolean' ? b[k][n] : DEFAULT[k][n];
        o[n] = v;
      }
      return o;
    };
    const has = (set) => (v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
    const t = {
      preset: pick('preset', has(PRESETS)),
      accent: pick('accent', (v) => v === '' || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))),
      glass: pick('glass', (v) => Number.isFinite(v) && v >= 0 && v <= 40),
      radius: pick('radius', has(RADIUS)),
      size: pick('size', has(SIZE)),
      motion: pick('motion', has(MOTION)),
      compact: flags('compact', COMPACT),
      tabs: flags('tabs', TABS),
    };
    if (!TABS.some((n) => t.tabs[n])) t.tabs.sys = true; // pelo menos uma aba
    return t;
  }

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  // texto legível em cima da cor escolhida
  const onColor = (hex) => { const [r, g, b] = rgb(hex); return r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#08183A' : '#FFFFFF'; };

  function cssVars(theme) {
    const t = merge(theme);
    const p = PRESETS[t.preset];
    const accent = t.accent || p.accent;
    const [r, g, b] = rgb(accent);
    const alpha = (hex) => (t.glass ? `rgba(${rgb(hex).join(',')},${(1 - t.glass / 100).toFixed(2)})` : hex);
    return {
      ...p.vars, ink: alpha(p.vars.ink), ink2: alpha(p.vars.ink2),
      blue: accent, 'blue-hi': accent, 'on-accent': onColor(accent), 'accent-soft': `rgba(${r},${g},${b},.18)`,
      rk: String(RADIUS[t.radius]), k: String(SIZE[t.size]),
    };
  }

  function apply(el, theme) {
    for (const [n, v] of Object.entries(cssVars(theme))) el.style.setProperty('--' + n, v);
    el.dataset.motion = merge(theme).motion;
  }

  return { PRESETS, ACCENTS, RADIUS, SIZE, MOTION, COMPACT, TABS, DEFAULT, merge, cssVars, apply };
});
