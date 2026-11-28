// Lyric Prompter: on-device lyric listening (Whisper Base, word timings), run off the main thread.
// The library comes from jsDelivr and the model from Hugging Face; both are kept on the device after the first use
// (the service worker caches the library, transformers.js caches the model), so it also works offline afterwards.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

const MODEL = 'onnx-community/whisper-base_timestamped';
const WIN = 30, STEP = 26, SR = 16000;          // 30 s windows, 4 s overlap so words on a boundary aren't lost
const HALLU = ['thank you for watching', 'thanks for watching', 'subtitles by', 'subtitled by', 'please subscribe', 'amara.org', 'transcribed by'];
env.allowLocalModels = false;

let asr = null, device = '';
async function hasGPU() { try { return !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { return false; } }
async function load(progress) {
  if (asr) return asr;
  const opts = dev => ({ device: dev, progress_callback: progress,
    dtype: dev === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : { encoder_model: 'q8', decoder_model_merged: 'q8' } });
  if (await hasGPU()) {
    try { asr = await pipeline('automatic-speech-recognition', MODEL, opts('webgpu')); device = 'webgpu'; return asr; } catch { asr = null; }
  }
  asr = await pipeline('automatic-speech-recognition', MODEL, opts('wasm')); device = 'wasm';
  return asr;
}

self.onmessage = async e => {
  const { audio, language } = e.data;
  try {
    await load(p => { if (p && p.status === 'progress') postMessage({ type: 'load', file: p.file, loaded: p.loaded || 0, total: p.total || 0 }); });
    postMessage({ type: 'ready', device });
    const dur = audio.length / SR, words = [];
    const starts = []; for (let s = 0; s < Math.max(dur - 1, 0.01); s += STEP) starts.push(s);
    for (let w = 0; w < starts.length; w++) {
      const s0 = starts[w], seg = audio.subarray(Math.floor(s0 * SR), Math.min(audio.length, Math.floor((s0 + WIN) * SR)));
      const out = await asr(seg, { return_timestamps: 'word', task: 'transcribe', ...(language ? { language } : {}) });
      const lo = w === 0 ? 0 : s0 + (WIN - STEP) / 2, hi = w === starts.length - 1 ? Infinity : s0 + STEP + (WIN - STEP) / 2;
      const text = (out.text || '').toLowerCase();
      if (!HALLU.some(h => text.includes(h))) {
        for (const c of out.chunks || []) {
          const t = (c.text || '').trim(), st = s0 + (c.timestamp && c.timestamp[0] != null ? c.timestamp[0] : 0);
          if (t && st >= lo && st < hi) words.push({ t, s: st, e: s0 + (c.timestamp && c.timestamp[1] != null ? c.timestamp[1] : c.timestamp[0] + 0.3) });
        }
      }
      postMessage({ type: 'progress', frac: (w + 1) / starts.length });
    }
    words.sort((a, b) => a.s - b.s);
    postMessage({ type: 'done', words, device });
  } catch (err) {
    postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
