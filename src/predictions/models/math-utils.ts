/**
 * Numerically stable probability distributions & special functions
 * used by Dixon-Coles and Poisson / Negative Binomial (NB2) count models.
 */

const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** Natural logarithm of the Gamma function using the Lanczos approximation. */
export function logGamma(z: number): number {
  if (z <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i] / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Digamma function psi(z) = d/dz ln(Gamma(z))
 * using recurrence shift + asymptotic expansion (accurate to ~1e-12 for z > 0).
 */
export function digamma(z: number): number {
  if (z <= 0) {
    return Number.NaN;
  }
  let result = 0;
  let x = z;
  while (x < 7) {
    result -= 1 / x;
    x += 1;
  }
  const inv = 1 / x;
  const inv2 = inv * inv;
  result +=
    Math.log(x) -
    0.5 * inv -
    inv2 * (1 / 12 - inv2 * (1 / 120 - inv2 * (1 / 252 - inv2 / 240)));
  return result;
}

/** Poisson probability mass function P(X = k | lambda). */
export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.exp(k * Math.log(lambda) - lambda - logGamma(k + 1));
}

/** Poisson cumulative distribution function P(X <= k | lambda). */
export function poissonCdf(k: number, lambda: number): number {
  const maxK = Math.floor(k);
  if (maxK < 0) return 0;
  if (lambda <= 0) return 1;
  let sum = 0;
  for (let j = 0; j <= maxK; j++) {
    sum += poissonPmf(j, lambda);
  }
  return Math.max(0, Math.min(1, sum));
}

/**
 * Negative Binomial PMF in (r, p) parameterization:
 *   P(X = k) = C(k + r - 1, k) * p^r * (1 - p)^k
 * For NB2 with mean mu and dispersion alpha > 0:
 *   r = 1 / alpha,  p = r / (r + mu) = 1 / (1 + alpha * mu)
 */
export function negBinPmf(k: number, r: number, p: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  const safeP = Math.max(1e-12, Math.min(1 - 1e-12, p));
  const logP =
    logGamma(k + r) -
    logGamma(r) -
    logGamma(k + 1) +
    r * Math.log(safeP) +
    k * Math.log(1 - safeP);
  return Math.exp(logP);
}

/** Negative Binomial CDF P(X <= k | r, p). */
export function negBinCdf(k: number, r: number, p: number): number {
  const maxK = Math.floor(k);
  if (maxK < 0) return 0;
  let sum = 0;
  for (let j = 0; j <= maxK; j++) {
    sum += negBinPmf(j, r, p);
  }
  return Math.max(0, Math.min(1, sum));
}

/** Standard normal CDF Phi(z) via Abramowitz & Stegun erf approximation. */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}
