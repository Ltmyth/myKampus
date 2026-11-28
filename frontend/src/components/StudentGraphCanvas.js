'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';

/**
 * StudentGraphCanvas
 * Interactive HTML5 Canvas tool enabling students and lecturers to draw, plot, sketch,
 * and submit mathematical, statistical, and epidemiological graphs:
 * - Normal Distribution (Bell curves with μ and σ markings)
 * - Custom Cartesian Coordinate Axes (Fully editable axis labels, coordinate ranges, steps, and values)
 * - Custom Coordinate Point plotting and automatic Linear Regression line (Ŷ = a + bX)
 * - Freehand drawings, straight lines, points, and text labels
 * - Undo, Eraser, Clear, and 1-Click Export to PNG Data URL
 */
export default function StudentGraphCanvas({
  initialImage = null,
  onSaveGraph,
  onCancel,
  disabled = false,
  title = 'Graph & Diagram Studio Canvas'
}) {
  const canvasRef = useRef(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [tool, setTool] = useState('pen'); // 'pen' | 'line' | 'point' | 'text' | 'eraser'
  const [color, setColor] = useState('#1e293b'); // default slate-800
  const [lineWidth, setLineWidth] = useState(3);
  const [history, setHistory] = useState([]);
  const [startPos, setStartPos] = useState({ x: 0, y: 0 });
  const [textPrompt, setTextPrompt] = useState('');
  const [showTextModal, setShowTextModal] = useState(false);
  const [clickPos, setClickPos] = useState({ x: 0, y: 0 });

  // Axis, Coordinates, and Values Customizer State
  const [showAxisEditor, setShowAxisEditor] = useState(false);
  const [graphTitle, setGraphTitle] = useState('Scatter Plot & Regression Curve');
  const [xAxisLabel, setXAxisLabel] = useState('X (Ozone Depletion %)');
  const [yAxisLabel, setYAxisLabel] = useState('Y (Melanoma Incidence / 100k)');
  const [xMin, setXMin] = useState(0);
  const [xMax, setXMax] = useState(25);
  const [xStep, setXStep] = useState(5);
  const [yMin, setYMin] = useState(0);
  const [yMax, setYMax] = useState(10);
  const [yStep, setYStep] = useState(2);
  const [coordinates, setCoordinates] = useState([
    { x: 5, y: 1, label: '(5, 1)' },
    { x: 7, y: 3, label: '(7, 3)' },
    { x: 13, y: 4, label: '(13, 4)' },
    { x: 14, y: 6, label: '(14, 6)' },
    { x: 17, y: 5, label: '(17, 5)' },
    { x: 20, y: 8, label: '(20, 8)' }
  ]);
  const [newCoordX, setNewCoordX] = useState('');
  const [newCoordY, setNewCoordY] = useState('');
  const [newCoordLabel, setNewCoordLabel] = useState('');
  const [plotPoints, setPlotPoints] = useState(true);
  const [plotTrendline, setPlotTrendline] = useState(true);

  // Dynamic Curve Parameters State (Normal Bell Curve, Sigmoid, etc.)
  const [activeCurveMode, setActiveCurveMode] = useState('cartesian'); // 'cartesian' | 'normal' | 'sigmoid'
  const [normalMean, setNormalMean] = useState(0);
  const [normalStdDev, setNormalStdDev] = useState(1);
  const [normalShading, setNormalShading] = useState('none'); // 'none' | 'left_tail' | 'right_tail' | 'two_tails' | 'middle'
  const [normalZCutoff, setNormalZCutoff] = useState(1.96);
  const [sigmoidEC50, setSigmoidEC50] = useState(10);
  const [sigmoidSlope, setSigmoidSlope] = useState(1);

  // Initialize canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    // Fill white background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (initialImage) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        saveHistoryState();
      };
      img.src = initialImage;
    } else {
      saveHistoryState();
    }
  }, [initialImage]);

  const saveHistoryState = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    setHistory(prev => {
      const next = [...prev, dataUrl];
      if (next.length > 25) next.shift(); // keep last 25 states
      return next;
    });
  }, []);

  const handleUndo = () => {
    if (history.length <= 1) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const newHistory = history.slice(0, -1);
    const prevDataUrl = newHistory[newHistory.length - 1];
    setHistory(newHistory);

    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = prevDataUrl;
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    saveHistoryState();
  };

  // Get pointer coordinates relative to canvas
  const getCoordinates = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const clientX = e.clientX ?? (e.touches && e.touches[0]?.clientX) ?? 0;
    const clientY = e.clientY ?? (e.touches && e.touches[0]?.clientY) ?? 0;

    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  };

  /**
   * Render Custom Graph with User-Defined Axis Labels, Coordinates and Values
   */
  const renderCustomGraph = (customCoords = null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    const originX = 80;
    const originY = h - 60;
    const endX = w - 40;
    const endY = 45;

    const plotW = endX - originX;
    const plotH = originY - endY;

    const minX = Number(xMin) || 0;
    const maxX = Math.max(minX + 0.1, Number(xMax) || 25);
    const stepX = Math.max(0.1, Number(xStep) || 5);

    const minY = Number(yMin) || 0;
    const maxY = Math.max(minY + 0.1, Number(yMax) || 10);
    const stepY = Math.max(0.1, Number(yStep) || 2);

    const rangeX = maxX - minX;
    const rangeY = maxY - minY;

    ctx.save();
    // Fill white
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Title banner
    if (graphTitle.trim()) {
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(graphTitle.trim(), originX, 28);
    }

    // Grid lines
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;

    // Vertical grid lines
    for (let xVal = minX; xVal <= maxX + 0.001; xVal += stepX) {
      const px = originX + ((xVal - minX) / rangeX) * plotW;
      ctx.beginPath();
      ctx.moveTo(px, endY);
      ctx.lineTo(px, originY);
      ctx.stroke();
    }

    // Horizontal grid lines
    for (let yVal = minY; yVal <= maxY + 0.001; yVal += stepY) {
      const py = originY - ((yVal - minY) / rangeY) * plotH;
      ctx.beginPath();
      ctx.moveTo(originX, py);
      ctx.lineTo(endX, py);
      ctx.stroke();
    }

    // Main Axes
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.5;

    // Y Axis (vertical)
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(originX, endY - 12);
    ctx.stroke();

    // Arrow Y
    ctx.beginPath();
    ctx.moveTo(originX - 6, endY - 4);
    ctx.lineTo(originX, endY - 16);
    ctx.lineTo(originX + 6, endY - 4);
    ctx.fillStyle = '#334155';
    ctx.fill();

    // X Axis (horizontal)
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(endX + 12, originY);
    ctx.stroke();

    // Arrow X
    ctx.beginPath();
    ctx.moveTo(endX + 4, originY - 6);
    ctx.lineTo(endX + 16, originY);
    ctx.lineTo(endX + 4, originY + 6);
    ctx.fillStyle = '#334155';
    ctx.fill();

    // Axis Labels
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 12px sans-serif';
    if (yAxisLabel.trim()) {
      ctx.fillText(yAxisLabel.trim(), originX + 10, endY - 4);
    }
    if (xAxisLabel.trim()) {
      ctx.fillText(xAxisLabel.trim(), endX - Math.min(220, plotW * 0.45), originY + 38);
    }

    // Tick marks on X with values
    for (let xVal = minX; xVal <= maxX + 0.001; xVal += stepX) {
      const px = originX + ((xVal - minX) / rangeX) * plotW;
      ctx.beginPath();
      ctx.moveTo(px, originY - 4);
      ctx.lineTo(px, originY + 4);
      ctx.strokeStyle = '#475569';
      ctx.stroke();

      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#475569';
      const lbl = Number.isInteger(xVal) ? String(xVal) : xVal.toFixed(1);
      ctx.fillText(lbl, px - 6, originY + 18);
    }

    // Tick marks on Y with values
    for (let yVal = minY; yVal <= maxY + 0.001; yVal += stepY) {
      const py = originY - ((yVal - minY) / rangeY) * plotH;
      ctx.beginPath();
      ctx.moveTo(originX - 4, py);
      ctx.lineTo(originX + 4, py);
      ctx.strokeStyle = '#475569';
      ctx.stroke();

      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#475569';
      const lbl = Number.isInteger(yVal) ? String(yVal) : yVal.toFixed(1);
      ctx.fillText(lbl, originX - 26, py + 4);
    }

    const pointsToPlot = customCoords || coordinates;

    // Plot Coordinates
    if (plotPoints && pointsToPlot.length > 0) {
      pointsToPlot.forEach(pt => {
        const px = originX + ((pt.x - minX) / rangeX) * plotW;
        const py = originY - ((pt.y - minY) / rangeY) * plotH;

        if (px >= originX && px <= endX + 15 && py <= originY && py >= endY - 15) {
          ctx.beginPath();
          ctx.arc(px, py, 6, 0, Math.PI * 2);
          ctx.fillStyle = '#dc2626'; // red point
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.stroke();

          // Label
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 10px sans-serif';
          const txt = pt.label || `(${pt.x}, ${pt.y})`;
          ctx.fillText(txt, px + 8, py - 4);
        }
      });
    }

    // Plot Linear Regression Line
    if (plotTrendline && pointsToPlot.length >= 2) {
      const n = pointsToPlot.length;
      let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
      pointsToPlot.forEach(p => {
        sumX += p.x;
        sumY += p.y;
        sumXY += p.x * p.y;
        sumX2 += p.x * p.x;
      });

      const denom = (n * sumX2) - (sumX * sumX);
      if (denom !== 0) {
        const b = ((n * sumXY) - (sumX * sumY)) / denom;
        const a = (sumY - (b * sumX)) / n;

        // Start and end points of regression line across the plot
        const yStartVal = a + (b * minX);
        const yEndVal = a + (b * maxX);

        const px1 = originX;
        const py1 = originY - ((yStartVal - minY) / rangeY) * plotH;
        const px2 = endX;
        const py2 = originY - ((yEndVal - minY) / rangeY) * plotH;

        ctx.beginPath();
        ctx.moveTo(px1, py1);
        ctx.lineTo(px2, py2);
        ctx.strokeStyle = '#2563eb'; // blue
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Formula badge
        const aStr = a.toFixed(2);
        const bStr = b >= 0 ? `+ ${b.toFixed(3)}` : `- ${Math.abs(b).toFixed(3)}`;
        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(`Regression Line: Ŷ = ${aStr} ${bStr}X`, originX + 20, endY + 20);
      }
    }

    ctx.restore();
    saveHistoryState();
  };

  // Add Coordinate Point Handler
  const handleAddPoint = () => {
    const xNum = parseFloat(newCoordX);
    const yNum = parseFloat(newCoordY);
    if (isNaN(xNum) || isNaN(yNum)) return;

    const newPoint = {
      x: xNum,
      y: yNum,
      label: newCoordLabel.trim() || `(${xNum}, ${yNum})`
    };

    const updated = [...coordinates, newPoint];
    setCoordinates(updated);
    setNewCoordX('');
    setNewCoordY('');
    setNewCoordLabel('');
    renderCustomGraph(updated);
  };

  // Remove Coordinate Point Handler
  const handleRemovePoint = (idx) => {
    const updated = coordinates.filter((_, i) => i !== idx);
    setCoordinates(updated);
    renderCustomGraph(updated);
  };

  // Preset: Draw Normal Distribution Bell Curve (with μ, ±1σ, ±2σ, ±3σ, custom mean, std dev, and shading)
  const drawNormalCurve = (
    shadeRegion = normalShading,
    meanVal = normalMean,
    sdVal = normalStdDev,
    cutoffVal = normalZCutoff,
    cTitle = graphTitle
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const baselineY = h - 70;
    const centerX = w / 2;
    const sigmaPx = 95;
    const muNum = parseFloat(meanVal) || 0;
    const sdNum = parseFloat(sdVal) > 0 ? parseFloat(sdVal) : 1;
    const zCut = parseFloat(cutoffVal) || 1.96;

    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Baseline
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(35, baselineY);
    ctx.lineTo(w - 35, baselineY);
    ctx.stroke();

    // Bell Curve Points
    const points = [];
    for (let px = 35; px <= w - 35; px += 2) {
      const z = (px - centerX) / sigmaPx;
      const heightVal = Math.exp(-0.5 * z * z);
      const py = baselineY - (heightVal * (h - 140));
      points.push({ x: px, y: py, z });
    }

    // Optional Shading
    if (shadeRegion === 'left_tail') {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)'; // light red
      ctx.beginPath();
      ctx.moveTo(35, baselineY);
      points.filter(p => p.z <= -zCut).forEach(p => ctx.lineTo(p.x, p.y));
      const cutPx = centerX - (zCut * sigmaPx);
      ctx.lineTo(cutPx, baselineY);
      ctx.closePath();
      ctx.fill();
    } else if (shadeRegion === 'right_tail') {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)'; // light red
      ctx.beginPath();
      const cutPx = centerX + (zCut * sigmaPx);
      ctx.moveTo(cutPx, baselineY);
      points.filter(p => p.z >= zCut).forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(w - 35, baselineY);
      ctx.closePath();
      ctx.fill();
    } else if (shadeRegion === 'two_tails') {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)'; // light red
      // Left tail
      ctx.beginPath();
      ctx.moveTo(35, baselineY);
      points.filter(p => p.z <= -zCut).forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(centerX - (zCut * sigmaPx), baselineY);
      ctx.closePath();
      ctx.fill();
      // Right tail
      ctx.beginPath();
      ctx.moveTo(centerX + (zCut * sigmaPx), baselineY);
      points.filter(p => p.z >= zCut).forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(w - 35, baselineY);
      ctx.closePath();
      ctx.fill();
    } else if (shadeRegion === 'middle') {
      ctx.fillStyle = 'rgba(37, 99, 235, 0.25)'; // light blue
      ctx.beginPath();
      const z1px = centerX - (zCut * sigmaPx);
      const z2px = centerX + (zCut * sigmaPx);
      ctx.moveTo(z1px, baselineY);
      points.filter(p => p.z >= -zCut && p.z <= zCut).forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(z2px, baselineY);
      ctx.closePath();
      ctx.fill();
    }

    // Draw Curve Stroke
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    // Center Mean Line (μ)
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(centerX, baselineY);
    ctx.lineTo(centerX, baselineY - (h - 140));
    ctx.stroke();
    ctx.setLineDash([]);

    // μ label
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`μ = ${muNum}`, centerX - 20, baselineY + 20);
    ctx.font = '10px sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText('(Center)', centerX - 18, baselineY + 34);

    // Standard deviation ticks: -3σ to +3σ
    const tickLabels = [
      { z: -3, lbl: '-3σ' },
      { z: -2, lbl: '-2σ' },
      { z: -1, lbl: '-1σ' },
      { z: 1, lbl: '+1σ' },
      { z: 2, lbl: '+2σ' },
      { z: 3, lbl: '+3σ' },
    ];

    tickLabels.forEach(t => {
      const tx = centerX + (t.z * sigmaPx);
      if (tx >= 35 && tx <= w - 35) {
        ctx.beginPath();
        ctx.moveTo(tx, baselineY - 6);
        ctx.lineTo(tx, baselineY + 6);
        ctx.strokeStyle = '#475569';
        ctx.stroke();

        ctx.font = 'bold 10px sans-serif';
        ctx.fillStyle = '#334155';
        ctx.fillText(t.lbl, tx - 10, baselineY + 18);

        // Actual numerical value under tick: X = μ + z*σ
        const xVal = muNum + (t.z * sdNum);
        const xStr = Number.isInteger(xVal) ? String(xVal) : xVal.toFixed(1);
        ctx.font = '10px sans-serif';
        ctx.fillStyle = '#0369a1';
        ctx.fillText(`x=${xStr}`, tx - 14, baselineY + 32);
      }
    });

    // Title banner
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#0f172a';
    const displayTitle = cTitle?.trim() || `Normal Distribution Curve: N(μ=${muNum}, σ=${sdNum})`;
    ctx.fillText(displayTitle, 40, 32);

    // Parameters badge
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#0369a1';
    let shadingText = 'No shading';
    if (shadeRegion === 'left_tail') shadingText = `P(Z ≤ -${zCut})`;
    else if (shadeRegion === 'right_tail') shadingText = `P(Z ≥ +${zCut})`;
    else if (shadeRegion === 'two_tails') shadingText = `Two-tailed: |Z| ≥ ${zCut}`;
    else if (shadeRegion === 'middle') shadingText = `Central area: -${zCut} ≤ Z ≤ +${zCut}`;
    ctx.fillText(`μ = ${muNum}  |  σ = ${sdNum}  |  Z-cutoff = ${zCut}  |  Area: ${shadingText}`, 40, 50);

    ctx.restore();
    saveHistoryState();
  };

  // Preset: Draw Sigmoidal / Logistic Dose-Response Curve
  const drawSigmoidCurve = (ec50 = sigmoidEC50, slope = sigmoidSlope, cTitle = graphTitle) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const originX = 65;
    const originY = h - 60;
    const plotW = w - 120;
    const plotH = h - 120;

    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Axes
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(originX, originY - plotH);
    ctx.lineTo(originX, originY);
    ctx.lineTo(originX + plotW, originY);
    ctx.stroke();

    // Title & Axis Labels
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(cTitle?.trim() || 'Sigmoidal / Logistic Dose-Response Curve', originX, 30);
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(yAxisLabel || 'Response (%)', originX + 10, originY - plotH + 15);
    ctx.fillText(xAxisLabel || 'Log [Dose] (mg/L)', originX + plotW - 140, originY + 38);

    // Y ticks: 0%, 25%, 50%, 75%, 100%
    [0, 25, 50, 75, 100].forEach(pct => {
      const py = originY - (pct / 100) * plotH;
      ctx.beginPath();
      ctx.moveTo(originX - 5, py);
      ctx.lineTo(originX + 5, py);
      ctx.strokeStyle = '#64748b';
      ctx.stroke();
      ctx.font = '10px sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText(`${pct}%`, originX - 35, py + 4);
    });

    // Draw Sigmoidal Curve: f(x) = 100 / (1 + exp(-k * (x - x0)))
    const k = parseFloat(slope) || 1;
    const x0 = parseFloat(ec50) || 10;
    const minDose = x0 - 15;
    const maxDose = x0 + 15;
    const points = [];

    for (let px = originX; px <= originX + plotW; px += 2) {
      const frac = (px - originX) / plotW;
      const xVal = minDose + frac * (maxDose - minDose);
      const yVal = 100 / (1 + Math.exp(-k * (xVal - x0) * 0.3));
      const py = originY - (yVal / 100) * plotH;
      points.push({ x: px, y: py });
    }

    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    // EC50 dashed line
    const ec50X = originX + ((x0 - minDose) / (maxDose - minDose)) * plotW;
    const ec50Y = originY - 0.5 * plotH;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ec50X, originY);
    ctx.lineTo(ec50X, ec50Y);
    ctx.lineTo(originX, ec50Y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#dc2626';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`EC50 = ${x0}`, ec50X + 8, ec50Y - 8);

    ctx.restore();
    saveHistoryState();
  };

  // Canvas Mouse / Touch Handlers
  const handleStart = (e) => {
    if (disabled) return;
    const coords = getCoordinates(e);
    setStartPos(coords);

    if (tool === 'point') {
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.beginPath();
      ctx.arc(coords.x, coords.y, lineWidth * 2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      saveHistoryState();
      return;
    }

    if (tool === 'text') {
      setClickPos(coords);
      setShowTextModal(true);
      return;
    }

    setIsDrawing(true);
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(coords.x, coords.y);
  };

  const handleMove = (e) => {
    if (!isDrawing || disabled) return;
    const coords = getCoordinates(e);
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');

    if (tool === 'pen') {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineTo(coords.x, coords.y);
      ctx.stroke();
    } else if (tool === 'eraser') {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = lineWidth * 4;
      ctx.lineCap = 'round';
      ctx.lineTo(coords.x, coords.y);
      ctx.stroke();
    }
  };

  const handleEnd = (e) => {
    if (!isDrawing) return;
    setIsDrawing(false);

    if (tool === 'line') {
      const coords = getCoordinates(e);
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(startPos.x, startPos.y);
      ctx.lineTo(coords.x, coords.y);
      ctx.stroke();
      ctx.restore();
    }

    saveHistoryState();
  };

  const handleInsertText = () => {
    if (!textPrompt.trim()) {
      setShowTextModal(false);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.max(12, lineWidth * 4)}px sans-serif`;
    ctx.fillText(textPrompt.trim(), clickPos.x, clickPos.y);
    ctx.restore();
    setTextPrompt('');
    setShowTextModal(false);
    saveHistoryState();
  };

  const handleConfirmSave = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    if (onSaveGraph) {
      onSaveGraph(dataUrl);
    }
  };

  return (
    <div className="bg-slate-900/95 border border-slate-700 rounded-3xl p-4 sm:p-5 text-white shadow-2xl space-y-4 max-w-4xl mx-auto">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center space-x-2.5">
          <span className="text-xl">📈</span>
          <div>
            <h4 className="text-sm font-black tracking-wide text-white">{title}</h4>
            <p className="text-[11px] text-slate-400">
              Customizable axes, coordinate ranges, editable data values, linear regression, and freehand drawing.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled || history.length <= 1}
            onClick={handleUndo}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 transition disabled:opacity-40 cursor-pointer"
            title="Undo last stroke"
          >
            ↩ Undo
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={handleClear}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-red-950/60 text-red-300 text-xs font-bold rounded-xl border border-red-900/40 transition cursor-pointer"
            title="Clear entire canvas"
          >
            🗑️ Clear
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl cursor-pointer"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={handleConfirmSave}
            className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-xl shadow-md transition cursor-pointer flex items-center gap-1.5"
          >
            <span>✓</span>
            <span>Attach Graph to Answer</span>
          </button>
        </div>
      </div>

      {/* Tool Palette & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-800/80 p-3 rounded-2xl border border-slate-700/60 text-xs">
        {/* Drawing Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-black uppercase text-slate-400 mr-1">Tools:</span>
          {[
            { id: 'pen', label: '✏️ Pen' },
            { id: 'line', label: '📏 Line' },
            { id: 'point', label: '📍 Point' },
            { id: 'text', label: '🔤 Label' },
            { id: 'eraser', label: '🧹 Eraser' }
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTool(t.id)}
              className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                tool === t.id
                  ? 'bg-brand-light text-white shadow-xs'
                  : 'bg-slate-700/70 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Color Palette */}
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-black uppercase text-slate-400 mr-1">Color:</span>
          {[
            { code: '#1e293b', label: 'Black' },
            { code: '#2563eb', label: 'Blue' },
            { code: '#dc2626', label: 'Red' },
            { code: '#16a34a', label: 'Green' },
            { code: '#7c3aed', label: 'Purple' }
          ].map(c => (
            <button
              key={c.code}
              type="button"
              onClick={() => setColor(c.code)}
              className={`w-6 h-6 rounded-full border-2 transition cursor-pointer ${
                color === c.code ? 'border-white scale-110 shadow-sm' : 'border-transparent opacity-80 hover:opacity-100'
              }`}
              style={{ backgroundColor: c.code }}
              title={c.label}
            />
          ))}
        </div>

        {/* Stroke Width */}
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-black uppercase text-slate-400 mr-1">Stroke:</span>
          {[
            { width: 2, label: 'Fine' },
            { width: 4, label: 'Med' },
            { width: 7, label: 'Bold' }
          ].map(w => (
            <button
              key={w.width}
              type="button"
              onClick={() => setLineWidth(w.width)}
              className={`px-2 py-0.5 rounded text-[10.5px] font-bold cursor-pointer ${
                lineWidth === w.width ? 'bg-white text-slate-900' : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {/* Axis & Coordinates Editor Toggle & Curve Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/40 p-2.5 rounded-2xl border border-slate-700/40 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAxisEditor(prev => !prev)}
            className={`px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer flex items-center gap-1.5 ${
              showAxisEditor
                ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                : 'bg-indigo-950/80 hover:bg-indigo-900 text-indigo-200 border-indigo-700/60'
            }`}
          >
            <span>⚙️</span>
            <span>{showAxisEditor ? 'Close Axis & Coordinates Editor' : 'Edit Axis Labels, Coordinates & Values'}</span>
          </button>

          <button
            type="button"
            onClick={() => renderCustomGraph()}
            className="px-2.5 py-1.5 bg-blue-900/70 hover:bg-blue-800 text-blue-200 border border-blue-700/60 rounded-xl text-xs font-bold transition cursor-pointer"
          >
            📐 Render Custom Graph
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setGraphTitle('Scatter Plot: Ozone Depletion vs Melanoma (Question 5)');
              setXAxisLabel('X (Ozone Depletion %)');
              setYAxisLabel('Y (Melanoma Incidence / 100k)');
              setXMin(0);
              setXMax(25);
              setXStep(5);
              setYMin(0);
              setYMax(10);
              setYStep(2);
              const q5Points = [
                { x: 5, y: 1, label: '(5, 1)' },
                { x: 7, y: 3, label: '(7, 3)' },
                { x: 13, y: 4, label: '(13, 4)' },
                { x: 14, y: 6, label: '(14, 6)' },
                { x: 17, y: 5, label: '(17, 5)' },
                { x: 20, y: 8, label: '(20, 8)' }
              ];
              setCoordinates(q5Points);
              renderCustomGraph(q5Points);
            }}
            className="px-2.5 py-1 bg-emerald-950/70 hover:bg-emerald-900 text-emerald-200 border border-emerald-700/60 rounded-lg text-[10.5px] font-bold transition cursor-pointer"
          >
            🔬 Preset: Q5 Ozone Scatter &amp; Line
          </button>
          <button
            type="button"
            onClick={() => drawNormalCurve('none')}
            className="px-2.5 py-1 bg-sky-950/70 hover:bg-sky-900 text-sky-200 border border-sky-700/60 rounded-lg text-[10.5px] font-bold transition cursor-pointer"
          >
            🔔 Normal Bell Curve
          </button>
        </div>
      </div>

      {/* Axis, Coordinates, and Values Interactive Customizer Panel */}
      {showAxisEditor && (
        <div className="p-4 bg-slate-800/90 border border-indigo-500/40 rounded-2xl space-y-3.5 text-xs animate-slide-up">
          <div className="flex flex-wrap items-center justify-between border-b border-slate-700 pb-2">
            <span className="font-black text-indigo-300 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <span>📊</span>
              <span>Interactive Graph Customizer: Labels, Axis Limits, and Coordinates</span>
            </span>
            <span className="text-[10px] text-slate-400">Values update instantly on canvas</span>
          </div>

          {/* Curve Type Selector Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-900 rounded-xl border border-slate-700">
            <button
              type="button"
              onClick={() => setActiveCurveMode('cartesian')}
              className={`px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                activeCurveMode === 'cartesian' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
              }`}
            >
              📐 Cartesian Axes &amp; Points
            </button>
            <button
              type="button"
              onClick={() => setActiveCurveMode('normal')}
              className={`px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                activeCurveMode === 'normal' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
              }`}
            >
              🔔 Normal Distribution Bell Curve
            </button>
            <button
              type="button"
              onClick={() => setActiveCurveMode('sigmoid')}
              className={`px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                activeCurveMode === 'sigmoid' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
              }`}
            >
              🧪 Sigmoidal / Dose-Response Curve
            </button>
          </div>

          {/* Row 1: Titles & Axis Labels */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[10.5px] font-bold text-slate-300 mb-1">Graph Title</label>
              <input
                type="text"
                value={graphTitle}
                onChange={(e) => setGraphTitle(e.target.value)}
                placeholder="e.g. Dose vs Response Curve"
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-white font-medium text-xs focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-bold text-slate-300 mb-1">X-Axis Label</label>
              <input
                type="text"
                value={xAxisLabel}
                onChange={(e) => setXAxisLabel(e.target.value)}
                placeholder="e.g. X (Dose in mg)"
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-white font-medium text-xs focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-bold text-slate-300 mb-1">Y-Axis Label</label>
              <input
                type="text"
                value={yAxisLabel}
                onChange={(e) => setYAxisLabel(e.target.value)}
                placeholder="e.g. Y (Response Rate %)"
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-white font-medium text-xs focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* NORMAL BELL CURVE CONTROLS */}
          {activeCurveMode === 'normal' && (
            <div className="bg-slate-900/80 p-3.5 rounded-xl border border-sky-500/40 space-y-3">
              <span className="text-[11px] font-black text-sky-300 uppercase tracking-wide block">
                🔔 Normal Bell Curve Parameters &amp; Shading
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Mean (μ)</label>
                  <input
                    type="number"
                    value={normalMean}
                    onChange={(e) => setNormalMean(parseFloat(e.target.value) || 0)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Std Dev (σ)</label>
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={normalStdDev}
                    onChange={(e) => setNormalStdDev(parseFloat(e.target.value) || 1)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Z-Cutoff (|Z|)</label>
                  <input
                    type="number"
                    step="0.05"
                    value={normalZCutoff}
                    onChange={(e) => setNormalZCutoff(parseFloat(e.target.value) || 1.96)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Shaded Region</label>
                  <select
                    value={normalShading}
                    onChange={(e) => setNormalShading(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  >
                    <option value="none">No Shading</option>
                    <option value="left_tail">Left Tail (Z ≤ -z)</option>
                    <option value="right_tail">Right Tail (Z ≥ +z)</option>
                    <option value="two_tails">Two Tails (|Z| ≥ z)</option>
                    <option value="middle">Center Area (-z ≤ Z ≤ +z)</option>
                  </select>
                </div>
              </div>
              <button
                type="button"
                onClick={() => drawNormalCurve(normalShading, normalMean, normalStdDev, normalZCutoff, graphTitle)}
                className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-extrabold rounded-lg text-xs shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                <span>🔔</span>
                <span>Render Normal Bell Curve to Canvas</span>
              </button>
            </div>
          )}

          {/* SIGMOIDAL DOSE-RESPONSE CONTROLS */}
          {activeCurveMode === 'sigmoid' && (
            <div className="bg-slate-900/80 p-3.5 rounded-xl border border-emerald-500/40 space-y-3">
              <span className="text-[11px] font-black text-emerald-300 uppercase tracking-wide block">
                🧪 Sigmoidal / Logistic Dose-Response Parameters
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">EC50 (Half-Max Concentration)</label>
                  <input
                    type="number"
                    value={sigmoidEC50}
                    onChange={(e) => setSigmoidEC50(parseFloat(e.target.value) || 10)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Hill Slope / Steepness</label>
                  <input
                    type="number"
                    step="0.2"
                    value={sigmoidSlope}
                    onChange={(e) => setSigmoidSlope(parseFloat(e.target.value) || 1)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => drawSigmoidCurve(sigmoidEC50, sigmoidSlope, graphTitle)}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold rounded-lg text-xs shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                <span>🧪</span>
                <span>Render Sigmoidal Curve to Canvas</span>
              </button>
            </div>
          )}

          {/* CARTESIAN AXIS LIMITS & COORDINATES */}
          {activeCurveMode === 'cartesian' && (
            <>
              {/* Row 2: Axis Limits & Steps */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-slate-900/60 p-2.5 rounded-xl border border-slate-700/60">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">X-Min</label>
                  <input
                    type="number"
                    value={xMin}
                    onChange={(e) => setXMin(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">X-Max</label>
                  <input
                    type="number"
                    value={xMax}
                    onChange={(e) => setXMax(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">X-Step</label>
                  <input
                    type="number"
                    value={xStep}
                    onChange={(e) => setXStep(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Y-Min</label>
                  <input
                    type="number"
                    value={yMin}
                    onChange={(e) => setYMin(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Y-Max</label>
                  <input
                    type="number"
                    value={yMax}
                    onChange={(e) => setYMax(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-0.5">Y-Step</label>
                  <input
                    type="number"
                    value={yStep}
                    onChange={(e) => setYStep(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-white text-xs font-bold"
                  />
                </div>
              </div>

              {/* Row 3: Add Coordinates */}
              <div className="space-y-2">
                <span className="text-[10.5px] font-bold text-slate-300 block">
                  Plotted Coordinate Points ({coordinates.length} points)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    value={newCoordX}
                    onChange={(e) => setNewCoordX(e.target.value)}
                    placeholder="X value"
                    className="w-24 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-white text-xs font-medium"
                  />
                  <input
                    type="number"
                    value={newCoordY}
                    onChange={(e) => setNewCoordY(e.target.value)}
                    placeholder="Y value"
                    className="w-24 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-white text-xs font-medium"
                  />
                  <input
                    type="text"
                    value={newCoordLabel}
                    onChange={(e) => setNewCoordLabel(e.target.value)}
                    placeholder="Label (optional)"
                    className="w-36 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-white text-xs font-medium"
                  />
                  <button
                    type="button"
                    onClick={handleAddPoint}
                    className="px-3 py-1 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-xs cursor-pointer"
                  >
                    + Add Point
                  </button>
                </div>

                {/* Coordinate chips */}
                {coordinates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {coordinates.map((pt, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-200"
                      >
                        <span className="font-mono text-red-400 font-bold">•</span>
                        <span>{pt.label || `(${pt.x}, ${pt.y})`}</span>
                        <button
                          type="button"
                          onClick={() => handleRemovePoint(idx)}
                          className="text-slate-400 hover:text-red-400 font-bold ml-1 cursor-pointer"
                          title="Remove coordinate"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Options & Action button */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-700">
            <div className="flex items-center space-x-4">
              <label className="flex items-center space-x-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={plotPoints}
                  onChange={(e) => {
                    setPlotPoints(e.target.checked);
                    setTimeout(() => renderCustomGraph(), 50);
                  }}
                  className="rounded text-indigo-600"
                />
                <span className="text-[11px] text-slate-300 font-bold">Plot Points</span>
              </label>

              <label className="flex items-center space-x-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={plotTrendline}
                  onChange={(e) => {
                    setPlotTrendline(e.target.checked);
                    setTimeout(() => renderCustomGraph(), 50);
                  }}
                  className="rounded text-indigo-600"
                />
                <span className="text-[11px] text-slate-300 font-bold">Linear Regression (Ŷ = a + bX)</span>
              </label>
            </div>

            <button
              type="button"
              onClick={() => renderCustomGraph()}
              className="px-4 py-1.5 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-extrabold rounded-xl shadow cursor-pointer"
            >
              📐 Render / Update Graph on Canvas
            </button>
          </div>
        </div>
      )}

      {/* HTML5 Canvas Drawing Area */}
      <div className="relative rounded-2xl overflow-hidden border-2 border-slate-700 bg-white shadow-inner flex items-center justify-center">
        <canvas
          ref={canvasRef}
          width={720}
          height={400}
          onMouseDown={handleStart}
          onMouseMove={handleMove}
          onMouseUp={handleEnd}
          onMouseLeave={handleEnd}
          onTouchStart={handleStart}
          onTouchMove={handleMove}
          onTouchEnd={handleEnd}
          className="cursor-crosshair w-full max-w-full touch-none select-none block"
          style={{ maxHeight: '420px', aspectRatio: '720/400' }}
        />
      </div>

      {/* Footer Instructions */}
      <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-400 px-1">
        <span>💡 Tip: Use &quot;Edit Axis Labels, Coordinates &amp; Values&quot; to configure axes and coordinates, then use drawing tools to sketch curves.</span>
        <span>Canvas auto-converts to high-res PNG for examination storage and grading.</span>
      </div>

      {/* Text insertion popup modal */}
      {showTextModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full text-slate-900 space-y-3 shadow-2xl border border-slate-200">
            <h5 className="text-sm font-black text-slate-800">Add Text Label to Canvas</h5>
            <input
              type="text"
              autoFocus
              value={textPrompt}
              onChange={(e) => setTextPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleInsertText();
                if (e.key === 'Escape') setShowTextModal(false);
              }}
              placeholder="e.g. μ=7, Z=-2, Melanoma Rate..."
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-brand-light focus:outline-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowTextModal(false)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleInsertText}
                className="px-4 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                Insert Label
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
