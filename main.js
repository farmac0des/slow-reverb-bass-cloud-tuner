// Page (MAIN) world: applies speed, routes Web Audio through reverb/echo/bass, and reports levels.
(function () {
  if (window.__aeInstalled) return;
  window.__aeInstalled = true;

  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !window.AudioNode || !window.HTMLMediaElement) return;

  const state = {
    speed: 1,
    reverb: 0,
    reverbDecay: 1.0,
    reverbPreDelay: 20,
    reverbTone: 3800,
    bass: 0,
    bassFreq: 110,
    bassPunch: 45
  };
  const chains = new WeakMap();
  const chainList = new Set();
  const mediaEls = new Set();

  function makeRoomIR(ctx, decay = 1.0) {
    const dur = Math.max(0.4, Math.min(5.0, Number(decay) || 1.0));
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * dur);
    const ir = ctx.createBuffer(2, len, rate);
    const fadeIn = Math.floor(rate * 0.01);
    const gainScale = 0.031 / Math.sqrt(dur);
    const expRate = 3.6 / dur;

    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / rate;
        const env = Math.exp(-expRate * t);
        const fin = i < fadeIn ? i / fadeIn : 1;
        const coef = Math.max(0.05, 0.65 - (t / dur) * 0.3);
        lp += ((Math.random() * 2 - 1) - lp) * coef;
        d[i] = lp * env * fin * gainScale;
      }
      [0.011, 0.023, 0.037, 0.051].forEach((s, k) => {
        const idx = Math.floor((s + c * 0.003) * rate);
        if (idx < len) d[idx] += (k % 2 ? -0.5 : 0.7) * Math.pow(0.78, k) * gainScale * 4;
      });
    }
    return ir;
  }

  const origConnect = AudioNode.prototype.connect;
  const o = (a, b) => origConnect.call(a, b);

  function getChain(ctx) {
    let ch = chains.get(ctx);
    if (ch) return ch;

    const input = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();

    // Clean reverb send: cut sub-bass below 190 Hz so low-end doesn't muddy the tail
    const revHp = ctx.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 190;
    revHp.Q.value = 0.7;

    const preDelay = ctx.createDelay(0.25);
    preDelay.delayTime.value = (state.reverbPreDelay || 20) / 1000;

    const revTone = ctx.createBiquadFilter();
    revTone.type = 'lowpass';
    revTone.frequency.value = state.reverbTone || 3800;
    revTone.Q.value = 0.7;

    const convolver = ctx.createConvolver();
    convolver.normalize = false;
    convolver.buffer = makeRoomIR(ctx, state.reverbDecay);

    const echoIn = ctx.createGain();
    const echoDelay = ctx.createDelay(1.0);
    echoDelay.delayTime.value = 0.28;
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 3000;
    const echoFb = ctx.createGain();
    echoFb.gain.value = 0.28;
    const echoOut = ctx.createGain();

    // Bass Boost: tunable Low-shelf (50-300 Hz) + dynamic Punch Peaking filter
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = state.bassFreq || 110;

    const bassPunch = ctx.createBiquadFilter();
    bassPunch.type = 'peaking';
    bassPunch.frequency.value = Math.max(45, (state.bassFreq || 110) * 0.68);
    bassPunch.Q.value = 1.1;
    bassPunch.gain.value = 0;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.5;
    limiter.knee.value = 8;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.14;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.8;

    o(input, dry);
    o(input, revHp);
    o(revHp, preDelay);
    o(preDelay, revTone);
    o(revTone, convolver);
    o(convolver, wet);

    o(revHp, echoIn);
    o(echoIn, echoDelay);
    o(echoDelay, echoTone);
    o(echoTone, echoFb);
    o(echoFb, echoDelay);
    o(echoTone, echoOut);

    o(dry, bass);
    o(wet, bass);
    o(echoOut, bass);
    o(bass, bassPunch);
    o(bassPunch, limiter);
    o(limiter, analyser);
    origConnect.call(analyser, ctx.destination);

    ch = {
      ctx,
      input,
      dry,
      wet,
      preDelay,
      revTone,
      convolver,
      currentDecay: state.reverbDecay,
      echoOut,
      bass,
      bassPunch,
      analyser
    };
    chains.set(ctx, ch);
    chainList.add(ch);
    applyToChain(ch);
    return ch;
  }

  function applyToChain(ch) {
    const t = ch.ctx.currentTime;
    const amt = Math.max(0, Math.min(1, state.reverb / 100));
    const decay = Math.max(0.4, Math.min(5.0, Number(state.reverbDecay) || 1.0));
    const decayScale = Math.min(1.2, 0.55 + decay * 0.35);

    ch.dry.gain.setTargetAtTime(1 - amt * 0.25, t, 0.04);
    ch.wet.gain.setTargetAtTime(amt * 0.92, t, 0.04);
    ch.echoOut.gain.setTargetAtTime(amt * 0.28 * decayScale, t, 0.04);

    const preSec = Math.max(0, Math.min(0.2, (Number(state.reverbPreDelay) || 0) / 1000));
    ch.preDelay.delayTime.setTargetAtTime(preSec, t, 0.03);

    const toneHz = Math.max(800, Math.min(12000, Number(state.reverbTone) || 3800));
    ch.revTone.frequency.setTargetAtTime(toneHz, t, 0.03);

    if (Math.abs(ch.currentDecay - decay) > 0.04) {
      ch.convolver.buffer = makeRoomIR(ch.ctx, decay);
      ch.currentDecay = decay;
    }

    const bassAmt = Math.max(0, Math.min(1, state.bass / 100));
    const bassFreq = Math.max(50, Math.min(300, Number(state.bassFreq) || 110));
    const punchAmt = Math.max(0, Math.min(1, (Number(state.bassPunch) ?? 45) / 100));

    ch.bass.frequency.setTargetAtTime(bassFreq, t, 0.03);
    ch.bass.gain.setTargetAtTime(bassAmt * 14, t, 0.04);

    const punchFreq = Math.max(45, Math.min(220, bassFreq * 0.68));
    ch.bassPunch.frequency.setTargetAtTime(punchFreq, t, 0.03);
    ch.bassPunch.gain.setTargetAtTime(bassAmt * punchAmt * 8.5, t, 0.04);
  }

  AudioNode.prototype.connect = function (dest, ...rest) {
    if (typeof AudioDestinationNode !== 'undefined' && dest instanceof AudioDestinationNode) {
      const ch = getChain(dest.context);
      return origConnect.call(this, ch.input, ...rest);
    }
    if (typeof MediaElementAudioSourceNode !== 'undefined' && this instanceof MediaElementAudioSourceNode) {
      track(this.mediaElement);
    }
    return origConnect.call(this, dest, ...rest);
  };

  function applySpeed(el) {
    if (!el) return;
    if (Math.abs(el.playbackRate - state.speed) > 0.001) {
      el.preservesPitch = false;
      el.playbackRate = state.speed;
    }
  }

  function track(el) {
    if (el instanceof HTMLMediaElement) {
      mediaEls.add(el);
      applySpeed(el);
    }
  }

  if (AC.prototype && AC.prototype.createMediaElementSource) {
    const origCreateMES = AC.prototype.createMediaElementSource;
    AC.prototype.createMediaElementSource = function (el, ...rest) {
      track(el);
      return origCreateMES.call(this, el, ...rest);
    };
  }

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    track(this);
    return origPlay.apply(this, args);
  };

  ['play', 'playing', 'loadedmetadata', 'ratechange'].forEach((type) => {
    document.addEventListener(type, (e) => track(e.target), true);
  });

  setInterval(() => mediaEls.forEach(applySpeed), 250);

  // Live levels: 32 log-spaced bands, 0..1, sent to the extension only while popup is open.
  let vizActive = false;
  const floatBuf = new Float32Array(512);
  setInterval(() => {
    if (!vizActive || !chainList.size) return;
    const bins = new Array(32).fill(0);
    chainList.forEach((ch) => {
      ch.analyser.getFloatFrequencyData(floatBuf);
      for (let i = 0; i < 32; i++) {
        const lo = Math.floor(Math.pow(512, i / 32));
        const hi = Math.max(lo + 1, Math.floor(Math.pow(512, (i + 1) / 32)));
        let m = -200;
        for (let k = lo; k < hi && k < 512; k++) if (floatBuf[k] > m) m = floatBuf[k];
        const tilt = 1 + (i / 31) * 0.9;
        const v = Math.min(1, Math.max(0, (m + 100) / 75) * tilt);
        if (v > bins[i]) bins[i] = v;
      }
    });
    window.postMessage({ source: 'ae-level', bins: bins.map((v) => Math.round(v * 1000) / 1000) }, '*');
  }, 50);

  window.postMessage({ source: 'ae-ready' }, '*');

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data) return;
    if (e.data.source === 'ae-viz-toggle') { vizActive = !!e.data.active; return; }
    if (e.data.source !== 'ae-bridge') return;
    const s = e.data.settings || {};
    if (typeof s.speed === 'number') state.speed = s.speed;
    if (typeof s.reverb === 'number') state.reverb = s.reverb;
    if (typeof s.reverbDecay === 'number') state.reverbDecay = s.reverbDecay;
    if (typeof s.reverbPreDelay === 'number') state.reverbPreDelay = s.reverbPreDelay;
    if (typeof s.reverbTone === 'number') state.reverbTone = s.reverbTone;
    if (typeof s.bass === 'number') state.bass = s.bass;
    if (typeof s.bassFreq === 'number') state.bassFreq = s.bassFreq;
    if (typeof s.bassPunch === 'number') state.bassPunch = s.bassPunch;
    mediaEls.forEach(applySpeed);
    chainList.forEach(applyToChain);
  });
})();
