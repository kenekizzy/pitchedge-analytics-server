/**
 * Time-Decayed Dixon-Coles Bivariate Poisson Model with:
 * - Continuous pseudo-goal support (blending actual goals with xG or shot/SOT xG proxy)
 * - Regularized team-specific home-advantage offsets (homeBonus)
 * - Exact analytical gradients for fast real-time L-BFGS optimization
 *
 * Reference: Dixon, M. J., & Coles, S. G. (1997). Modelling Association Football Scores
 * and Inefficiencies in the Football Betting Market. Applied Statistics, 46(2), 265-280.
 */

import { BoxBound, minimizeLbfgs } from './lbfgs';
import { clamp, logGamma, poissonPmf } from './math-utils';

export interface DixonColesMatchInput {
  homeTeam: string;
  awayTeam: string;
  /** Actual integer regulation goals (used for Dixon-Coles low-score tau correlation). */
  homeGoals: number;
  awayGoals: number;
  /** Optional continuous pseudo-goals (e.g. goals blended with xG / shot proxy). */
  effHomeGoals?: number;
  effAwayGoals?: number;
  daysAgo: number;
  weightMultiplier?: number;
}

export interface DixonColesOptions {
  /** Time-decay parameter (default 0.0035 => ~200-day half-life). */
  xi?: number;
  /** Maximum goals per team for the bivariate scoreline grid. */
  maxGoals?: number;
  /** L2 ridge penalty on team attack/defense parameters. */
  l2Reg?: number;
  /** Strong L2 penalty on team-specific home-advantage offsets (shrinks toward global gamma). */
  homeBonusReg?: number;
  /** Maximum L-BFGS iterations. */
  maxIter?: number;
}

/**
 * Compute continuous pseudo-goals blending actual goals with xG (if available)
 * or a shot/SOT xG proxy to reduce Poisson finishing noise.
 */
export function computeBlendedGoalTarget(params: {
  goals: number;
  xg: number | null;
  shots: number | null;
  sot: number | null;
}): { effectiveGoals: number; usedXg: boolean; usedShotProxy: boolean } {
  const { goals, xg, shots, sot } = params;

  if (xg !== null && Number.isFinite(xg) && xg >= 0) {
    // 45% actual goals + 55% xG
    return {
      effectiveGoals: Math.max(0, 0.45 * goals + 0.55 * xg),
      usedXg: true,
      usedShotProxy: false,
    };
  }

  if (sot !== null && Number.isFinite(sot) && sot >= 0) {
    const offTarget =
      shots !== null && Number.isFinite(shots) ? Math.max(0, shots - sot) : sot * 1.5;
    // Calibrated European league shot-conversion proxy (~0.27/SOT + 0.04/off-target)
    const xgProxy = clamp(0.27 * sot + 0.04 * offTarget, 0, 5.5);
    return {
      effectiveGoals: Math.max(0, 0.65 * goals + 0.35 * xgProxy),
      usedXg: false,
      usedShotProxy: true,
    };
  }

  return { effectiveGoals: goals, usedXg: false, usedShotProxy: false };
}

export function rhoCorrection(
  x: number,
  y: number,
  lambda: number,
  mu: number,
  rho: number,
): number {
  let val = 1.0;
  if (x === 0 && y === 0) {
    val = 1.0 - lambda * mu * rho;
  } else if (x === 0 && y === 1) {
    val = 1.0 + lambda * rho;
  } else if (x === 1 && y === 0) {
    val = 1.0 + mu * rho;
  } else if (x === 1 && y === 1) {
    val = 1.0 - rho;
  }
  return Math.max(val, 1e-6);
}

export class DixonColesModel {
  readonly xi: number;
  readonly maxGoals: number;
  readonly l2Reg: number;
  readonly homeBonusReg: number;
  readonly maxIter: number;

  teams: string[] = [];
  teamToIdx = new Map<string, number>();
  alpha: Float64Array = new Float64Array(0);
  beta: Float64Array = new Float64Array(0);
  homeBonus: Float64Array = new Float64Array(0);
  mu0 = 0.0;
  gamma = 0.25;
  rho = -0.05;
  isFitted = false;

  constructor(options: DixonColesOptions = {}) {
    this.xi = options.xi ?? 0.0035;
    this.maxGoals = options.maxGoals ?? 10;
    this.l2Reg = options.l2Reg ?? 0.15;
    this.homeBonusReg = options.homeBonusReg ?? 2.0;
    this.maxIter = options.maxIter ?? 200;
  }

  fit(matches: DixonColesMatchInput[]): this {
    if (matches.length === 0) {
      throw new Error('Cannot fit DixonColesModel on empty match history.');
    }

    const teamSet = new Set<string>();
    for (const m of matches) {
      teamSet.add(m.homeTeam);
      teamSet.add(m.awayTeam);
    }
    this.teams = [...teamSet].sort();
    this.teamToIdx = new Map(this.teams.map((t, i) => [t, i]));
    const numTeams = this.teams.length;

    const n = matches.length;
    const hIdx = new Int32Array(n);
    const aIdx = new Int32Array(n);
    const hGoalsInt = new Int32Array(n);
    const aGoalsInt = new Int32Array(n);
    const hGoalsEff = new Float64Array(n);
    const aGoalsEff = new Float64Array(n);
    const weights = new Float64Array(n);
    const logFactSum = new Float64Array(n);

    let weightedAwayGoals = 0;
    let totalWeight = 0;

    for (let i = 0; i < n; i++) {
      const m = matches[i];
      hIdx[i] = this.teamToIdx.get(m.homeTeam)!;
      aIdx[i] = this.teamToIdx.get(m.awayTeam)!;
      hGoalsInt[i] = m.homeGoals;
      aGoalsInt[i] = m.awayGoals;
      const eh = m.effHomeGoals ?? m.homeGoals;
      const ea = m.effAwayGoals ?? m.awayGoals;
      hGoalsEff[i] = eh;
      aGoalsEff[i] = ea;
      const w = Math.exp(-this.xi * Math.max(0, m.daysAgo)) * (m.weightMultiplier ?? 1.0);
      weights[i] = w;
      logFactSum[i] = logGamma(eh + 1) + logGamma(ea + 1);
      weightedAwayGoals += w * ea;
      totalWeight += w;
    }

    const avgAway = Math.max(0.2, weightedAwayGoals / Math.max(totalWeight, 1e-6));
    const initMu0 = Math.log(avgAway);

    // Parameter vector layout:
    // [0 .. T-2]         : alpha_1 .. alpha_{T-1}  (alpha_0 = -sum(alpha_rest))
    // [T-1 .. 2T-2]      : beta_0 .. beta_{T-1}
    // [2T-1 .. 3T-2]     : homeBonus_0 .. homeBonus_{T-1}
    // [3T-1]             : mu0 (global baseline log-goals)
    // [3T]               : gamma (global home advantage)
    // [3T+1]             : rho (low-score correlation)
    const betaOffset = numTeams - 1;
    const hbOffset = 2 * numTeams - 1;
    const mu0Idx = 3 * numTeams - 1;
    const gammaIdx = 3 * numTeams;
    const rhoIdx = 3 * numTeams + 1;
    const numParams = 3 * numTeams + 2;

    const initParams = new Float64Array(numParams);
    initParams[mu0Idx] = initMu0;
    initParams[gammaIdx] = 0.25;
    initParams[rhoIdx] = -0.05;

    const bounds: BoxBound[] = [];
    for (let i = 0; i < 2 * numTeams - 1; i++) {
      bounds.push([-3.0, 3.0]);
    }
    for (let i = 0; i < numTeams; i++) {
      bounds.push([-0.35, 0.35]); // team-specific home advantage offset
    }
    bounds.push([-2.5, 2.0]); // mu0
    bounds.push([0.0, 1.0]); // gamma
    bounds.push([-0.2, 0.2]); // rho

    const alphas = new Float64Array(numTeams);
    const gradAlphaFull = new Float64Array(numTeams);
    const reg = this.l2Reg;
    const hbReg = this.homeBonusReg;

    const result = minimizeLbfgs(
      (params) => {
        let sumAlphaRest = 0;
        for (let i = 1; i < numTeams; i++) {
          const a = params[i - 1];
          alphas[i] = a;
          sumAlphaRest += a;
        }
        alphas[0] = -sumAlphaRest;

        const mu0 = params[mu0Idx];
        const gamma = params[gammaIdx];
        const rho = params[rhoIdx];

        const grad = new Float64Array(numParams);
        gradAlphaFull.fill(0);

        let nll = 0;
        let gradMu0 = 0;
        let gradGamma = 0;
        let gradRho = 0;

        for (let k = 0; k < n; k++) {
          const hi = hIdx[k];
          const ai = aIdx[k];
          const xInt = hGoalsInt[k];
          const yInt = aGoalsInt[k];
          const x = hGoalsEff[k];
          const y = aGoalsEff[k];
          const w = weights[k];

          const logLam = clamp(
            mu0 + alphas[hi] - params[betaOffset + ai] + gamma + params[hbOffset + hi],
            -4.0,
            3.0,
          );
          const logMu = clamp(mu0 + alphas[ai] - params[betaOffset + hi], -4.0, 3.0);
          const lam = Math.exp(logLam);
          const mu = Math.exp(logMu);

          let rawTau = 1.0;
          let dTauDLam = 0.0;
          let dTauDMu = 0.0;
          let dTauDRho = 0.0;

          if (xInt === 0 && yInt === 0) {
            rawTau = 1.0 - lam * mu * rho;
            dTauDLam = -mu * rho;
            dTauDMu = -lam * rho;
            dTauDRho = -lam * mu;
          } else if (xInt === 0 && yInt === 1) {
            rawTau = 1.0 + lam * rho;
            dTauDLam = rho;
            dTauDRho = lam;
          } else if (xInt === 1 && yInt === 0) {
            rawTau = 1.0 + mu * rho;
            dTauDMu = rho;
            dTauDRho = mu;
          } else if (xInt === 1 && yInt === 1) {
            rawTau = 1.0 - rho;
            dTauDRho = -1.0;
          }

          const tau = Math.max(rawTau, 1e-6);
          const tauActive = rawTau > 1e-6;

          const logProb = Math.log(tau) + x * logLam - lam + y * logMu - mu - logFactSum[k];
          nll -= w * logProb;

          const dLogTauDLogLam = tauActive ? (lam / tau) * dTauDLam : 0.0;
          const dLogTauDLogMu = tauActive ? (mu / tau) * dTauDMu : 0.0;
          const dLogTauDRho = tauActive ? dTauDRho / tau : 0.0;

          const gLogLam = -w * (x - lam + dLogTauDLogLam);
          const gLogMu = -w * (y - mu + dLogTauDLogMu);

          gradAlphaFull[hi] += gLogLam;
          gradAlphaFull[ai] += gLogMu;
          grad[betaOffset + ai] -= gLogLam;
          grad[betaOffset + hi] -= gLogMu;
          grad[hbOffset + hi] += gLogLam;
          gradMu0 += gLogLam + gLogMu;
          gradGamma += gLogLam;
          gradRho -= w * dLogTauDRho;
        }

        // L2 regularization on alpha, beta, and team-specific homeBonus
        let pen = 0;
        for (let i = 0; i < numTeams; i++) {
          const a = alphas[i];
          const b = params[betaOffset + i];
          const hb = params[hbOffset + i];
          if (reg > 0) {
            pen += reg * (a * a + b * b);
            gradAlphaFull[i] += reg * a;
            grad[betaOffset + i] += reg * b;
          }
          if (hbReg > 0) {
            pen += hbReg * hb * hb;
            grad[hbOffset + i] += hbReg * hb;
          }
        }
        nll += 0.5 * pen;

        // Chain rule for alpha_0 = -sum(alpha_1..alpha_{T-1})
        const gA0 = gradAlphaFull[0];
        for (let i = 1; i < numTeams; i++) {
          grad[i - 1] = gradAlphaFull[i] - gA0;
        }
        grad[mu0Idx] = gradMu0;
        grad[gammaIdx] = gradGamma;
        grad[rhoIdx] = gradRho;

        return { value: nll, gradient: grad };
      },
      initParams,
      { maxIter: this.maxIter, tolerance: 1e-6, bounds },
    );

    this.alpha = new Float64Array(numTeams);
    let sumRest = 0;
    for (let i = 1; i < numTeams; i++) {
      this.alpha[i] = result.x[i - 1];
      sumRest += this.alpha[i];
    }
    this.alpha[0] = -sumRest;

    this.beta = new Float64Array(numTeams);
    this.homeBonus = new Float64Array(numTeams);
    for (let i = 0; i < numTeams; i++) {
      this.beta[i] = result.x[betaOffset + i];
      this.homeBonus[i] = result.x[hbOffset + i];
    }

    this.mu0 = result.x[mu0Idx];
    this.gamma = result.x[gammaIdx];
    this.rho = result.x[rhoIdx];
    this.isFitted = true;

    return this;
  }

  predictExpectedGoals(homeTeam: string, awayTeam: string): { lambda: number; mu: number } {
    if (!this.isFitted) {
      throw new Error('DixonColesModel must be fitted before predicting.');
    }
    const hIdx = this.teamToIdx.get(homeTeam);
    const aIdx = this.teamToIdx.get(awayTeam);

    const hAlpha = hIdx !== undefined ? this.alpha[hIdx] : 0;
    const hBeta = hIdx !== undefined ? this.beta[hIdx] : 0;
    const hHomeBonus = hIdx !== undefined ? this.homeBonus[hIdx] : 0;
    const aAlpha = aIdx !== undefined ? this.alpha[aIdx] : 0;
    const aBeta = aIdx !== undefined ? this.beta[aIdx] : 0;

    const lambda = Math.exp(clamp(this.mu0 + hAlpha - aBeta + this.gamma + hHomeBonus, -3.5, 2.5));
    const mu = Math.exp(clamp(this.mu0 + aAlpha - hBeta, -3.5, 2.5));
    return { lambda, mu };
  }

  /**
   * Generate a normalized (maxGoals + 1) x (maxGoals + 1) bivariate scoreline probability matrix.
   */
  predictScoreMatrix(homeTeam: string, awayTeam: string): number[][] {
    const { lambda, mu } = this.predictExpectedGoals(homeTeam, awayTeam);
    return buildDixonColesMatrix(lambda, mu, this.rho, this.maxGoals);
  }
}

export function buildDixonColesMatrix(
  lambda: number,
  mu: number,
  rho: number,
  maxGoals = 10,
): number[][] {
  const size = maxGoals + 1;
  const pHome = new Float64Array(size);
  const pAway = new Float64Array(size);
  for (let g = 0; g < size; g++) {
    pHome[g] = poissonPmf(g, lambda);
    pAway[g] = poissonPmf(g, mu);
  }

  const matrix: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  let total = 0;

  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      const tau = rhoCorrection(x, y, lambda, mu, rho);
      const prob = tau * pHome[x] * pAway[y];
      matrix[x][y] = prob;
      total += prob;
    }
  }

  if (total > 0) {
    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        matrix[x][y] /= total;
      }
    }
  }

  return matrix;
}
