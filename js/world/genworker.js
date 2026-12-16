// Web Worker: computes bands of the base terrain so world generation runs on every core.
import { macroBand, detailBand } from './basegen.js';

self.onmessage = (e) => {
  const m = e.data;
  if (m.cmd === 'macro') {
    const r = macroBand(m.seed, m.MR, m.row0, m.row1);
    self.postMessage({ id: m.id, h: r.h, b: r.b }, [r.h.buffer, r.b.buffer]);
  } else if (m.cmd === 'detail') {
    const out = detailBand(m.seed, m.macro, m.MR, m.R, m.row0, m.row1);
    self.postMessage({ id: m.id, h: out }, [out.buffer]);
  }
};
