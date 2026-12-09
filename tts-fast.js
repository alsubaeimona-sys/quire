// Quire fast natural voice. Runs the open Supertonic 2 voice model (Supertone, 66M parameters) inside the browser, off the main thread.
// The words never leave the device; only the model files are downloaded (once, about 260 MB, then kept in the browser's own cache).
// Same messages as tts-worker.js: {type:'gen',run,i,text,speed,voice} makes one sentence, {type:'clear'} drops what has not started.
import * as ort from './ort/ort.wasm.min.mjs';
ort.env.wasm.wasmPaths = new URL('./ort/', self.location.href).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
const BASE = 'https://huggingface.co/Supertone/supertonic-2/resolve/main/', CACHE = 'voice-supertonic2';
const FILES = [['onnx/duration_predictor.onnx', 1.5], ['onnx/text_encoder.onnx', 27.4], ['onnx/vector_estimator.onnx', 132.5], ['onnx/vocoder.onnx', 101.4]];
const SR = 44100, CHUNK = 512 * 6, DIM = 24 * 6;
let M = null, loading = null, queue = [], busy = false, got = 0, lastPct = -1;
const styles = new Map();
async function bytes(path, mb) {
  let c = null;
  try { c = await caches.open(CACHE); const hit = await c.match(BASE + path); if (hit) { const b = await hit.arrayBuffer(); if (mb) got += mb; return b; } } catch (e) {}
  const r = await fetch(BASE + path);
  if (!r.ok) throw new Error('download failed (' + r.status + ')');
  let buf;
  if (mb && r.body && r.body.getReader) {
    const rd = r.body.getReader(), parts = []; let n = 0;
    for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); n += value.length;
      const pct = Math.min(99, Math.round((got + n / 1048576) / 262.8 * 100)); if (pct !== lastPct) { lastPct = pct; postMessage({type: 'progress', pct}); } }
    const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } buf = all.buffer; got += mb;
  } else buf = await r.arrayBuffer();
  try { if (c) await c.put(BASE + path, new Response(buf.slice(0), {headers: {'content-type': 'application/octet-stream'}})); } catch (e) {}
  return buf;
}
function load() {
  if (M) return Promise.resolve(M);
  if (!loading) loading = (async () => {
    const opt = {executionProviders: ['wasm'], graphOptimizationLevel: 'all'}, s = [];
    for (const [p, mb] of FILES) s.push(await ort.InferenceSession.create(new Uint8Array(await bytes(p, mb)), opt));
    const indexer = JSON.parse(new TextDecoder().decode(await bytes('onnx/unicode_indexer.json')));
    return (M = {dp: s[0], enc: s[1], est: s[2], voc: s[3], indexer});
  })().catch(e => { loading = null; throw e; });
  return loading;
}
async function style(name) {
  if (!styles.has(name)) {
    const j = JSON.parse(new TextDecoder().decode(await bytes('voice_styles/' + name + '.json')));
    const t = k => new ort.Tensor('float32', Float32Array.from(j[k].data.flat(Infinity)), j[k].dims);
    styles.set(name, {ttl: t('style_ttl'), dp: t('style_dp')});
  }
  return styles.get(name);
}
function clean(text) {
  text = text.normalize('NFKD').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]+/gu, '');
  const rep = {'–': '-', '‑': '-', '—': '-', '_': ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'", '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ', '•': ' ', '§': ' section ', '*': ' '};
  for (const k in rep) text = text.split(k).join(rep[k]);
  text = text.replace(/[♥☆♡©\\]/g, '').split('@').join(' at ').split('e.g.,').join('for example, ').split('i.e.,').join('that is, ');
  text = text.replace(/ ([,.!?;:'])/g, '$1').replace(/"{2,}/g, '"').replace(/'{2,}/g, "'").replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'")\]}…]$/.test(text)) text += '.';
  return '<en>' + text + '</en>';
}
function gauss(n) { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = Math.sqrt(-2 * Math.log(Math.max(1e-4, Math.random()))) * Math.cos(2 * Math.PI * Math.random()); return a; }
async function speak(m, text, voice, speed, STEPS) {
  const st = await style(voice), s = clean(text), ids = [];
  for (let j = 0; j < s.length; j++) { const cp = s.codePointAt(j), v = cp < m.indexer.length ? m.indexer[cp] : -1; if (v >= 0) ids.push(v); }
  const L = ids.length, idT = new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, L]), tm = new ort.Tensor('float32', new Float32Array(L).fill(1), [1, 1, L]);
  const dur = (await m.dp.run({text_ids: idT, style_dp: st.dp, text_mask: tm})).duration.data[0] / speed;
  const emb = (await m.enc.run({text_ids: idT, style_ttl: st.ttl, text_mask: tm})).text_emb;
  const wavLen = Math.floor(dur * SR), T = Math.max(1, Math.floor((wavLen + CHUNK - 1) / CHUNK));
  const lm = new ort.Tensor('float32', new Float32Array(T).fill(1), [1, 1, T]), total = new ort.Tensor('float32', Float32Array.of(STEPS), [1]);
  let xt = gauss(DIM * T);
  for (let k = 0; k < STEPS; k++) xt = (await m.est.run({noisy_latent: new ort.Tensor('float32', xt, [1, DIM, T]), text_emb: emb, style_ttl: st.ttl, latent_mask: lm, text_mask: tm, current_step: new ort.Tensor('float32', Float32Array.of(k), [1]), total_step: total})).denoised_latent.data;
  const wav = (await m.voc.run({latent: new ort.Tensor('float32', xt, [1, DIM, T])})).wav_tts.data;
  return Float32Array.from(wav.subarray(0, Math.min(wav.length, wavLen)));
}
async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const j = queue.shift();
    try {
      const m = await load(), t0 = performance.now(), f = await speak(m, j.text, j.voice || 'F1', j.speed || 1, j.steps || 4);
      postMessage({type: 'audio', run: j.run, i: j.i, rate: SR, buf: f.buffer, ms: Math.round(performance.now() - t0)}, [f.buffer]);
    } catch (err) { queue = []; postMessage({type: 'error', run: j.run, msg: String((err && err.message) || err)}); }
  }
  busy = false;
}
onmessage = e => {
  const m = e.data;
  if (m.type === 'clear') { const list = queue.map(j => ({run: j.run, i: j.i})); queue = []; if (list.length) postMessage({type: 'dropped', list}); return; }
  if (m.type === 'gen') { queue.push(m); pump(); }
};
