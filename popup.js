// Popup: sliders write settings to storage; levels stream from the page only while popup is open.
const $ = (id) => document.getElementById(id);
const fmt = {
  speed: (v) => Number(v).toFixed(2) + 'x',
  reverb: (v) => v + '%',
  reverbDecay: (v) => Number(v).toFixed(1) + 's',
  reverbPreDelay: (v) => v + 'ms',
  reverbTone: (v) => v + 'Hz',
  bass: (v) => v + '%',
  bassFreq: (v) => v + 'Hz',
  bassPunch: (v) => v + '%'
};
const defaults = {
  speed: 1,
  reverb: 0,
  reverbDecay: 1.0,
  reverbPreDelay: 20,
  reverbTone: 3800,
  bass: 0,
  bassFreq: 110,
  bassPunch: 45
};
const FLOAT_KEYS = new Set(['speed', 'reverbDecay']);
let settings = { ...defaults };
let bins = new Array(32).fill(0);
let shown = new Array(32).fill(0);
const root = document.documentElement.style;

// Themes: speed blends slow -> norm -> fast inside the chosen theme. `h` is the background tint hue,
// `ghost` is how far the GIF (magenta) is hue-rotated, `s` is background saturation.
const THEMES = {
  purple: { name: 'Purple', slow: [74, 32, 150],   norm: [157, 78, 221], fast: [226, 130, 255], h: 275, s: 45, ghost: 0 },
  orange: { name: 'Orange', slow: [150, 45, 40],   norm: [255, 110, 20], fast: [255, 190, 40],  h: 22,  s: 45, ghost: 85 },
  red:    { name: 'Red',    slow: [110, 15, 30],   norm: [230, 40, 50],  fast: [255, 110, 90],  h: 355, s: 45, ghost: 60 },
  pink:   { name: 'Pink',   slow: [150, 40, 110],  norm: [240, 90, 170], fast: [255, 160, 215], h: 330, s: 45, ghost: 30 },
  blue:   { name: 'Blue',   slow: [20, 40, 140],   norm: [50, 120, 255], fast: [120, 205, 255], h: 215, s: 45, ghost: 280 },
  white:  { name: 'White',  slow: [150, 150, 175], norm: [235, 235, 245], fast: [255, 255, 255], h: 260, s: 6, ghost: 0, gray: true,
            lslow: [130, 130, 150], lnorm: [70, 70, 90], lfast: [25, 25, 40] },
};
let themeKey = 'purple', lightMode = false;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function palette() {
  const t = THEMES[themeKey];
  if (!lightMode) return [t.slow, t.norm, t.fast];
  if (t.lnorm) return [t.lslow, t.lnorm, t.lfast];
  const d = (c) => c.map((v) => v * 0.72);
  return [d(t.slow), d(t.norm), d(t.fast)];
}
function targetAccent(speed) {
  const [slow, norm, fast] = palette();
  const t = Math.max(-1, Math.min(1, (speed - 1) / 0.5));
  return t < 0 ? mix(norm, slow, -t) : mix(norm, fast, t);
}
function hsl2rgb(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round((l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))) * 255);
  return [f(0), f(8), f(4)];
}
function applyTheme() {
  const t = THEMES[themeKey];
  const c = (rgb) => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  const dark = !lightMode;
  root.setProperty('--bg',     c(hsl2rgb(t.h, t.s, dark ? 6 : 90)));
  root.setProperty('--panel',  c(hsl2rgb(t.h, t.s, dark ? 11 : 95)));
  root.setProperty('--text',   c(hsl2rgb(t.h, t.s * 0.6, dark ? 95 : 12)));
  root.setProperty('--muted',  c(hsl2rgb(t.h, t.s * 0.4, dark ? 74 : 36)));
  root.setProperty('--track',  c(hsl2rgb(t.h, t.s * 0.7, dark ? 24 : 78)));
  root.setProperty('--credit', c(hsl2rgb(t.h, t.s * 0.4, dark ? 58 : 46)));
  root.setProperty('--rev-rgb', hsl2rgb(t.h, t.gray ? 0 : 100, dark ? 85 : 55).join(','));

  // GPU-accelerated CSS filter directly on the 160x160 canvas (no 10MP offscreen rebaking)
  const gc = $('ghost').style;
  const rot = t.ghost ? `hue-rotate(${t.ghost}deg)` : '';
  if (dark) {
    gc.filter = t.gray ? 'grayscale(1) brightness(1.4)' : (rot || 'none');
    gc.mixBlendMode = 'screen';
    gc.opacity = 0.38;
  } else {
    gc.filter = t.gray ? 'invert(1) grayscale(1)' : `invert(1) hue-rotate(180deg) ${rot}`.trim();
    gc.mixBlendMode = 'multiply';
    gc.opacity = 0.5;
  }
  document.body.classList.toggle('light', lightMode);
  document.querySelectorAll('.theme-item').forEach((el) => el.classList.toggle('selected', el.dataset.key === themeKey));
}

let accentNow = [157, 78, 221];
let lastAccentCss = '', lastBassH = '', lastRev = '', lastBassPx = '';
const peak = new Array(32).fill(0.2);
let revNow = 0, bassNow = 0, bassPxNow = 0;

function render(key, value) {
  settings[key] = value;
  const slider = $(key + '-slider');
  const label = $(key + '-value');
  if (slider) slider.value = value;
  if (label) label.textContent = fmt[key](value);
}

const canvas = $('viz');
const g = canvas.getContext('2d');

// Pixel ghost background: 1600x1600 sprite sheet decoded asynchronously after first paint.
const GHOST = { cols: 10, n: 94, size: 160, delays: [30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30, 40, 30, 30] };
const ghostImg = new Image();
ghostImg.decoding = 'async';
let ghostReady = false;

const gctx = $('ghost').getContext('2d');
gctx.imageSmoothingEnabled = false;

let gFrame = 0, gTime = 0, gLast = 0;
function drawGhostFrame(i, alpha) {
  const sx = (i % GHOST.cols) * GHOST.size, sy = Math.floor(i / GHOST.cols) * GHOST.size;
  gctx.globalAlpha = alpha;
  gctx.drawImage(ghostImg, sx, sy, GHOST.size, GHOST.size, 0, 0, GHOST.size, GHOST.size);
}
function drawGhost(now) {
  if (!ghostReady) return;
  const dt = gLast ? Math.min(100, now - gLast) : 0;
  gLast = now;
  gTime += dt * Math.pow(settings.speed, 1.4);
  while (gTime >= GHOST.delays[gFrame]) {
    gTime -= GHOST.delays[gFrame];
    gFrame = (gFrame + 1) % GHOST.n;
  }
  const next = (gFrame + 1) % GHOST.n;
  const k = gTime / GHOST.delays[gFrame];
  gctx.clearRect(0, 0, GHOST.size, GHOST.size);
  drawGhostFrame(gFrame, 1);
  if (k > 0.02) drawGhostFrame(next, k);
  gctx.globalAlpha = 1;
}

function frame(now) {
  // Bands: fast rise, slow fall. Per-band auto-gain keeps quiet highs moving.
  for (let i = 0; i < 32; i++) {
    const raw = Math.min(1, bins[i] || 0);
    peak[i] = Math.max(peak[i] * 0.997, raw, 0.12);
    const k = (i / 31) * 0.85;
    const target = Math.min(1, raw * (1 - k) + (raw / peak[i]) * k);
    shown[i] += (target - shown[i]) * (target > shown[i] ? 0.45 : 0.12);
  }

  // Accent colour eases toward the target speed colour.
  const aT = targetAccent(settings.speed);
  accentNow = accentNow.map((v, i) => v + (aT[i] - v) * 0.06);
  const rgb = accentNow.map(Math.round);
  const accent = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  if (accent !== lastAccentCss) {
    lastAccentCss = accent;
    root.setProperty('--accent', accent);
  }

  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);

  // Smooth wave: filled curve through the 32 bands, mirrored light line on top.
  const pts = shown.map((v, i) => [i * (W / 31), H - 3 - v * (H - 14)]);
  const curve = () => {
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    g.lineTo(pts[31][0], pts[31][1]);
  };
  g.beginPath();
  curve();
  g.lineTo(W, H);
  g.lineTo(0, H);
  g.closePath();
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.75)`);
  grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.05)`);
  g.fillStyle = grad;
  g.fill();
  g.beginPath();
  curve();
  g.strokeStyle = accent;
  g.shadowColor = accent;
  g.shadowBlur = 8;
  g.lineWidth = 2;
  g.stroke();
  g.shadowBlur = 0;

  // Faint travelling wave along the bottom; amplitude follows the bass.
  const bass = (shown[0] + shown[1] + shown[2] + shown[3]) / 4;
  const amp = 1.5 + bassNow * 8;
  g.beginPath();
  for (let x = 0; x <= W; x += 4) {
    const y = H - 3 + Math.sin(x * 0.05 + now * 0.004) * amp * 0.5;
    x === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
  }
  g.strokeStyle = accent;
  g.globalAlpha = 0.5;
  g.lineWidth = 1.5;
  g.stroke();
  g.globalAlpha = 1;

  drawGhost(now);

  // Glows, eased so nothing jumps.
  const mid = shown.slice(8, 17).reduce((a, b) => a + b, 0) / 9;
  bassNow += ((bass * settings.bass / 100) - bassNow) * 0.15;
  const bassH = (bassNow * 100).toFixed(1) + '%';
  if (bassH !== lastBassH) { lastBassH = bassH; root.setProperty('--bass-h', bassH); }

  const revTarget = settings.reverb / 100 * 0.35 * (0.35 + 0.65 * mid);
  revNow += (revTarget - revNow) * 0.1;
  const revCss = revNow.toFixed(3);
  if (revCss !== lastRev) { lastRev = revCss; root.setProperty('--rev', revCss); }

  const pxTarget = settings.bass / 100 * 3;
  bassPxNow += (pxTarget - bassPxNow) * 0.1;
  const bassPxCss = bassPxNow.toFixed(2) + 'px';
  if (bassPxCss !== lastBassPx) { lastBassPx = bassPxCss; root.setProperty('--bass-px', bassPxCss); }

  requestAnimationFrame(frame);
}

let vizPort = null;
function pushSettingsToTab() {
  if (vizPort) {
    try { vizPort.postMessage({ type: 'ae-settings', settings }); } catch (_) { vizPort = null; }
  }
}

function connectVizStream() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tabId = tabs && tabs[0] && tabs[0].id;
    if (!tabId) return;
    try {
      const port = chrome.tabs.connect(tabId, { name: 'ae-viz' });
      vizPort = port;
      pushSettingsToTab();
      port.onMessage.addListener((msg) => {
        if (msg && msg.type === 'ae-level' && Array.isArray(msg.bins)) bins = msg.bins;
      });
      port.onDisconnect.addListener(() => {
        if (vizPort === port) vizPort = null;
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  });
}

function setupDetailsToggle(btnId, panelId) {
  const btn = $(btnId);
  const panel = $(panelId);
  if (!btn || !panel) return;
  btn.addEventListener('click', () => {
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    btn.classList.toggle('open', open);
    btn.firstChild.textContent = open ? 'less ' : 'details ';
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setupDetailsToggle('reverb-details-btn', 'reverb-details-panel');
  setupDetailsToggle('bass-details-btn', 'bass-details-panel');

  const panel = $('theme-panel');
  const frag = document.createDocumentFragment();
  for (const [key, t] of Object.entries(THEMES)) {
    const b = document.createElement('button');
    b.className = 'theme-item';
    b.dataset.key = key;
    b.innerHTML = `<i style="background:rgb(${t.norm.join(',')})"></i>${t.name}`;
    b.addEventListener('click', () => {
      themeKey = key; applyTheme();
      chrome.storage.local.set({ theme: key });
      panel.classList.remove('open');
    });
    frag.appendChild(b);
  }
  panel.appendChild(frag);

  $('theme-btn').addEventListener('click', (e) => { e.stopPropagation(); panel.classList.toggle('open'); });
  document.addEventListener('click', (e) => { if (!panel.contains(e.target)) panel.classList.remove('open'); });
  $('mode-btn').addEventListener('click', () => {
    lightMode = !lightMode; applyTheme();
    chrome.storage.local.set({ light: lightMode });
  });

  // Single storage read for theme + audio settings
  chrome.storage.local.get(['theme', 'light', ...Object.keys(defaults)], (r) => {
    if (r.theme && THEMES[r.theme]) themeKey = r.theme;
    lightMode = !!r.light;
    for (const key of Object.keys(defaults)) {
      render(key, r[key] !== undefined ? r[key] : defaults[key]);
    }
    accentNow = targetAccent(settings.speed);
    applyTheme();
  });

  for (const key of Object.keys(defaults)) {
    const slider = $(key + '-slider');
    if (!slider) continue;
    slider.addEventListener('input', (e) => {
      const value = FLOAT_KEYS.has(key) ? parseFloat(e.target.value) : parseInt(e.target.value, 10);
      render(key, value);
      pushSettingsToTab();
      chrome.storage.local.set({ [key]: value });
    });
  }

  const REVERB_DETAIL_KEYS = ['reverbDecay', 'reverbPreDelay', 'reverbTone'];
  const BASS_DETAIL_KEYS = ['bassFreq', 'bassPunch'];

  function resetKeys(keys) {
    const patch = {};
    for (const key of keys) {
      render(key, defaults[key]);
      patch[key] = defaults[key];
    }
    pushSettingsToTab();
    chrome.storage.local.set(patch);
  }

  $('reverb-details-reset').addEventListener('click', () => resetKeys(REVERB_DETAIL_KEYS));
  $('bass-details-reset').addEventListener('click', () => resetKeys(BASS_DETAIL_KEYS));

  $('reset-btn').addEventListener('click', () => resetKeys(Object.keys(defaults)));

  connectVizStream();
  requestAnimationFrame(frame);

  // Start decoding ghost sprite sheet after the popup UI has painted
  requestAnimationFrame(() => {
    ghostImg.src = 'images/ghost.webp';
    ghostImg.decode().then(() => { ghostReady = true; }).catch(() => {
      ghostImg.onload = () => { ghostReady = true; };
    });
  });
});
