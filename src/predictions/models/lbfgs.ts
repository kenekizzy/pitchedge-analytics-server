/**
 * Lightweight Projected L-BFGS minimizer with box constraints and Armijo backtracking.
 * Designed for fast real-time MLE fitting (Dixon-Coles, Poisson GLM, NB2) in pure TypeScript.
 */

export type BoxBound = [min: number | null, max: number | null];

export interface ObjectiveResult {
  value: number;
  gradient: Float64Array;
}

export interface LbfgsOptions {
  maxIter?: number;
  tolerance?: number;
  memory?: number;
  bounds?: BoxBound[];
}

export interface LbfgsResult {
  x: Float64Array;
  value: number;
  iterations: number;
  converged: boolean;
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

function projectInPlace(x: Float64Array, bounds?: BoxBound[]): void {
  if (!bounds) return;
  for (let i = 0; i < x.length; i++) {
    const [lo, hi] = bounds[i];
    if (lo !== null && x[i] < lo) x[i] = lo;
    if (hi !== null && x[i] > hi) x[i] = hi;
  }
}

function projectedGradient(
  x: Float64Array,
  g: Float64Array,
  bounds?: BoxBound[],
): { pg: Float64Array; infNorm: number } {
  const n = x.length;
  const pg = new Float64Array(n);
  let infNorm = 0;
  for (let i = 0; i < n; i++) {
    let gi = g[i];
    if (bounds) {
      const [lo, hi] = bounds[i];
      if (lo !== null && x[i] <= lo + 1e-12 && gi > 0) gi = 0;
      if (hi !== null && x[i] >= hi - 1e-12 && gi < 0) gi = 0;
    }
    pg[i] = gi;
    const abs = Math.abs(gi);
    if (abs > infNorm) infNorm = abs;
  }
  return { pg, infNorm };
}

export function minimizeLbfgs(
  objective: (x: Float64Array) => ObjectiveResult,
  initialX: Float64Array,
  options: LbfgsOptions = {},
): LbfgsResult {
  const maxIter = options.maxIter ?? 200;
  const tolerance = options.tolerance ?? 1e-6;
  const memory = options.memory ?? 10;
  const bounds = options.bounds;
  const n = initialX.length;

  const x = new Float64Array(initialX);
  projectInPlace(x, bounds);

  let current = objective(x);
  let value = current.value;
  let grad = current.gradient;

  const sHistory: Float64Array[] = [];
  const yHistory: Float64Array[] = [];
  const rhoHistory: number[] = [];

  const q = new Float64Array(n);
  const d = new Float64Array(n);
  const trialX = new Float64Array(n);

  let converged = false;
  let iter = 0;

  for (iter = 0; iter < maxIter; iter++) {
    const { pg, infNorm } = projectedGradient(x, grad, bounds);
    if (infNorm < tolerance) {
      converged = true;
      break;
    }

    // Two-loop L-BFGS recursion on projected gradient
    q.set(pg);
    const m = sHistory.length;
    const alphas = new Float64Array(m);

    for (let i = m - 1; i >= 0; i--) {
      const a = rhoHistory[i] * dot(sHistory[i], q);
      alphas[i] = a;
      const yi = yHistory[i];
      for (let j = 0; j < n; j++) {
        q[j] -= a * yi[j];
      }
    }

    // Initial Hessian scaling
    let gamma = 1.0;
    if (m > 0) {
      const sLast = sHistory[m - 1];
      const yLast = yHistory[m - 1];
      const yy = dot(yLast, yLast);
      if (yy > 1e-20) {
        gamma = dot(sLast, yLast) / yy;
      }
    }

    for (let j = 0; j < n; j++) {
      d[j] = -gamma * q[j];
    }

    for (let i = 0; i < m; i++) {
      const beta = rhoHistory[i] * dot(yHistory[i], d);
      const diff = alphas[i] - beta;
      const si = sHistory[i];
      for (let j = 0; j < n; j++) {
        d[j] += si[j] * diff;
      }
    }

    // Respect active bounds on the search direction
    if (bounds) {
      for (let j = 0; j < n; j++) {
        const [lo, hi] = bounds[j];
        if (lo !== null && x[j] <= lo + 1e-12 && d[j] < 0) d[j] = 0;
        if (hi !== null && x[j] >= hi - 1e-12 && d[j] > 0) d[j] = 0;
      }
    }

    // Fall back to projected steepest descent if not a descent direction
    let dirDeriv = dot(grad, d);
    if (!Number.isFinite(dirDeriv) || dirDeriv >= 0) {
      for (let j = 0; j < n; j++) {
        d[j] = -pg[j];
      }
      sHistory.length = 0;
      yHistory.length = 0;
      rhoHistory.length = 0;
      dirDeriv = dot(grad, d);
      if (dirDeriv >= 0) {
        converged = true;
        break;
      }
    }

    // Projected Armijo backtracking line search
    let step = 1.0;
    let accepted = false;
    let nextObj: ObjectiveResult = current;

    for (let ls = 0; ls < 30; ls++) {
      for (let j = 0; j < n; j++) {
        trialX[j] = x[j] + step * d[j];
      }
      projectInPlace(trialX, bounds);

      let expectedDecrease = 0;
      for (let j = 0; j < n; j++) {
        expectedDecrease += grad[j] * (trialX[j] - x[j]);
      }

      if (expectedDecrease >= 0) {
        step *= 0.5;
        continue;
      }

      nextObj = objective(trialX);
      if (Number.isFinite(nextObj.value) && nextObj.value <= value + 1e-4 * expectedDecrease) {
        accepted = true;
        break;
      }
      step *= 0.5;
    }

    if (!accepted) {
      // Try one more steepest-descent step before stopping
      if (sHistory.length > 0) {
        sHistory.length = 0;
        yHistory.length = 0;
        rhoHistory.length = 0;
        continue;
      }
      break;
    }

    const s = new Float64Array(n);
    const y = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      s[j] = trialX[j] - x[j];
      y[j] = nextObj.gradient[j] - grad[j];
    }

    const sy = dot(s, y);
    const ss = dot(s, s);
    const yy = dot(y, y);
    if (sy > 1e-12 * Math.sqrt(ss * yy)) {
      if (sHistory.length >= memory) {
        sHistory.shift();
        yHistory.shift();
        rhoHistory.shift();
      }
      sHistory.push(s);
      yHistory.push(y);
      rhoHistory.push(1.0 / sy);
    }

    const prevValue = value;
    x.set(trialX);
    current = nextObj;
    value = nextObj.value;
    grad = nextObj.gradient;

    if (Math.abs(prevValue - value) <= 1e-11 * Math.max(1.0, Math.abs(value))) {
      converged = true;
      break;
    }
  }

  return { x, value, iterations: iter, converged };
}
