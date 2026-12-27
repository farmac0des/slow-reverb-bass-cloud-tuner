// Isolated world: settings go to the page; levels stream to the popup only while it is open.
(function () {
  const KEYS = ['speed', 'reverb', 'reverbDecay', 'reverbPreDelay', 'reverbTone', 'bass', 'bassFreq', 'bassPunch'];
  const send = (settings) => window.postMessage({ source: 'ae-bridge', settings }, '*');
  const load = () => chrome.storage.local.get(KEYS, send);
  load();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && KEYS.some((k) => k in changes)) load();
  });

  let vizPort = null;
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'ae-viz') return;
    vizPort = port;
    window.postMessage({ source: 'ae-viz-toggle', active: true }, '*');
    port.onMessage.addListener((msg) => {
      if (msg && msg.type === 'ae-settings' && msg.settings) {
        send(msg.settings);
      }
    });
    port.onDisconnect.addListener(() => {
      if (vizPort === port) {
        vizPort = null;
        window.postMessage({ source: 'ae-viz-toggle', active: false }, '*');
      }
    });
  });

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data) return;
    if (e.data.source === 'ae-ready') {
      load();
      return;
    }
    if (!vizPort || e.data.source !== 'ae-level') return;
    try {
      vizPort.postMessage({ type: 'ae-level', bins: e.data.bins });
    } catch (_) {
      vizPort = null;
      window.postMessage({ source: 'ae-viz-toggle', active: false }, '*');
    }
  });
})();
