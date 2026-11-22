export function fft1d(
  re: Float64Array,
  im: Float64Array,
  off: number,
  n: number,
  stride: number,
): void {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const a = off + i * stride;
      const b = off + j * stride;
      const tr = re[a];
      re[a] = re[b];
      re[b] = tr;
      const ti = im[a];
      im[a] = im[b];
      im[b] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = off + (i + k) * stride;
        const b = off + (i + k + half) * stride;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

export class FftLine {
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(readonly n: number) {
    this.rev = new Uint32Array(n);
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      this.rev[i] = j;
    }
    this.cos = new Float64Array(n >> 1);
    this.sin = new Float64Array(n >> 1);
    for (let k = 0; k < n >> 1; k++) {
      this.cos[k] = Math.cos((2 * Math.PI * k) / n);
      this.sin[k] = -Math.sin((2 * Math.PI * k) / n);
    }
  }

  transform(re: Float64Array, im: Float64Array, off: number): void {
    const { n, rev, cos, sin } = this;
    for (let i = 1; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        const a = off + i;
        const b = off + j;
        const xr = re[a];
        re[a] = re[b];
        re[b] = xr;
        const xi = im[a];
        im[a] = im[b];
        im[b] = xi;
      }
    }
    const end = off + n;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = off; i < end; i += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const wr = cos[t];
          const wi = sin[t];
          const a = i + k;
          const b = a + half;
          const br = re[b];
          const bi = im[b];
          const xr = br * wr - bi * wi;
          const xi = br * wi + bi * wr;
          const ar = re[a];
          const ai = im[a];
          re[b] = ar - xr;
          im[b] = ai - xi;
          re[a] = ar + xr;
          im[a] = ai + xi;
        }
      }
    }
  }
}

const lines = new Map<number, FftLine>();
const lineOf = (n: number): FftLine => {
  let l = lines.get(n);
  if (!l) {
    l = new FftLine(n);
    lines.set(n, l);
  }
  return l;
};

export function fft2dRect(
  re: Float64Array,
  im: Float64Array,
  nx: number,
  ny: number,
  rows = ny,
): void {
  const lx = lineOf(nx);
  for (let y = 0; y < rows; y++) lx.transform(re, im, y * nx);
  const ly = lineOf(ny);
  const tr = new Float64Array(ny);
  const ti = new Float64Array(ny);
  for (let x = 0; x < nx; x++) {
    for (let y = 0, i = x; y < ny; y++, i += nx) {
      tr[y] = re[i];
      ti[y] = im[i];
    }
    ly.transform(tr, ti, 0);
    for (let y = 0, i = x; y < ny; y++, i += nx) {
      re[i] = tr[y];
      im[i] = ti[y];
    }
  }
}

export function powerSpectrum(img: Float64Array, n: number): Float64Array {
  const re = Float64Array.from(img);
  const im = new Float64Array(n * n);
  fft2dRect(re, im, n, n);
  for (let i = 0; i < re.length; i++) re[i] = re[i] * re[i] + im[i] * im[i];
  return re;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
