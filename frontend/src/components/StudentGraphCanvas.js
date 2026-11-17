'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';

/**
 * StudentGraphCanvas
 * Interactive HTML5 Canvas tool enabling candidates to draw, plot, sketch,
 * and submit mathematical, statistical, and epidemiological graphs:
 * - Normal Distribution (Bell curves with μ and σ markings)
 * - Coordinate Axes & Grids (Cartesian X-Y planes)
 * - Scatter Plots & Regression Lines
 * - Freehand drawings, straight lines, points, and text labels
 * - Undo, Eraser, Clear, and 1-Click Export to PNG Data URL
 */
export default function StudentGraphCanvas({
  initialImage = null,
  onSaveGraph,
  onCancel,
  disabled = false,
  title = 'Student Graph & Drawing Canvas'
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
  const [scatterPoints, setScatterPoints] = useState([]);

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
    setScatterPoints([]);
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

  // Preset 1: Draw Cartesian Coordinate Axes (X and Y with arrows and grid)
  const drawCartesianAxes = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const originX = 70;
    const originY = h - 50;

    ctx.save();
    // Grid lines
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    for (let x = originX; x < w - 20; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 20);
      ctx.lineTo(x, originY);
      ctx.stroke();
    }
    for (let y = originY; y > 20; y -= 40) {
      ctx.beginPath();
      ctx.moveTo(originX, y);
      ctx.lineTo(w - 20, y);
      ctx.stroke();
    }

    // Main Axes
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.5;

    // Y Axis (vertical)
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(originX, 20);
    ctx.stroke();

    // Arrow Y
    ctx.beginPath();
    ctx.moveTo(originX - 6, 28);
    ctx.lineTo(originX, 16);
    ctx.lineTo(originX + 6, 28);
    ctx.fillStyle = '#334155';
    ctx.fill();

    // X Axis (horizontal)
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(w - 20, originY);
    ctx.stroke();

    // Arrow X
    ctx.beginPath();
    ctx.moveTo(w - 28, originY - 6);
    ctx.lineTo(w - 16, originY);
    ctx.lineTo(w - 28, originY + 6);
    ctx.fillStyle = '#334155';
    ctx.fill();

    // Labels
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('Y (Outcome / Frequency)', originX + 12, 32);
    ctx.fillText('X (Variable / Depletion Rate)', w - 180, originY + 32);
    ctx.fillText('0', originX - 16, originY + 16);

    // Tick marks on X
    let tickVal = 5;
    for (let x = originX + 60; x < w - 40; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, originY - 4);
      ctx.lineTo(x, originY + 4);
      ctx.stroke();
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText(String(tickVal), x - 6, originY + 18);
      tickVal += 5;
    }

    // Tick marks on Y
    let yTickVal = 2;
    for (let y = originY - 50; y > 40; y -= 50) {
      ctx.beginPath();
      ctx.moveTo(originX - 4, y);
      ctx.lineTo(originX + 4, y);
      ctx.stroke();
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText(String(yTickVal), originX - 24, y + 4);
      yTickVal += 2;
    }

    ctx.restore();
    saveHistoryState();
  };

  // Preset 2: Draw Normal Distribution Bell Curve (with μ, ±1σ, ±2σ, ±3σ)
  const drawNormalCurve = (shadeRegion = 'none') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const baselineY = h - 65;
    const centerX = w / 2;
    const sigmaPx = 90; // pixels per standard deviation

    ctx.save();

    // Baseline
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(40, baselineY);
    ctx.lineTo(w - 40, baselineY);
    ctx.stroke();

    // Draw Bell Curve Formula: f(x) = exp(-0.5 * ((x - mu)/sigma)^2)
    const points = [];
    for (let px = 40; px <= w - 40; px += 2) {
      const z = (px - centerX) / sigmaPx;
      const heightVal = Math.exp(-0.5 * z * z);
      const py = baselineY - (heightVal * (h - 130));
      points.push({ x: px, y: py, z });
    }

    // Optional Shading (e.g. Z < -2 or -1.5 < Z < 2.5)
    if (shadeRegion === 'left_tail') {
      // Shading Z < -2
      ctx.fillStyle = 'rgba(239, 68, 68, 0.25)'; // light red
      ctx.beginPath();
      ctx.moveTo(40, baselineY);
      points.filter(p => p.z <= -2.0).forEach(p => ctx.lineTo(p.x, p.y));
      const z2px = centerX - (2 * sigmaPx);
      ctx.lineTo(z2px, baselineY);
      ctx.closePath();
      ctx.fill();
    } else if (shadeRegion === 'middle') {
      // Shading -1.5 < Z < 2.5
      ctx.fillStyle = 'rgba(37, 99, 235, 0.25)'; // light blue
      ctx.beginPath();
      const z1px = centerX - (1.5 * sigmaPx);
      const z2px = centerX + (2.5 * sigmaPx);
      ctx.moveTo(z1px, baselineY);
      points.filter(p => p.z >= -1.5 && p.z <= 2.5).forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(z2px, baselineY);
      ctx.closePath();
      ctx.fill();
    }

    // Draw Curve Stroke
    ctx.strokeStyle = '#0284c7'; // Brand light blue
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    // Center Mean Line (μ)
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(centerX, baselineY);
    ctx.lineTo(centerX, baselineY - (h - 130));
    ctx.stroke();
    ctx.setLineDash([]);

    // μ label
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('μ (Mean)', centerX - 24, baselineY + 22);

    // Standard deviation ticks and labels: -3σ, -2σ, -1σ, 0, +1σ, +2σ, +3σ
    const tickLabels = [
      { z: -3, lbl: '-3σ' },
      { z: -2, lbl: '-2σ (Z=-2)' },
      { z: -1, lbl: '-1σ' },
      { z: 1, lbl: '+1σ' },
      { z: 2, lbl: '+2σ' },
      { z: 3, lbl: '+3σ' },
    ];

    tickLabels.forEach(t => {
      const tx = centerX + (t.z * sigmaPx);
      if (tx >= 40 && tx <= w - 40) {
        ctx.beginPath();
        ctx.moveTo(tx, baselineY - 6);
        ctx.lineTo(tx, baselineY + 6);
        ctx.strokeStyle = '#475569';
        ctx.stroke();

        ctx.font = '10px sans-serif';
        ctx.fillStyle = '#475569';
        ctx.fillText(t.lbl, tx - 16, baselineY + 22);
      }
    });

    // Title banner
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#0f172a';
    ctx.fillText('Normal Distribution Curve: f(x) ~ N(μ, σ²)', 50, 36);

    ctx.restore();
    saveHistoryState();
  };

  // Preset 3: Plot Scatter Data (e.g. Ozone vs Melanoma from Question 5)
  const drawOzoneMelanomaPreset = () => {
    drawCartesianAxes();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const originX = 70;
    const originY = canvas.height - 50;

    // Data from Question 5:
    // Ozone (X): 5, 7, 13, 14, 17, 20
    // Melanoma (Y): 1, 3, 4, 6, 5, 8
    const dataPairs = [
      { xVal: 5, yVal: 1 },
      { xVal: 7, yVal: 3 },
      { xVal: 13, yVal: 4 },
      { xVal: 14, yVal: 6 },
      { xVal: 17, yVal: 5 },
      { xVal: 20, yVal: 8 }
    ];

    ctx.save();
    // Plot points
    dataPairs.forEach(pt => {
      // Scale: 1 unit on X = 12px; 1 unit on Y = 25px
      const px = originX + (pt.xVal * 12);
      const py = originY - (pt.yVal * 25);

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
      ctx.fillText(`(${pt.xVal}, ${pt.yVal})`, px + 8, py - 4);
    });

    // Draw Regression Line: Y = 0.887X - 1.25 approx
    const pStart = { x: originX + (4 * 12), y: originY - (1 * 25) };
    const pEnd = { x: originX + (21 * 12), y: originY - (8.5 * 25) };
    ctx.beginPath();
    ctx.moveTo(pStart.x, pStart.y);
    ctx.lineTo(pEnd.x, pEnd.y);
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#1d4ed8';
    ctx.fillText('Regression Line: Ŷ = a + bX', originX + 80, originY - 180);

    ctx.restore();
    saveHistoryState();
  };

  // Canvas Mouse / Touch Handlers
  const handleStart = (e) => {
    if (disabled) return;
    const coords = getCoordinates(e);
    setStartPos(coords);

    if (tool === 'point') {
      // Draw point immediately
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
      setScatterPoints(prev => [...prev, coords]);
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
              Draw curves, sketch coordinate axes, plot scatter points, or add Normal Bell distributions.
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

      {/* 1-Click Biostatistics & Mathematical Curve Presets */}
      <div className="flex flex-wrap items-center gap-2 bg-slate-800/40 p-2.5 rounded-2xl border border-slate-700/40 text-xs">
        <span className="text-[10px] font-black uppercase text-brand-light mr-1">
          📊 1-Click Curve Presets:
        </span>
        <button
          type="button"
          onClick={() => drawNormalCurve('none')}
          className="px-2.5 py-1 bg-sky-950/70 hover:bg-sky-900 text-sky-200 border border-sky-700/60 rounded-lg text-[11px] font-bold transition cursor-pointer"
        >
          🔔 Normal Distribution Curve
        </button>
        <button
          type="button"
          onClick={() => drawNormalCurve('left_tail')}
          className="px-2.5 py-1 bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-700/60 rounded-lg text-[11px] font-bold transition cursor-pointer"
        >
          📉 Normal Tail Shaded (Z &lt; -2)
        </button>
        <button
          type="button"
          onClick={() => drawNormalCurve('middle')}
          className="px-2.5 py-1 bg-blue-950/70 hover:bg-blue-900 text-blue-200 border border-blue-700/60 rounded-lg text-[11px] font-bold transition cursor-pointer"
        >
          📊 Normal Middle Shaded (-1.5 &lt; Z &lt; 2.5)
        </button>
        <button
          type="button"
          onClick={drawCartesianAxes}
          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 rounded-lg text-[11px] font-bold transition cursor-pointer"
        >
          📐 X-Y Coordinate Axes Grid
        </button>
        <button
          type="button"
          onClick={drawOzoneMelanomaPreset}
          className="px-2.5 py-1 bg-emerald-950/70 hover:bg-emerald-900 text-emerald-200 border border-emerald-700/60 rounded-lg text-[11px] font-bold transition cursor-pointer"
        >
          🔬 Scatter Plot + Regression Line (Q5 Ozone)
        </button>
      </div>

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
        <span>💡 Tip: Click on preset to generate standard curves, then use pen/points to mark values and labels.</span>
        <span>Canvas auto-converts to high-res PNG for examiner evaluation.</span>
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

