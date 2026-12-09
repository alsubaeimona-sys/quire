// Quire natural voice. Runs the open-source Kokoro voice model inside the browser, off the main thread.
// The words never leave the device; only the model files are downloaded (once, then kept by the browser).
import { KokoroTTS } from './kokoro.web.js';
let tts = null, loading = null, gen = 0;
function load() {
  if (tts) return Promise.resolve(tts);
  if (!loading) loading = KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    dtype: 'q8', device: 'wasm',
    progress_callback: p => { if (p && p.status === 'progress' && /\.onnx$/.test(p.file || '')) postMessage({type: 'progress', pct: Math.round(p.progress || 0)}); }
  }).then(t => (tts = t)).catch(e => { loading = null; throw e; });
  return loading;
}
onmessage = async e => {
  const m = e.data;
  if (m.type === 'stop') { gen++; return; }
  if (m.type !== 'speak') return;
  const g = ++gen;
  try {
    const t = await load();
    if (g !== gen) return;
    postMessage({type: 'ready', id: m.id});
    for (let i = 0; i < m.parts.length; i++) {
      const a = await t.generate(m.parts[i], {voice: m.voice || 'af_heart', speed: m.speed || 1});
      if (g !== gen) return;
      const f = a.audio;
      postMessage({type: 'audio', id: m.id, i, rate: a.sampling_rate, buf: f.buffer}, [f.buffer]);
    }
  } catch (err) { if (g === gen) postMessage({type: 'error', id: m.id, msg: String((err && err.message) || err)}); }
};
