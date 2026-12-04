export function mean(values: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];

  return values.length ? sum / values.length : 0;
}

export function deviation(values: ArrayLike<number>): number {
  const m = mean(values);
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += (values[i] - m) ** 2;

  return values.length ? Math.sqrt(sum / values.length) : 0;
}

export function kurtosis(values: ArrayLike<number>): number {
  const m = mean(values);
  let second = 0;
  let fourth = 0;

  for (let i = 0; i < values.length; i++) {
    const d = (values[i] - m) ** 2;
    second += d;
    fourth += d * d;
  }

  return second > 0 ? (fourth * values.length) / (second * second) - 3 : 0;
}

export const heaviness = (values: ArrayLike<number>): number =>
  Math.log1p(Math.max(0, kurtosis(values)));

export function quantile(values: ArrayLike<number>, q: number): number {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length === 0) return 0;

  const at = q * (sorted.length - 1);
  const low = Math.floor(at);
  const high = Math.min(sorted.length - 1, low + 1);

  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

export const median = (values: ArrayLike<number>): number => quantile(values, 0.5);

export function spread(values: ArrayLike<number>): number {
  const m = median(values);

  return 1.4826 * median(Float64Array.from(values, (v) => Math.abs(v - m)));
}

export function correlation(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;

  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }

  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

function ranks(values: ArrayLike<number>): Float64Array {
  const order = Array.from({ length: values.length }, (_, i) => i).sort(
    (i, j) => values[i] - values[j],
  );
  const out = new Float64Array(values.length);
  order.forEach((index, rank) => (out[index] = rank));

  return out;
}

export const rankCorrelation = (a: ArrayLike<number>, b: ArrayLike<number>): number =>
  correlation(ranks(a), ranks(b));
