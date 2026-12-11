/**
 * Count Prop Models (Poisson & Negative Binomial NB2 Regression)
 * with Cameron-Trivedi (1990) overdispersion testing.
 *
 * Includes:
 * 1. CountPropModel: single-total count regression (kept for backwards compatibility)
 * 2. TwoSidedCountModel: models Home & Away counts separately (forEff + againstEff + home advantage)
 *    and convolves the two PMFs for exact, coherent total-count probabilities (Corners & Cards).
 */

import { BoxBound, minimizeLbfgs } from './lbfgs';
import {
  clamp,
  digamma,
  logGamma,
  negBinCdf,
  negBinPmf,
  normalCdf,
  poissonCdf,
  poissonPmf,
} from './math-utils';

export interface CountMatchInput {
  homeTeam: string;
  awayTeam: string;
  count: number | null;
  daysAgo: number;
  weightMultiplier?: number;
}

export interface TwoSidedCountMatchInput {
  homeTeam: string;
  awayTeam: string;
  homeCount: number | null;
  awayCount: number | null;
  daysAgo: number;
  weightMultiplier?: number;
}

export interface CameronTrivediResult {
  alphaHat: number;
  tStat: number;
  pValue: number;
  isOverdispersed: boolean;
}

export type CountModelType = 'POISSON' | 'NEGBIN' | 'FALLBACK_BASE_RATE';

export interface CountPropOptions {
  /** Time-decay parameter (default 0.0035). */
  xi?: number;
  /** Default fallback mean if insufficient valid observations exist. */
  fallbackMean?: number;
  /** L2 ridge penalty on team effects. */
  l2Reg?: number;
  /** Log-mean clipping bounds [minLogMu, maxLogMu]. */
  logMuBounds?: [number, number];
}

/**
 * Cameron & Trivedi (1990) auxiliary OLS test for NB2 overdispersion in a Poisson model.
 * H0: Var(Y) = mu
 * H1: Var(Y) = mu + alpha * mu^2  (alpha > 0)
 */
export function cameronTrivediTest(y: Float64Array, mu: Float64Array): CameronTrivediResult {
  const n = y.length;
  if (n < 10) {
    return { alphaHat: 0, tStat: 0, pValue: 1, isOverdispersed: false };
  }

  let num = 0;
  let denom = 0;
  const lhs = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const mui = Math.max(mu[i], 1e-6);
    const diff = y[i] - mui;
    const li = (diff * diff - y[i]) / mui;
    lhs[i] = li;
    num += li * mui;
    denom += mui * mui;
  }

  if (denom <= 0) {
    return { alphaHat: 0, tStat: 0, pValue: 1, isOverdispersed: false };
  }

  const alphaHat = num / denom;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const resid = lhs[i] - alphaHat * Math.max(mu[i], 1e-6);
    sse += resid * resid;
  }

  const s2 = sse / Math.max(n - 1, 1);
  const se = s2 > 0 ? Math.sqrt(s2 / denom) : 1.0;
  const tStat = alphaHat / Math.max(se, 1e-8);
  const pValue = 1.0 - normalCdf(tStat);
  const isOverdispersed = alphaHat > 0 && pValue < 0.05;

  return { alphaHat, tStat, pValue, isOverdispersed };
}

export class CountPropModel {
  readonly xi: number;
  readonly fallbackMean: number;
  readonly l2Reg: number;
  readonly minLogMu: number;
  readonly maxLogMu: number;

  teams: string[] = [];
  teamToIdx = new Map<string, number>();
  homeEff: Float64Array = new Float64Array(0);
  awayEff: Float64Array = new Float64Array(0);
  beta0: number;
  alphaDisp = 0.0;
  modelType: CountModelType = 'POISSON';
  matchesUsed = 0;
  isFitted = false;

  constructor(options: CountPropOptions = {}) {
    this.xi = options.xi ?? 0.0035;
    this.fallbackMean = options.fallbackMean ?? 9.5;
    this.l2Reg = options.l2Reg ?? 0.25;
    this.minLogMu = options.logMuBounds?.[0] ?? 0.2;
    this.maxLogMu = options.logMuBounds?.[1] ?? 3.5;
    this.beta0 = Math.log(this.fallbackMean);
  }

  fit(matches: CountMatchInput[]): this {
    const valid = matches.filter(
      (m) => m.count !== null && Number.isFinite(m.count) && m.count >= 0,
    );
    this.matchesUsed = valid.length;

    if (valid.length < 15) {
      if (valid.length > 0) {
        const avg = valid.reduce((acc, m) => acc + (m.count as number), 0) / valid.length;
        this.beta0 = Math.log(Math.max(0.5, avg));
      } else {
        this.beta0 = Math.log(this.fallbackMean);
      }
      this.modelType = 'FALLBACK_BASE_RATE';
      this.alphaDisp = 0;
      this.isFitted = true;
      return this;
    }

    const teamSet = new Set<string>();
    for (const m of valid) {
      teamSet.add(m.homeTeam);
      teamSet.add(m.awayTeam);
    }
    this.teams = [...teamSet].sort();
    this.teamToIdx = new Map(this.teams.map((t, i) => [t, i]));
    const numTeams = this.teams.length;

    const n = valid.length;
    const hIdx = new Int32Array(n);
    const aIdx = new Int32Array(n);
    const y = new Float64Array(n);
    const weights = new Float64Array(n);
    const logFactY = new Float64Array(n);

    let weightedSum = 0;
    let totalWeight = 0;
    for (let i = 0; i < n; i++) {
      const m = valid[i];
      hIdx[i] = this.teamToIdx.get(m.homeTeam)!;
      aIdx[i] = this.teamToIdx.get(m.awayTeam)!;
      y[i] = m.count as number;
      const w = Math.exp(-this.xi * Math.max(0, m.daysAgo)) * (m.weightMultiplier ?? 1.0);
      weights[i] = w;
      logFactY[i] = logGamma(y[i] + 1);
      weightedSum += w * y[i];
      totalWeight += w;
    }

    const initBeta0 = clamp(
      Math.log(Math.max(0.5, weightedSum / Math.max(totalWeight, 1e-6))),
      this.minLogMu,
      this.maxLogMu,
    );

    const nParamsP = 2 * numTeams;
    const initP = new Float64Array(nParamsP);
    initP[2 * numTeams - 1] = initBeta0;

    const boundsP: BoxBound[] = [];
    for (let i = 0; i < 2 * numTeams - 1; i++) {
      boundsP.push([-1.5, 1.5]);
    }
    boundsP.push([this.minLogMu, this.maxLogMu]);

    const hEffBuf = new Float64Array(numTeams);
    const gradHFull = new Float64Array(numTeams);
    const reg = this.l2Reg;
    const minLogMu = this.minLogMu;
    const maxLogMu = this.maxLogMu;

    const resP = minimizeLbfgs(
      (params) => {
        let sumH = 0;
        for (let i = 1; i < numTeams; i++) {
          hEffBuf[i] = params[i - 1];
          sumH += params[i - 1];
        }
        hEffBuf[0] = -sumH;

        const aOff = numTeams - 1;
        const beta0 = params[2 * numTeams - 1];
        const grad = new Float64Array(nParamsP);
        gradHFull.fill(0);

        let nll = 0;
        let gradBeta0 = 0;

        for (let k = 0; k < n; k++) {
          const hi = hIdx[k];
          const ai = aIdx[k];
          const eta = clamp(beta0 + hEffBuf[hi] + params[aOff + ai], minLogMu, maxLogMu);
          const mu = Math.exp(eta);
          const w = weights[k];

          nll -= w * (y[k] * eta - mu - logFactY[k]);
          const gEta = -w * (y[k] - mu);
          gradHFull[hi] += gEta;
          grad[aOff + ai] += gEta;
          gradBeta0 += gEta;
        }

        if (reg > 0) {
          let pen = 0;
          for (let i = 0; i < numTeams; i++) {
            const he = hEffBuf[i];
            const ae = params[aOff + i];
            pen += he * he + ae * ae;
            gradHFull[i] += reg * he;
            grad[aOff + i] += reg * ae;
          }
          nll += 0.5 * reg * pen;
        }

        const gH0 = gradHFull[0];
        for (let i = 1; i < numTeams; i++) {
          grad[i - 1] = gradHFull[i] - gH0;
        }
        grad[2 * numTeams - 1] = gradBeta0;

        return { value: nll, gradient: grad };
      },
      initP,
      { maxIter: 150, tolerance: 1e-6, bounds: boundsP },
    );

    const extractTeamEffs = (vec: Float64Array) => {
      this.homeEff = new Float64Array(numTeams);
      let s = 0;
      for (let i = 1; i < numTeams; i++) {
        this.homeEff[i] = vec[i - 1];
        s += vec[i - 1];
      }
      this.homeEff[0] = -s;

      this.awayEff = new Float64Array(numTeams);
      for (let i = 0; i < numTeams; i++) {
        this.awayEff[i] = vec[numTeams - 1 + i];
      }
      this.beta0 = vec[2 * numTeams - 1];
    };

    extractTeamEffs(resP.x);

    const fittedMu = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const eta = clamp(
        this.beta0 + this.homeEff[hIdx[k]] + this.awayEff[aIdx[k]],
        minLogMu,
        maxLogMu,
      );
      fittedMu[k] = Math.exp(eta);
    }

    const ct = cameronTrivediTest(y, fittedMu);

    if (ct.isOverdispersed && ct.alphaHat > 0.005) {
      const nParamsNb = nParamsP + 1;
      const initNb = new Float64Array(nParamsNb);
      initNb.set(resP.x, 0);
      initNb[nParamsNb - 1] = clamp(ct.alphaHat, 0.01, 0.5);

      const boundsNb: BoxBound[] = [...boundsP, [1e-4, 0.8]];

      const resNb = minimizeLbfgs(
        (params) => {
          let sumH = 0;
          for (let i = 1; i < numTeams; i++) {
            hEffBuf[i] = params[i - 1];
            sumH += params[i - 1];
          }
          hEffBuf[0] = -sumH;

          const aOff = numTeams - 1;
          const beta0 = params[2 * numTeams - 1];
          const alpha = Math.max(params[2 * numTeams], 1e-4);
          const r = 1.0 / alpha;
          const logGammaR = logGamma(r);
          const digammaR = digamma(r);
          const logR = Math.log(r);

          const grad = new Float64Array(nParamsNb);
          gradHFull.fill(0);

          let nll = 0;
          let gradBeta0 = 0;
          let gradAlpha = 0;

          for (let k = 0; k < n; k++) {
            const hi = hIdx[k];
            const ai = aIdx[k];
            const yk = y[k];
            const w = weights[k];
            const eta = clamp(beta0 + hEffBuf[hi] + params[aOff + ai], minLogMu, maxLogMu);
            const mu = Math.exp(eta);
            const rPlusMu = r + mu;

            const ll =
              logGamma(yk + r) -
              logGammaR -
              logFactY[k] +
              r * logR +
              yk * eta -
              (yk + r) * Math.log(rPlusMu);
            nll -= w * ll;

            const gEta = -w * ((r * (yk - mu)) / rPlusMu);
            gradHFull[hi] += gEta;
            grad[aOff + ai] += gEta;
            gradBeta0 += gEta;

            const dLdR =
              digamma(yk + r) - digammaR + Math.log(r / rPlusMu) + (mu - yk) / rPlusMu;
            gradAlpha += w * r * r * dLdR;
          }

          if (reg > 0) {
            let pen = 0;
            for (let i = 0; i < numTeams; i++) {
              const he = hEffBuf[i];
              const ae = params[aOff + i];
              pen += he * he + ae * ae;
              gradHFull[i] += reg * he;
              grad[aOff + i] += reg * ae;
            }
            nll += 0.5 * reg * pen;
          }

          const gH0 = gradHFull[0];
          for (let i = 1; i < numTeams; i++) {
            grad[i - 1] = gradHFull[i] - gH0;
          }
          grad[2 * numTeams - 1] = gradBeta0;
          grad[2 * numTeams] = gradAlpha;

          return { value: nll, gradient: grad };
        },
        initNb,
        { maxIter: 150, tolerance: 1e-6, bounds: boundsNb },
      );

      extractTeamEffs(resNb.x);
      this.alphaDisp = resNb.x[nParamsNb - 1];
      this.modelType = 'NEGBIN';
    } else {
      this.alphaDisp = 0.0;
      this.modelType = 'POISSON';
    }

    this.isFitted = true;
    return this;
  }

  predictExpected(homeTeam: string, awayTeam: string): number {
    if (!this.isFitted) {
      throw new Error('CountPropModel must be fitted before predicting.');
    }
    if (this.modelType === 'FALLBACK_BASE_RATE') {
      return Math.exp(this.beta0);
    }
    const hIdx = this.teamToIdx.get(homeTeam);
    const aIdx = this.teamToIdx.get(awayTeam);
    const he = hIdx !== undefined ? this.homeEff[hIdx] : 0;
    const ae = aIdx !== undefined ? this.awayEff[aIdx] : 0;
    const eta = clamp(this.beta0 + he + ae, this.minLogMu, this.maxLogMu);
    return Math.exp(eta);
  }

  predictOver(homeTeam: string, awayTeam: string, line: number, muOverride?: number): number {
    const mu = muOverride ?? this.predictExpected(homeTeam, awayTeam);
    const k = Math.floor(line);
    const cdf =
      this.modelType === 'NEGBIN' && this.alphaDisp > 1e-4
        ? negBinCdf(k, 1.0 / this.alphaDisp, 1.0 / (1.0 + this.alphaDisp * mu))
        : poissonCdf(k, mu);
    return clamp(1.0 - cdf, 0.0, 1.0);
  }
}

/**
 * Two-Sided Count Prop Model:
 * Models Home team's count (forEff[H] + againstEff[A] + gammaHome) and
 * Away team's count (forEff[A] + againstEff[H]) separately using Poisson/NB2,
 * then convolves both PMFs for exact total-count distributions.
 */
export class TwoSidedCountModel {
  readonly xi: number;
  readonly fallbackPerTeamMean: number;
  readonly l2Reg: number;
  readonly minLogMu: number;
  readonly maxLogMu: number;

  teams: string[] = [];
  teamToIdx = new Map<string, number>();
  forEff: Float64Array = new Float64Array(0);
  againstEff: Float64Array = new Float64Array(0);
  beta0: number;
  gammaHome = 0.1;
  alphaDisp = 0.0;
  modelType: CountModelType = 'POISSON';
  matchesUsed = 0;
  isFitted = false;

  constructor(options: CountPropOptions = {}) {
    this.xi = options.xi ?? 0.0035;
    this.fallbackPerTeamMean = (options.fallbackMean ?? 9.5) / 2;
    this.l2Reg = options.l2Reg ?? 0.25;
    this.minLogMu = options.logMuBounds?.[0] ?? -1.0;
    this.maxLogMu = options.logMuBounds?.[1] ?? 2.8;
    this.beta0 = Math.log(Math.max(0.5, this.fallbackPerTeamMean));
  }

  fit(matches: TwoSidedCountMatchInput[]): this {
    const valid = matches.filter(
      (m) =>
        m.homeCount !== null &&
        m.awayCount !== null &&
        Number.isFinite(m.homeCount) &&
        Number.isFinite(m.awayCount) &&
        m.homeCount >= 0 &&
        m.awayCount >= 0,
    );
    this.matchesUsed = valid.length;

    if (valid.length < 15) {
      if (valid.length > 0) {
        const avgHome =
          valid.reduce((acc, m) => acc + (m.homeCount as number), 0) / valid.length;
        const avgAway =
          valid.reduce((acc, m) => acc + (m.awayCount as number), 0) / valid.length;
        this.beta0 = Math.log(Math.max(0.3, avgAway));
        this.gammaHome = clamp(Math.log(Math.max(0.3, avgHome) / Math.max(0.3, avgAway)), -0.6, 0.8);
      } else {
        this.beta0 = Math.log(Math.max(0.3, this.fallbackPerTeamMean));
        this.gammaHome = 0.08;
      }
      this.modelType = 'FALLBACK_BASE_RATE';
      this.alphaDisp = 0;
      this.isFitted = true;
      return this;
    }

    const teamSet = new Set<string>();
    for (const m of valid) {
      teamSet.add(m.homeTeam);
      teamSet.add(m.awayTeam);
    }
    this.teams = [...teamSet].sort();
    this.teamToIdx = new Map(this.teams.map((t, i) => [t, i]));
    const numTeams = this.teams.length;

    // Build 2*N directed observations (actor vs opponent, isHome)
    const obsCount = valid.length * 2;
    const actorIdx = new Int32Array(obsCount);
    const oppIdx = new Int32Array(obsCount);
    const isHome = new Uint8Array(obsCount);
    const y = new Float64Array(obsCount);
    const weights = new Float64Array(obsCount);
    const logFactY = new Float64Array(obsCount);

    let awaySum = 0;
    let awayW = 0;
    let homeSum = 0;
    let homeW = 0;

    for (let i = 0; i < valid.length; i++) {
      const m = valid[i];
      const hi = this.teamToIdx.get(m.homeTeam)!;
      const ai = this.teamToIdx.get(m.awayTeam)!;
      const w = Math.exp(-this.xi * Math.max(0, m.daysAgo)) * (m.weightMultiplier ?? 1.0);
      const hc = m.homeCount as number;
      const ac = m.awayCount as number;

      const idx0 = i * 2;
      actorIdx[idx0] = hi;
      oppIdx[idx0] = ai;
      isHome[idx0] = 1;
      y[idx0] = hc;
      weights[idx0] = w;
      logFactY[idx0] = logGamma(hc + 1);
      homeSum += w * hc;
      homeW += w;

      const idx1 = idx0 + 1;
      actorIdx[idx1] = ai;
      oppIdx[idx1] = hi;
      isHome[idx1] = 0;
      y[idx1] = ac;
      weights[idx1] = w;
      logFactY[idx1] = logGamma(ac + 1);
      awaySum += w * ac;
      awayW += w;
    }

    const avgAway = Math.max(0.3, awaySum / Math.max(awayW, 1e-6));
    const avgHome = Math.max(0.3, homeSum / Math.max(homeW, 1e-6));

    // Layout: [0..T-2] forEff_1..T-1, [T-1..2T-2] againstEff_0..T-1, [2T-1] beta0, [2T] gammaHome
    const oppOffset = numTeams - 1;
    const beta0Idx = 2 * numTeams - 1;
    const gammaIdx = 2 * numTeams;
    const nParamsP = 2 * numTeams + 1;

    const initP = new Float64Array(nParamsP);
    initP[beta0Idx] = clamp(Math.log(avgAway), this.minLogMu, this.maxLogMu);
    initP[gammaIdx] = clamp(Math.log(avgHome / avgAway), -0.6, 0.8);

    const boundsP: BoxBound[] = [];
    for (let i = 0; i < 2 * numTeams - 1; i++) boundsP.push([-1.5, 1.5]);
    boundsP.push([this.minLogMu, this.maxLogMu]);
    boundsP.push([-0.6, 0.8]);

    const forBuf = new Float64Array(numTeams);
    const gradForFull = new Float64Array(numTeams);
    const reg = this.l2Reg;
    const minLogMu = this.minLogMu;
    const maxLogMu = this.maxLogMu;

    const resP = minimizeLbfgs(
      (params) => {
        let sumF = 0;
        for (let i = 1; i < numTeams; i++) {
          forBuf[i] = params[i - 1];
          sumF += params[i - 1];
        }
        forBuf[0] = -sumF;

        const beta0 = params[beta0Idx];
        const gamma = params[gammaIdx];
        const grad = new Float64Array(nParamsP);
        gradForFull.fill(0);

        let nll = 0;
        let gradBeta0 = 0;
        let gradGamma = 0;

        for (let k = 0; k < obsCount; k++) {
          const act = actorIdx[k];
          const opp = oppIdx[k];
          const homeFlag = isHome[k];
          const eta = clamp(
            beta0 + forBuf[act] + params[oppOffset + opp] + (homeFlag ? gamma : 0),
            minLogMu,
            maxLogMu,
          );
          const mu = Math.exp(eta);
          const w = weights[k];

          nll -= w * (y[k] * eta - mu - logFactY[k]);
          const gEta = -w * (y[k] - mu);
          gradForFull[act] += gEta;
          grad[oppOffset + opp] += gEta;
          gradBeta0 += gEta;
          if (homeFlag) gradGamma += gEta;
        }

        if (reg > 0) {
          let pen = 0;
          for (let i = 0; i < numTeams; i++) {
            const fe = forBuf[i];
            const ae = params[oppOffset + i];
            pen += fe * fe + ae * ae;
            gradForFull[i] += reg * fe;
            grad[oppOffset + i] += reg * ae;
          }
          nll += 0.5 * reg * pen;
        }

        const gF0 = gradForFull[0];
        for (let i = 1; i < numTeams; i++) {
          grad[i - 1] = gradForFull[i] - gF0;
        }
        grad[beta0Idx] = gradBeta0;
        grad[gammaIdx] = gradGamma;

        return { value: nll, gradient: grad };
      },
      initP,
      { maxIter: 150, tolerance: 1e-6, bounds: boundsP },
    );

    const extractParams = (vec: Float64Array) => {
      this.forEff = new Float64Array(numTeams);
      let s = 0;
      for (let i = 1; i < numTeams; i++) {
        this.forEff[i] = vec[i - 1];
        s += vec[i - 1];
      }
      this.forEff[0] = -s;

      this.againstEff = new Float64Array(numTeams);
      for (let i = 0; i < numTeams; i++) {
        this.againstEff[i] = vec[oppOffset + i];
      }
      this.beta0 = vec[beta0Idx];
      this.gammaHome = vec[gammaIdx];
    };

    extractParams(resP.x);

    // Cameron-Trivedi test on the directed counts
    const fittedMu = new Float64Array(obsCount);
    for (let k = 0; k < obsCount; k++) {
      const eta = clamp(
        this.beta0 +
          this.forEff[actorIdx[k]] +
          this.againstEff[oppIdx[k]] +
          (isHome[k] ? this.gammaHome : 0),
        minLogMu,
        maxLogMu,
      );
      fittedMu[k] = Math.exp(eta);
    }

    const ct = cameronTrivediTest(y, fittedMu);
    if (ct.isOverdispersed && ct.alphaHat > 0.005) {
      const nParamsNb = nParamsP + 1;
      const alphaIdx = nParamsP;
      const initNb = new Float64Array(nParamsNb);
      initNb.set(resP.x, 0);
      initNb[alphaIdx] = clamp(ct.alphaHat, 0.01, 0.5);

      const boundsNb: BoxBound[] = [...boundsP, [1e-4, 0.8]];

      const resNb = minimizeLbfgs(
        (params) => {
          let sumF = 0;
          for (let i = 1; i < numTeams; i++) {
            forBuf[i] = params[i - 1];
            sumF += params[i - 1];
          }
          forBuf[0] = -sumF;

          const beta0 = params[beta0Idx];
          const gamma = params[gammaIdx];
          const alpha = Math.max(params[alphaIdx], 1e-4);
          const r = 1.0 / alpha;
          const logGammaR = logGamma(r);
          const digammaR = digamma(r);
          const logR = Math.log(r);

          const grad = new Float64Array(nParamsNb);
          gradForFull.fill(0);

          let nll = 0;
          let gradBeta0 = 0;
          let gradGamma = 0;
          let gradAlpha = 0;

          for (let k = 0; k < obsCount; k++) {
            const act = actorIdx[k];
            const opp = oppIdx[k];
            const homeFlag = isHome[k];
            const yk = y[k];
            const w = weights[k];
            const eta = clamp(
              beta0 + forBuf[act] + params[oppOffset + opp] + (homeFlag ? gamma : 0),
              minLogMu,
              maxLogMu,
            );
            const mu = Math.exp(eta);
            const rPlusMu = r + mu;

            const ll =
              logGamma(yk + r) -
              logGammaR -
              logFactY[k] +
              r * logR +
              yk * eta -
              (yk + r) * Math.log(rPlusMu);
            nll -= w * ll;

            const gEta = -w * ((r * (yk - mu)) / rPlusMu);
            gradForFull[act] += gEta;
            grad[oppOffset + opp] += gEta;
            gradBeta0 += gEta;
            if (homeFlag) gradGamma += gEta;

            const dLdR =
              digamma(yk + r) - digammaR + Math.log(r / rPlusMu) + (mu - yk) / rPlusMu;
            gradAlpha += w * r * r * dLdR;
          }

          if (reg > 0) {
            let pen = 0;
            for (let i = 0; i < numTeams; i++) {
              const fe = forBuf[i];
              const ae = params[oppOffset + i];
              pen += fe * fe + ae * ae;
              gradForFull[i] += reg * fe;
              grad[oppOffset + i] += reg * ae;
            }
            nll += 0.5 * reg * pen;
          }

          const gF0 = gradForFull[0];
          for (let i = 1; i < numTeams; i++) {
            grad[i - 1] = gradForFull[i] - gF0;
          }
          grad[beta0Idx] = gradBeta0;
          grad[gammaIdx] = gradGamma;
          grad[alphaIdx] = gradAlpha;

          return { value: nll, gradient: grad };
        },
        initNb,
        { maxIter: 150, tolerance: 1e-6, bounds: boundsNb },
      );

      extractParams(resNb.x);
      this.alphaDisp = resNb.x[alphaIdx];
      this.modelType = 'NEGBIN';
    } else {
      this.alphaDisp = 0.0;
      this.modelType = 'POISSON';
    }

    this.isFitted = true;
    return this;
  }

  predictExpectedPair(
    homeTeam: string,
    awayTeam: string,
  ): { homeExpected: number; awayExpected: number; totalExpected: number } {
    if (!this.isFitted) {
      throw new Error('TwoSidedCountModel must be fitted before predicting.');
    }
    if (this.modelType === 'FALLBACK_BASE_RATE') {
      const homeExpected = Math.exp(clamp(this.beta0 + this.gammaHome, this.minLogMu, this.maxLogMu));
      const awayExpected = Math.exp(clamp(this.beta0, this.minLogMu, this.maxLogMu));
      return { homeExpected, awayExpected, totalExpected: homeExpected + awayExpected };
    }

    const hIdx = this.teamToIdx.get(homeTeam);
    const aIdx = this.teamToIdx.get(awayTeam);

    const hFor = hIdx !== undefined ? this.forEff[hIdx] : 0;
    const hAg = hIdx !== undefined ? this.againstEff[hIdx] : 0;
    const aFor = aIdx !== undefined ? this.forEff[aIdx] : 0;
    const aAg = aIdx !== undefined ? this.againstEff[aIdx] : 0;

    const homeExpected = Math.exp(
      clamp(this.beta0 + hFor + aAg + this.gammaHome, this.minLogMu, this.maxLogMu),
    );
    const awayExpected = Math.exp(
      clamp(this.beta0 + aFor + hAg, this.minLogMu, this.maxLogMu),
    );
    return { homeExpected, awayExpected, totalExpected: homeExpected + awayExpected };
  }

  /**
   * Convolves Home PMF and Away PMF to compute exact P(Total > line).
   */
  predictTotalOver(
    homeExpected: number,
    awayExpected: number,
    line: number,
  ): number {
    const kMax = Math.floor(line);
    if (kMax < 0) return 1.0;

    const pmfFor = (mu: number, maxK: number): Float64Array => {
      const arr = new Float64Array(maxK + 1);
      const useNb = this.modelType === 'NEGBIN' && this.alphaDisp > 1e-4;
      const r = useNb ? 1.0 / this.alphaDisp : 0;
      const p = useNb ? 1.0 / (1.0 + this.alphaDisp * mu) : 0;
      for (let k = 0; k <= maxK; k++) {
        arr[k] = useNb ? negBinPmf(k, r, p) : poissonPmf(k, mu);
      }
      return arr;
    };

    const pmfH = pmfFor(homeExpected, kMax);
    const pmfA = pmfFor(awayExpected, kMax);

    let cdfTotal = 0;
    for (let h = 0; h <= kMax; h++) {
      for (let a = 0; a <= kMax - h; a++) {
        cdfTotal += pmfH[h] * pmfA[a];
      }
    }

    return clamp(1.0 - cdfTotal, 0.0, 1.0);
  }
}
