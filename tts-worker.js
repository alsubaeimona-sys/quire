// Quire natural voice. Runs the open-source Kokoro voice model inside the browser, off the main thread.
// The words never leave the device; only the model files are downloaded (once, then kept by the browser).
// The page asks for one sentence at a time ({type:'gen'}); {type:'clear'} drops whatever has not been started.
import { KokoroTTS } from './kokoro.web.js';
let tts = null, loading = null, queue = [], busy = false;
function load() {
  if (tts) return Promise.resolve(tts);
  if (!loading) loading = KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    dtype: 'q8', device: 'wasm',
    progress_callback: p => { if (p && p.status === 'progress' && /\.onnx$/.test(p.file || '')) postMessage({type: 'progress', pct: Math.round(p.progress || 0)}); }
  }).then(t => (tts = t)).catch(e => { loading = null; throw e; });
  return loading;
}
async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const j = queue.shift();
    try {
      const t = await load();
      const a = await t.generate(j.text, {voice: j.voice || 'af_heart', speed: j.speed || 1});
      const f = a.audio;
      postMessage({type: 'audio', run: j.run, i: j.i, rate: a.sampling_rate, buf: f.buffer}, [f.buffer]);
    } catch (err) {
      queue = [];
      postMessage({type: 'error', run: j.run, msg: String((err && err.message) || err)});
    }
  }
  busy = false;
}
onmessage = e => {
  const m = e.data;
  if (m.type === 'clear') { const list = queue.map(j => ({run: j.run, i: j.i})); queue = []; if (list.length) postMessage({type: 'dropped', list}); return; }
  if (m.type === 'gen') { queue.push(m); pump(); }
};
