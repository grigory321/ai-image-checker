import type { Pixels } from '../src/core/types';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function photoLike(w: number, h: number, seed = 1, noise = 3): Pixels {
  const r = rng(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  const ph = Array.from({ length: 9 }, () => r() * 6.28);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v =
          128 +
          50 * Math.sin(x / 37 + ph[c]) +
          40 * Math.cos(y / 53 + ph[c + 3]) +
          20 * Math.sin((x + y) / 19 + ph[c + 6]);
        data[i + c] = v + (r() - 0.5) * 2 * noise;
      }
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

export const enc = (s: string) => new TextEncoder().encode(s);

export function cat(...parts: (Uint8Array | number[])[]): Uint8Array {
  const arrs = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrs.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of arrs) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
export const be16 = (n: number) => [(n >>> 8) & 255, n & 255];

export function pngChunk(type: string, body: Uint8Array): Uint8Array {
  return cat(be32(body.length), enc(type), body, [0, 0, 0, 0]);
}

export function png(chunks: Uint8Array[], w = 64, h = 64): Uint8Array {
  return cat(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk('IHDR', cat(be32(w), be32(h), [8, 6, 0, 0, 0])),
    ...chunks,
    pngChunk('IEND', new Uint8Array(0)),
  );
}

export function cbor(v: unknown): Uint8Array {
  const head = (major: number, n: number) =>
    n < 24
      ? [(major << 5) | n]
      : n < 256
        ? [(major << 5) | 24, n]
        : [(major << 5) | 25, ...be16(n)];
  if (typeof v === 'string') {
    const b = enc(v);
    return cat(head(3, b.length), b);
  }
  if (typeof v === 'number') return Uint8Array.from(head(0, v));
  if (Array.isArray(v)) return cat(head(4, v.length), ...v.map(cbor));
  const entries = Object.entries(v as object);
  return cat(head(5, entries.length), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)]));
}

export function box(type: string, body: Uint8Array): Uint8Array {
  return cat(be32(body.length + 8), enc(type), body);
}

export function jumb(label: string, ...children: Uint8Array[]): Uint8Array {
  const jumd = box('jumd', cat(new Uint8Array(16), [3], enc(label), [0]));
  return box('jumb', cat(jumd, ...children));
}

export function fakeC2pa(
  sourceType: string,
  generator = 'ChatGPT',
  agent = 'GPT-4o',
  signer = 'OpenAI',
): Uint8Array {
  const actions = jumb(
    'c2pa.actions.v2',
    box(
      'cbor',
      cbor({
        actions: [
          {
            action: 'c2pa.created',
            softwareAgent: { name: agent },
            digitalSourceType: `http://cv.iptc.org/newscodes/digitalsourcetype/${sourceType}`,
          },
        ],
      }),
    ),
  );
  const claim = jumb(
    'c2pa.claim.v2',
    box('cbor', cbor({ claim_generator_info: { name: generator, version: '1.0' } })),
  );
  const sig = jumb('c2pa.signature', box('cbor', cbor([`....${signer}....`])));
  return jumb('c2pa', jumb('urn:c2pa:1234', jumb('c2pa.assertions', actions), claim, sig));
}
