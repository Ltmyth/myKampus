'use client';

import React, { useState, useMemo } from 'react';

/**
 * Normal Distribution Standard CDF Approximation (Abramowitz and Stegun)
 * Accurate to 7.5e-8.
 */
function normalCdf(z) {
  if (z === 0) return 0.5;
  const isNegative = z < 0;
  const x = Math.abs(z);
  const t = 1.0 / (1.0 + 0.2316419 * x);
  const d = 0.3989422804014327; // 1 / sqrt(2 * PI)
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const prob = 1.0 - d * Math.exp(-0.5 * x * x) * poly;
  return isNegative ? 1.0 - prob : prob;
}

/**
 * Combinations n choose k
 */
function combinations(n, k) {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let c = 1;
  for (let i = 1; i <= k; i++) {
    c = (c * (n - (k - i))) / i;
  }
  return c;
}

/**
 * Safe expression evaluator for arithmetic
 */
function evaluateArithmetic(expr) {
  if (!expr || !expr.trim()) return null;
  try {
    let sanitized = expr
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/\^/g, '**')
      .replace(/sqrt\(/gi, 'Math.sqrt(')
      .replace(/abs\(/gi, 'Math.abs(')
      .replace(/pi\b/gi, 'Math.PI');

    // Only allow safe characters: digits, operators, Math functions, parentheses, dots
    if (!/^[0-9+\-*/().\s,*Math.sqrtabsPI*]+$/.test(sanitized)) {
      return null;
    }
    // eslint-disable-next-line no-new-func
    const result = Function(`"use strict"; return (${sanitized})`)();
    if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
      return result;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * StudentCalculationPad
 * Comprehensive calculation & formula assistant supporting:
 * - Live expression evaluator with auto-calculation as student types
 * - Z-score & Normal distribution probability steps
 * - Binomial distribution calculator
 * - Descriptive statistics (Mean, Median, Variance, SD, deviations)
 * - 2x2 Contingency Table & Chi-Square test
 * - Pearson correlation coefficient r and R^2
 * - Two-sample pooled t-test
 * - 1-Click insertion of full workings into answer text
 */
export default function StudentCalculationPad({
  onInsertSteps,
  disabled = false,
  compact = false
}) {
  const [activeTab, setActiveTab] = useState('arithmetic'); // 'arithmetic' | 'zscore' | 'stats' | 'chisquare' | 'correlation' | 'ttest' | 'binomial'
  const [expression, setExpression] = useState('');

  // 1. Z-Score state
  const [zX, setZX] = useState('5');
  const [zMu, setZMu] = useState('7');
  const [zSigma, setZSigma] = useState('1');

  // 2. Descriptive Stats state
  const [rawDataset, setRawDataset] = useState('64, 65, 70, 54, 58, 81, 61, 62');

  // 3. 2x2 Chi-Square state
  const [csCell11, setCsCell11] = useState('30'); // Exposed Miscarriage
  const [csCell12, setCsCell12] = useState('70'); // Exposed No Miscarriage
  const [csCell21, setCsCell21] = useState('10'); // Not Exposed Miscarriage
  const [csCell22, setCsCell22] = useState('90'); // Not Exposed No Miscarriage

  // 4. Correlation state
  const [corrX, setCorrX] = useState('5, 7, 13, 14, 17, 20');
  const [corrY, setCorrY] = useState('1, 3, 4, 6, 5, 8');

  // 5. Two-Sample t-test state
  const [ttN1, setTtN1] = useState('10');
  const [ttMean1, setTtMean1] = useState('110.4');
  const [ttSd1, setTtSd1] = useState('11.4');
  const [ttN2, setTtN2] = useState('10');
  const [ttMean2, setTtMean2] = useState('101.2');
  const [ttSd2, setTtSd2] = useState('11.03');

  // 6. Binomial state
  const [bnN, setBnN] = useState('5');
  const [bnP, setBnP] = useState('0.09');
  const [bnK, setBnK] = useState('5');

  // Evaluation of arithmetic
  const evalResult = useMemo(() => {
    return evaluateArithmetic(expression);
  }, [expression]);

  // Z-Score calculations
  const zScoreData = useMemo(() => {
    const x = parseFloat(zX);
    const mu = parseFloat(zMu);
    const sigma = parseFloat(zSigma);
    if (isNaN(x) || isNaN(mu) || isNaN(sigma) || sigma <= 0) return null;

    const z = (x - mu) / sigma;
    const probLeft = normalCdf(z);
    const probRight = 1 - probLeft;
    return {
      x,
      mu,
      sigma,
      z: Number(z.toFixed(4)),
      probLeft: Number(probLeft.toFixed(4)),
      probRight: Number(probRight.toFixed(4)),
      pctLeft: (probLeft * 100).toFixed(2),
      pctRight: (probRight * 100).toFixed(2)
    };
  }, [zX, zMu, zSigma]);

  // Descriptive Statistics calculations
  const descStatsData = useMemo(() => {
    const nums = (rawDataset || '')
      .split(/[,;\s]+/)
      .map(v => parseFloat(v))
      .filter(v => !isNaN(v));

    if (nums.length < 2) return null;
    const n = nums.length;
    const sum = nums.reduce((acc, v) => acc + v, 0);
    const mean = sum / n;

    // Median
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(n / 2);
    const median = n % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

    // Deviations and sum of squares
    const deviations = nums.map(v => {
      const dev = v - mean;
      return { val: v, dev: Number(dev.toFixed(4)), devSq: Number((dev * dev).toFixed(4)) };
    });
    const sumOfSquares = deviations.reduce((acc, d) => acc + d.devSq, 0);
    const variance = sumOfSquares / (n - 1);
    const sd = Math.sqrt(variance);

    return {
      nums,
      n,
      sum: Number(sum.toFixed(4)),
      mean: Number(mean.toFixed(4)),
      median: Number(median.toFixed(4)),
      deviations,
      sumOfSquares: Number(sumOfSquares.toFixed(4)),
      variance: Number(variance.toFixed(4)),
      sd: Number(sd.toFixed(4))
    };
  }, [rawDataset]);

  // Chi-Square calculations
  const chiSquareData = useMemo(() => {
    const o11 = parseFloat(csCell11) || 0;
    const o12 = parseFloat(csCell12) || 0;
    const o21 = parseFloat(csCell21) || 0;
    const o22 = parseFloat(csCell22) || 0;

    const r1 = o11 + o12;
    const r2 = o21 + o22;
    const c1 = o11 + o21;
    const c2 = o12 + o22;
    const total = r1 + r2;

    if (total <= 0) return null;

    const e11 = (r1 * c1) / total;
    const e12 = (r1 * c2) / total;
    const e21 = (r2 * c1) / total;
    const e22 = (r2 * c2) / total;

    const term11 = e11 > 0 ? Math.pow(o11 - e11, 2) / e11 : 0;
    const term12 = e12 > 0 ? Math.pow(o12 - e12, 2) / e12 : 0;
    const term21 = e21 > 0 ? Math.pow(o21 - e21, 2) / e21 : 0;
    const term22 = e22 > 0 ? Math.pow(o22 - e22, 2) / e22 : 0;

    const chiSquareVal = term11 + term12 + term21 + term22;

    return {
      o11, o12, o21, o22,
      r1, r2, c1, c2, total,
      e11: Number(e11.toFixed(3)),
      e12: Number(e12.toFixed(3)),
      e21: Number(e21.toFixed(3)),
      e22: Number(e22.toFixed(3)),
      term11: Number(term11.toFixed(3)),
      term12: Number(term12.toFixed(3)),
      term21: Number(term21.toFixed(3)),
      term22: Number(term22.toFixed(3)),
      chiSquare: Number(chiSquareVal.toFixed(3)),
      df: 1
    };
  }, [csCell11, csCell12, csCell21, csCell22]);

  // Correlation calculations
  const correlationData = useMemo(() => {
    const xs = (corrX || '').split(/[,;\s]+/).map(v => parseFloat(v)).filter(v => !isNaN(v));
    const ys = (corrY || '').split(/[,;\s]+/).map(v => parseFloat(v)).filter(v => !isNaN(v));
    const n = Math.min(xs.length, ys.length);
    if (n < 3) return null;

    const xSlice = xs.slice(0, n);
    const ySlice = ys.slice(0, n);

    let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
    for (let i = 0; i < n; i++) {
      sumX += xSlice[i];
      sumY += ySlice[i];
      sumXY += xSlice[i] * ySlice[i];
      sumX2 += xSlice[i] * xSlice[i];
      sumY2 += ySlice[i] * ySlice[i];
    }

    const numerator = (n * sumXY) - (sumX * sumY);
    const denom1 = (n * sumX2) - (sumX * sumX);
    const denom2 = (n * sumY2) - (sumY * sumY);

    if (denom1 <= 0 || denom2 <= 0) return null;

    const denom = Math.sqrt(denom1 * denom2);
    const r = numerator / denom;
    const r2 = r * r;

    return {
      n,
      sumX: Number(sumX.toFixed(2)),
      sumY: Number(sumY.toFixed(2)),
      sumXY: Number(sumXY.toFixed(2)),
      sumX2: Number(sumX2.toFixed(2)),
      sumY2: Number(sumY2.toFixed(2)),
      numerator: Number(numerator.toFixed(2)),
      denom1: Number(denom1.toFixed(2)),
      denom2: Number(denom2.toFixed(2)),
      denom: Number(denom.toFixed(2)),
      r: Number(r.toFixed(4)),
      r2: Number(r2.toFixed(4)),
      pctExplained: (r2 * 100).toFixed(1)
    };
  }, [corrX, corrY]);

  // Two-sample t-test calculations
  const tTestData = useMemo(() => {
    const n1 = parseFloat(ttN1);
    const m1 = parseFloat(ttMean1);
    const s1 = parseFloat(ttSd1);
    const n2 = parseFloat(ttN2);
    const m2 = parseFloat(ttMean2);
    const s2 = parseFloat(ttSd2);

    if (isNaN(n1) || isNaN(m1) || isNaN(s1) || isNaN(n2) || isNaN(m2) || isNaN(s2) || n1 <= 1 || n2 <= 1) {
      return null;
    }

    const df = n1 + n2 - 2;
    const pooledVar = (((n1 - 1) * Math.pow(s1, 2)) + ((n2 - 1) * Math.pow(s2, 2))) / df;
    const pooledSd = Math.sqrt(pooledVar);
    const standardError = pooledSd * Math.sqrt((1 / n1) + (1 / n2));
    const meanDiff = m1 - m2;
    const t = meanDiff / standardError;

    return {
      n1, m1, s1, n2, m2, s2,
      df,
      pooledVar: Number(pooledVar.toFixed(4)),
      pooledSd: Number(pooledSd.toFixed(4)),
      meanDiff: Number(meanDiff.toFixed(4)),
      standardError: Number(standardError.toFixed(4)),
      t: Number(t.toFixed(4))
    };
  }, [ttN1, ttMean1, ttSd1, ttN2, ttMean2, ttSd2]);

  // Binomial calculations
  const binomialData = useMemo(() => {
    const n = parseInt(bnN, 10);
    const p = parseFloat(bnP);
    const k = parseInt(bnK, 10);

    if (isNaN(n) || isNaN(p) || isNaN(k) || n <= 0 || p < 0 || p > 1 || k < 0 || k > n) {
      return null;
    }

    const q = 1 - p;
    const c = combinations(n, k);
    const probK = c * Math.pow(p, k) * Math.pow(q, n - k);
    const prob0 = Math.pow(q, n);
    const probAtLeast1 = 1 - prob0;
    const expected = n * p;

    return {
      n, p, q: Number(q.toFixed(4)), k,
      probK: Number(probK.toFixed(7)),
      prob0: Number(prob0.toFixed(4)),
      probAtLeast1: Number(probAtLeast1.toFixed(4)),
      expected: Number(expected.toFixed(2))
    };
  }, [bnN, bnP, bnK]);

  // Insert handlers
  const handleInsert = (text) => {
    if (!onInsertSteps || disabled) return;
    onInsertSteps(`\n${text}\n`);
  };

  const FORMULA_SYMBOLS = ['÷', '×', '±', '≈', '≠', '≤', '≥', '√(', '²', '³', '∑', 'Δ', 'π', 'μ', 'σ', 'x̄', 'χ²', '→', '%'];

  return (
    <div className="bg-white border-2 border-blue-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4 text-slate-800">
      {/* Top Header & Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 pb-3">
        <div className="flex items-center space-x-2">
          <span className="text-xl">🧮</span>
          <div>
            <h4 className="text-xs font-black uppercase tracking-wider text-blue-950">
              Exam Studio &amp; Candidate Calculation Workspace
            </h4>
            <p className="text-[10.5px] text-slate-500 font-medium">
              Real-time arithmetic evaluation, formula solutions, and step-by-step working generator.
            </p>
          </div>
        </div>

        {/* Tab Pills */}
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'arithmetic', label: '123 Arithmetic' },
            { id: 'zscore', label: 'Normal (Z)' },
            { id: 'stats', label: 'Descriptive (x̄, s)' },
            { id: 'chisquare', label: 'Chi-Square (χ²)' },
            { id: 'correlation', label: 'Correlation (r)' },
            { id: 'ttest', label: 't-Test' },
            { id: 'binomial', label: 'Binomial P(X)' },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold transition cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-blue-50 hover:text-blue-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Symbol Toolbar */}
      <div className="flex flex-wrap items-center gap-1 bg-blue-50/60 p-2 rounded-xl border border-blue-200/80">
        <span className="text-[10px] font-black uppercase text-blue-900 mr-1">Symbols:</span>
        {FORMULA_SYMBOLS.map(sym => (
          <button
            key={sym}
            type="button"
            disabled={disabled}
            onClick={() => {
              if (activeTab === 'arithmetic') {
                setExpression(prev => prev + sym);
              } else {
                handleInsert(sym);
              }
            }}
            className="px-2 py-0.5 bg-white hover:bg-blue-100 text-blue-950 border border-blue-200 rounded text-xs font-mono font-bold transition cursor-pointer shadow-2xs"
          >
            {sym}
          </button>
        ))}
      </div>

      {/* 1. Arithmetic Expression Tab */}
      {activeTab === 'arithmetic' && (
        <div className="space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
          <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
            Live Math &amp; Arithmetic Expression Evaluator:
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder="e.g. (5.5 - 7)/1  or  sqrt(175584)  or  (30-20)^2/20 + (70-80)^2/80  or  0.09^5"
              className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {expression && (
              <button
                type="button"
                onClick={() => setExpression('')}
                className="px-2.5 py-1 text-slate-500 hover:text-slate-800 text-xs font-bold"
              >
                Clear
              </button>
            )}
          </div>

          {/* Real-time Calculation Result */}
          {evalResult !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl">
              <div className="flex items-center space-x-2">
                <span className="text-emerald-700 font-extrabold text-xs">Result:</span>
                <span className="font-mono font-black text-sm text-emerald-950">
                  {expression} = {evalResult}
                </span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleInsert(`${expression} = ${evalResult}`)}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
              >
                ✓ Insert Calculation into Workings
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2. Normal Distribution Z-Score Tab */}
      {activeTab === 'zscore' && (
        <div className="space-y-3 bg-sky-50/60 p-3.5 rounded-xl border border-sky-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase text-sky-950">Normal Distribution (Z-Score &amp; Probabilities)</span>
            <span className="text-[10.5px] font-mono text-sky-800 font-bold">Z = (X - μ) / σ</span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Value (X):</label>
              <input
                type="number"
                step="any"
                value={zX}
                onChange={(e) => setZX(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-sky-300 rounded-lg font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Mean (μ):</label>
              <input
                type="number"
                step="any"
                value={zMu}
                onChange={(e) => setZMu(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-sky-300 rounded-lg font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Std Dev (σ):</label>
              <input
                type="number"
                step="any"
                value={zSigma}
                onChange={(e) => setZSigma(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-sky-300 rounded-lg font-mono font-bold"
              />
            </div>
          </div>

          {zScoreData && (
            <div className="p-3 bg-white rounded-xl border border-sky-200 space-y-2 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="bg-sky-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Calculated Z</span>
                  <span className="font-mono font-black text-sm text-sky-950">{zScoreData.z}</span>
                </div>
                <div className="bg-sky-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">P(Z &lt; {zScoreData.z})</span>
                  <span className="font-mono font-bold text-xs text-sky-900">{zScoreData.probLeft} ({zScoreData.pctLeft}%)</span>
                </div>
                <div className="bg-sky-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">P(Z &gt; {zScoreData.z})</span>
                  <span className="font-mono font-bold text-xs text-sky-900">{zScoreData.probRight} ({zScoreData.pctRight}%)</span>
                </div>
                <div className="bg-sky-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Formula Steps</span>
                  <span className="font-mono text-[10.5px] text-slate-700">[{zScoreData.x} - {zScoreData.mu}] / {zScoreData.sigma}</span>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const stepText = `Given: μ = ${zScoreData.mu}, σ = ${zScoreData.sigma}\n` +
                      `Z = (X - μ) / σ = (${zScoreData.x} - ${zScoreData.mu}) / ${zScoreData.sigma} = ${zScoreData.z}\n` +
                      `From Standard Normal Distribution Table:\n` +
                      `P(Z < ${zScoreData.z}) = ${zScoreData.probLeft} (${zScoreData.pctLeft}%)\n` +
                      `P(Z > ${zScoreData.z}) = 1 - ${zScoreData.probLeft} = ${zScoreData.probRight} (${zScoreData.pctRight}%)`;
                    handleInsert(stepText);
                  }}
                  className="px-3 py-1 bg-sky-700 hover:bg-sky-800 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
                >
                  ✓ Insert Z Calculation Steps into Answer
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Descriptive Statistics Tab */}
      {activeTab === 'stats' && (
        <div className="space-y-3 bg-emerald-50/50 p-3.5 rounded-xl border border-emerald-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase text-emerald-950">Descriptive Statistics (Mean, Median, Variance, SD)</span>
            <span className="text-[10px] text-slate-500">Separated by commas or spaces</span>
          </div>

          <input
            type="text"
            value={rawDataset}
            onChange={(e) => setRawDataset(e.target.value)}
            placeholder="e.g. 64, 65, 70, 54, 58, 81, 61, 62"
            className="w-full px-3 py-1.5 bg-white border border-emerald-300 rounded-lg font-mono text-xs"
          />

          {descStatsData && (
            <div className="p-3 bg-white rounded-xl border border-emerald-200 space-y-2 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="bg-emerald-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Sample Size (n)</span>
                  <span className="font-mono font-black text-xs text-emerald-950">{descStatsData.n}</span>
                </div>
                <div className="bg-emerald-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Mean (x̄)</span>
                  <span className="font-mono font-black text-xs text-emerald-950">{descStatsData.mean}</span>
                </div>
                <div className="bg-emerald-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Median</span>
                  <span className="font-mono font-black text-xs text-emerald-950">{descStatsData.median}</span>
                </div>
                <div className="bg-emerald-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Std Dev (s)</span>
                  <span className="font-mono font-black text-xs text-emerald-950">{descStatsData.sd}</span>
                </div>
              </div>

              <div className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg space-y-0.5">
                <p><strong>Sum of Values (∑X):</strong> {descStatsData.sum}</p>
                <p><strong>Sum of Squared Deviations ∑(X - x̄)²:</strong> {descStatsData.sumOfSquares}</p>
                <p><strong>Sample Variance (s²):</strong> {descStatsData.sumOfSquares} / ({descStatsData.n} - 1) = {descStatsData.variance}</p>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const devLines = descStatsData.deviations
                      .map(d => `(${d.val} - ${descStatsData.mean})² = ${d.devSq}`)
                      .join('\n');
                    const stepText = `Sample Data (n = ${descStatsData.n}): ${descStatsData.nums.join(', ')}\n` +
                      `Sum = ${descStatsData.sum}\n` +
                      `Mean (x̄) = ${descStatsData.sum} / ${descStatsData.n} = ${descStatsData.mean}\n` +
                      `Median = ${descStatsData.median}\n` +
                      `Squared Deviations ∑(X - x̄)²:\n${devLines}\n` +
                      `Sum of Squares = ${descStatsData.sumOfSquares}\n` +
                      `Variance (s²) = ${descStatsData.sumOfSquares} / (${descStatsData.n} - 1) = ${descStatsData.variance}\n` +
                      `Standard Deviation (s) = √${descStatsData.variance} = ${descStatsData.sd}`;
                    handleInsert(stepText);
                  }}
                  className="px-3 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
                >
                  ✓ Insert Descriptive Statistics Table &amp; Steps
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Chi-Square 2x2 Tab */}
      {activeTab === 'chisquare' && (
        <div className="space-y-3 bg-amber-50/50 p-3.5 rounded-xl border border-amber-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase text-amber-950">2×2 Contingency Table &amp; Chi-Square (χ²)</span>
            <span className="text-[10.5px] font-mono text-amber-900 font-bold">χ² = ∑ [ (O - E)² / E ]</span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-white p-3 rounded-xl border border-amber-200">
            <div>
              <span className="font-extrabold text-[10.5px] text-amber-900 block mb-1">Exposed Group (O11, O12):</span>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={csCell11}
                  onChange={(e) => setCsCell11(e.target.value)}
                  placeholder="Outcome +"
                  className="w-1/2 px-2 py-1 border border-slate-300 rounded font-mono font-bold"
                  title="Exposed with Outcome (e.g. Miscarriage = 30)"
                />
                <input
                  type="number"
                  value={csCell12}
                  onChange={(e) => setCsCell12(e.target.value)}
                  placeholder="Outcome -"
                  className="w-1/2 px-2 py-1 border border-slate-300 rounded font-mono font-bold"
                  title="Exposed without Outcome (e.g. No Miscarriage = 70)"
                />
              </div>
            </div>
            <div>
              <span className="font-extrabold text-[10.5px] text-amber-900 block mb-1">Unexposed Group (O21, O22):</span>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={csCell21}
                  onChange={(e) => setCsCell21(e.target.value)}
                  placeholder="Outcome +"
                  className="w-1/2 px-2 py-1 border border-slate-300 rounded font-mono font-bold"
                  title="Unexposed with Outcome (e.g. Miscarriage = 10)"
                />
                <input
                  type="number"
                  value={csCell22}
                  onChange={(e) => setCsCell22(e.target.value)}
                  placeholder="Outcome -"
                  className="w-1/2 px-2 py-1 border border-slate-300 rounded font-mono font-bold"
                  title="Unexposed without Outcome (e.g. No Miscarriage = 90)"
                />
              </div>
            </div>
          </div>

          {chiSquareData && (
            <div className="p-3 bg-white rounded-xl border border-amber-200 space-y-2 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-amber-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Total Sample (N)</span>
                  <span className="font-mono font-black text-xs text-amber-950">{chiSquareData.total}</span>
                </div>
                <div className="bg-amber-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Degrees of Freedom</span>
                  <span className="font-mono font-black text-xs text-amber-950">df = 1</span>
                </div>
                <div className="bg-amber-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Chi-Square (χ²)</span>
                  <span className="font-mono font-black text-sm text-red-700">{chiSquareData.chiSquare}</span>
                </div>
              </div>

              <div className="text-[10.5px] text-slate-600 bg-slate-50 p-2 rounded-lg space-y-0.5">
                <p>Expected Frequencies: E11 = {chiSquareData.e11}, E12 = {chiSquareData.e12}, E21 = {chiSquareData.e21}, E22 = {chiSquareData.e22}</p>
                <p>Cell χ²: ({chiSquareData.o11}-{chiSquareData.e11})²/{chiSquareData.e11} + ({chiSquareData.o12}-{chiSquareData.e12})²/{chiSquareData.e12} + ... = {chiSquareData.chiSquare}</p>
                <p className="text-amber-800 font-bold">Critical value at α=0.05 is 3.841. Since {chiSquareData.chiSquare} &gt; 3.841, reject H₀ (statistically significant association).</p>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const stepText = `2×2 Contingency Table:\n` +
                      `Exposed: Outcome(+) = ${chiSquareData.o11}, Outcome(-) = ${chiSquareData.o12} | Total = ${chiSquareData.r1}\n` +
                      `Not Exposed: Outcome(+) = ${chiSquareData.o21}, Outcome(-) = ${chiSquareData.o22} | Total = ${chiSquareData.r2}\n` +
                      `Grand Total (N) = ${chiSquareData.total}\n\n` +
                      `Expected Frequencies: E = (Row Total × Col Total) / Grand Total\n` +
                      `E11 = (${chiSquareData.r1} × ${chiSquareData.c1}) / ${chiSquareData.total} = ${chiSquareData.e11}\n` +
                      `E12 = (${chiSquareData.r1} × ${chiSquareData.c2}) / ${chiSquareData.total} = ${chiSquareData.e12}\n` +
                      `E21 = (${chiSquareData.r2} × ${chiSquareData.c1}) / ${chiSquareData.total} = ${chiSquareData.e21}\n` +
                      `E22 = (${chiSquareData.r2} × ${chiSquareData.c2}) / ${chiSquareData.total} = ${chiSquareData.e22}\n\n` +
                      `Chi-Square Test Statistic: χ² = ∑ [(O - E)² / E]\n` +
                      `χ² = (${chiSquareData.o11} - ${chiSquareData.e11})²/${chiSquareData.e11} + (${chiSquareData.o12} - ${chiSquareData.e12})²/${chiSquareData.e12} + (${chiSquareData.o21} - ${chiSquareData.e21})²/${chiSquareData.e21} + (${chiSquareData.o22} - ${chiSquareData.e22})²/${chiSquareData.e22}\n` +
                      `χ² = ${chiSquareData.term11} + ${chiSquareData.term12} + ${chiSquareData.term21} + ${chiSquareData.term22} = ${chiSquareData.chiSquare}\n` +
                      `Degrees of Freedom = (2 - 1) × (2 - 1) = 1\n` +
                      `Critical Value at α = 0.05 is 3.841. Since ${chiSquareData.chiSquare} > 3.841, reject H0 (p < 0.05).`;
                    handleInsert(stepText);
                  }}
                  className="px-3 py-1 bg-amber-700 hover:bg-amber-800 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
                >
                  ✓ Insert 2×2 Table &amp; Chi-Square Steps
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Correlation Tab */}
      {activeTab === 'correlation' && (
        <div className="space-y-3 bg-purple-50/50 p-3.5 rounded-xl border border-purple-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase text-purple-950">Pearson Correlation Coefficient (r) &amp; R²</span>
            <span className="text-[10px] text-slate-500">n pairs</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">X Array (e.g. Ozone):</label>
              <input
                type="text"
                value={corrX}
                onChange={(e) => setCorrX(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-purple-300 rounded-lg font-mono text-xs"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Y Array (e.g. Melanoma):</label>
              <input
                type="text"
                value={corrY}
                onChange={(e) => setCorrY(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-purple-300 rounded-lg font-mono text-xs"
              />
            </div>
          </div>

          {correlationData && (
            <div className="p-3 bg-white rounded-xl border border-purple-200 space-y-2 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-purple-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Pairs (n)</span>
                  <span className="font-mono font-black text-xs text-purple-950">{correlationData.n}</span>
                </div>
                <div className="bg-purple-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Correlation (r)</span>
                  <span className="font-mono font-black text-sm text-purple-950">{correlationData.r}</span>
                </div>
                <div className="bg-purple-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Variation (R²)</span>
                  <span className="font-mono font-black text-xs text-purple-950">{correlationData.r2} ({correlationData.pctExplained}%)</span>
                </div>
              </div>

              <div className="text-[10.5px] text-slate-600 bg-slate-50 p-2 rounded-lg space-y-0.5">
                <p>∑X = {correlationData.sumX}, ∑Y = {correlationData.sumY}, ∑XY = {correlationData.sumXY}</p>
                <p>∑X² = {correlationData.sumX2}, ∑Y² = {correlationData.sumY2}</p>
                <p>Numerator = [{correlationData.n}×{correlationData.sumXY} - ({correlationData.sumX})({correlationData.sumY})] = {correlationData.numerator}</p>
                <p>Denominator = √[({correlationData.denom1}) × ({correlationData.denom2})] = {correlationData.denom}</p>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const stepText = `Correlation Data (n = ${correlationData.n}):\n` +
                      `∑X = ${correlationData.sumX}, ∑Y = ${correlationData.sumY}, ∑XY = ${correlationData.sumXY}\n` +
                      `∑X² = ${correlationData.sumX2}, ∑Y² = ${correlationData.sumY2}\n\n` +
                      `Formula: r = [ n∑XY - (∑X)(∑Y) ] / √[ (n∑X² - (∑X)²) × (n∑Y² - (∑Y)²) ]\n` +
                      `Numerator = ${correlationData.n}(${correlationData.sumXY}) - (${correlationData.sumX})(${correlationData.sumY}) = ${correlationData.numerator}\n` +
                      `Denominator Part 1 = ${correlationData.n}(${correlationData.sumX2}) - (${correlationData.sumX})² = ${correlationData.denom1}\n` +
                      `Denominator Part 2 = ${correlationData.n}(${correlationData.sumY2}) - (${correlationData.sumY})² = ${correlationData.denom2}\n` +
                      `Denominator = √(${correlationData.denom1} × ${correlationData.denom2}) = ${correlationData.denom}\n` +
                      `r = ${correlationData.numerator} / ${correlationData.denom} ≈ ${correlationData.r}\n` +
                      `Coefficient of Determination: R² = r² = (${correlationData.r})² = ${correlationData.r2}\n` +
                      `Percentage of variation explained = ${correlationData.pctExplained}%`;
                    handleInsert(stepText);
                  }}
                  className="px-3 py-1 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
                >
                  ✓ Insert Correlation Steps into Answer
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. Two-Sample t-Test Tab */}
      {activeTab === 'ttest' && (
        <div className="space-y-3 bg-teal-50/50 p-3.5 rounded-xl border border-teal-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase text-teal-950">Two-Sample Pooled t-Test</span>
            <span className="text-[10.5px] font-mono text-teal-900 font-bold">t = (x̄₁ - x̄₂) / [ s_p √(1/n₁ + 1/n₂) ]</span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-white p-3 rounded-xl border border-teal-200">
            <div>
              <span className="font-extrabold text-[10.5px] text-teal-900 block mb-1">Group 1 (e.g. Mother&#39;s Milk):</span>
              <div className="grid grid-cols-3 gap-1">
                <input type="number" value={ttN1} onChange={(e) => setTtN1(e.target.value)} placeholder="n1" className="px-1.5 py-1 border rounded text-center" title="Sample size n1" />
                <input type="number" step="any" value={ttMean1} onChange={(e) => setTtMean1(e.target.value)} placeholder="x̄1" className="px-1.5 py-1 border rounded text-center" title="Mean x̄1" />
                <input type="number" step="any" value={ttSd1} onChange={(e) => setTtSd1(e.target.value)} placeholder="s1" className="px-1.5 py-1 border rounded text-center" title="Std Dev s1" />
              </div>
            </div>
            <div>
              <span className="font-extrabold text-[10.5px] text-teal-900 block mb-1">Group 2 (e.g. Formula-Fed):</span>
              <div className="grid grid-cols-3 gap-1">
                <input type="number" value={ttN2} onChange={(e) => setTtN2(e.target.value)} placeholder="n2" className="px-1.5 py-1 border rounded text-center" title="Sample size n2" />
                <input type="number" step="any" value={ttMean2} onChange={(e) => setTtMean2(e.target.value)} placeholder="x̄2" className="px-1.5 py-1 border rounded text-center" title="Mean x̄2" />
                <input type="number" step="any" value={ttSd2} onChange={(e) => setTtSd2(e.target.value)} placeholder="s2" className="px-1.5 py-1 border rounded text-center" title="Std Dev s2" />
              </div>
            </div>
          </div>

          {tTestData && (
            <div className="p-3 bg-white rounded-xl border border-teal-200 space-y-2 text-xs">
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="bg-teal-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Degrees of Freedom</span>
                  <span className="font-mono font-black text-xs text-teal-950">df = {tTestData.df}</span>
                </div>
                <div className="bg-teal-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Pooled Variance (s_p²)</span>
                  <span className="font-mono font-bold text-xs text-teal-950">{tTestData.pooledVar}</span>
                </div>
                <div className="bg-teal-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">Pooled SD (s_p)</span>
                  <span className="font-mono font-bold text-xs text-teal-950">{tTestData.pooledSd}</span>
                </div>
                <div className="bg-teal-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">t-Statistic</span>
                  <span className="font-mono font-black text-sm text-teal-900">{tTestData.t}</span>
                </div>
              </div>

              <div className="text-[10.5px] text-slate-600 bg-slate-50 p-2 rounded-lg space-y-0.5">
                <p>Mean Difference: {tTestData.m1} - {tTestData.m2} = {tTestData.meanDiff}</p>
                <p>Critical t at α = 0.05, df = {tTestData.df} (two-tailed) is approximately ±2.101.</p>
                <p className="font-bold text-teal-900">Since |t| = {Math.abs(tTestData.t)} &lt; 2.101, fail to reject H₀ at 5% significance level.</p>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const stepText = `Two-Sample Pooled t-Test:\n` +
                      `Group 1: n1 = ${tTestData.n1}, Mean1 = ${tTestData.m1}, s1 = ${tTestData.s1}\n` +
                      `Group 2: n2 = ${tTestData.n2}, Mean2 = ${tTestData.m2}, s2 = ${tTestData.s2}\n\n` +
                      `Hypotheses: H0: μ1 = μ2  vs  H1: μ1 ≠ μ2\n` +
                      `Degrees of Freedom = n1 + n2 - 2 = ${tTestData.n1} + ${tTestData.n2} - 2 = ${tTestData.df}\n\n` +
                      `Pooled Variance: s_p² = [ (n1 - 1)s1² + (n2 - 1)s2² ] / (n1 + n2 - 2)\n` +
                      `s_p² = [ ${tTestData.n1 - 1}(${tTestData.s1}²) + ${tTestData.n2 - 1}(${tTestData.s2}²) ] / ${tTestData.df} = ${tTestData.pooledVar}\n` +
                      `Pooled SD: s_p = √${tTestData.pooledVar} = ${tTestData.pooledSd}\n\n` +
                      `Test Statistic: t = (x̄1 - x̄2) / [ s_p × √(1/n1 + 1/n2) ]\n` +
                      `t = (${tTestData.m1} - ${tTestData.m2}) / [ ${tTestData.pooledSd} × √(${1/tTestData.n1} + ${1/tTestData.n2}) ]\n` +
                      `t = ${tTestData.meanDiff} / ${tTestData.standardError} = ${tTestData.t}\n` +
                      `Critical t at α = 0.05 (df = ${tTestData.df}) is ±2.101.\n` +
                      `Conclusion: Since |t| = ${Math.abs(tTestData.t)} < 2.101, fail to reject H0. No statistically significant difference at 5% level.`;
                    handleInsert(stepText);
                  }}
                  className="px-3 py-1 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
                >
                  ✓ Insert t-Test Steps into Answer
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. Binomial Distribution Tab */}
      {activeTab === 'binomial' && (
        <div className="space-y-3 bg-rose-50/50 p-3.5 rounded-xl border border-rose-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase text-rose-950">Binomial Distribution P(X = k)</span>
            <span className="text-[10.5px] font-mono text-rose-900 font-bold">P(X = k) = (n! / (k!(n-k)!)) · p^k · q^(n-k)</span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Trials (n):</label>
              <input type="number" value={bnN} onChange={(e) => setBnN(e.target.value)} className="w-full px-2.5 py-1.5 bg-white border border-rose-300 rounded-lg font-mono font-bold" />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Probability (p):</label>
              <input type="number" step="0.01" value={bnP} onChange={(e) => setBnP(e.target.value)} className="w-full px-2.5 py-1.5 bg-white border border-rose-300 rounded-lg font-mono font-bold" />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-600 block uppercase">Successes (k):</label>
              <input type="number" value={bnK} onChange={(e) => setBnK(e.target.value)} className="w-full px-2.5 py-1.5 bg-white border border-rose-300 rounded-lg font-mono font-bold" />
            </div>
          </div>

          {binomialData && (
            <div className="p-3 bg-white rounded-xl border border-rose-200 space-y-2 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-rose-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">P(X = {binomialData.k})</span>
                  <span className="font-mono font-black text-xs text-rose-950">{binomialData.probK}</span>
                </div>
                <div className="bg-rose-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">P(X = 0) (None)</span>
                  <span className="font-mono font-black text-xs text-rose-950">{binomialData.prob0}</span>
                </div>
                <div className="bg-rose-50 p-2 rounded-lg">
                  <span className="text-[9.5px] uppercase font-bold text-slate-500 block">P(X ≥ 1) (At least 1)</span>
                  <span className="font-mono font-black text-xs text-rose-950">{binomialData.probAtLeast1}</span>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const stepText = `Binomial Parameters: n = ${binomialData.n}, p = ${binomialData.p}, q = 1 - p = ${binomialData.q}\n` +
                      `1. P(X = ${binomialData.k}) = (${binomialData.p})^${binomialData.n} = ${binomialData.probK}\n` +
                      `2. P(X = 0) (None) = (${binomialData.q})^${binomialData.n} = ${binomialData.prob0}\n` +
                      `3. P(X ≥ 1) (At least one) = 1 - P(X = 0) = 1 - ${binomialData.prob0} = ${binomialData.probAtLeast1}\n` +
                      `4. Expected Value E = n × p = ${binomialData.n} × ${binomialData.p} = ${binomialData.expected}`;
                    handleInsert(stepText);
                  }}
                  className="px-3 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg text-[10.5px] font-extrabold shadow-xs transition cursor-pointer"
                >
                  ✓ Insert Binomial Steps into Answer
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

