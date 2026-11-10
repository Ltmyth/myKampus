'use client';

import React, { useState, useEffect } from 'react';

export default function ImageLightboxModal({
  isOpen,
  onClose,
  src,
  caption = '',
  alt = 'Question Diagram',
}) {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    if (isOpen) {
      setScale(1);
      const handleKeyDown = (e) => {
        if (e.key === 'Escape') onClose();
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [isOpen, onClose]);

  if (!isOpen || !src) return null;

  const zoomIn = (e) => {
    e.stopPropagation();
    setScale((prev) => Math.min(3, prev + 0.25));
  };

  const zoomOut = (e) => {
    e.stopPropagation();
    setScale((prev) => Math.max(0.5, prev - 0.25));
  };

  const resetZoom = (e) => {
    e.stopPropagation();
    setScale(1);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-3 sm:p-6 animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      {/* Top Floating Control Bar */}
      <div
        className="w-full max-w-4xl flex items-center justify-between pb-3 text-white pointer-events-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center space-x-2">
          <span className="text-xs font-black uppercase tracking-wider bg-white/10 px-3 py-1 rounded-full border border-white/20">
            🔍 Diagram Inspection
          </span>
          <span className="text-xs font-mono opacity-75">
            {Math.round(scale * 100)}%
          </span>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={zoomIn}
            className="px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold border border-white/20 cursor-pointer"
            title="Zoom In"
          >
            ➕ Zoom In
          </button>
          <button
            type="button"
            onClick={zoomOut}
            className="px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold border border-white/20 cursor-pointer"
            title="Zoom Out"
          >
            ➖ Zoom Out
          </button>
          <button
            type="button"
            onClick={resetZoom}
            className="px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold border border-white/20 cursor-pointer"
            title="Reset Zoom"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold text-sm transition cursor-pointer"
            title="Close Lightbox (Esc)"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Main Image Container */}
      <div
        className="relative max-w-5xl max-h-[82vh] w-full flex items-center justify-center overflow-auto p-2 bg-slate-950/60 rounded-2xl border border-white/10 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={src}
          alt={caption || alt}
          style={{ transform: `scale(${scale})`, transition: 'transform 0.15s ease-out' }}
          className="max-h-[75vh] max-w-full object-contain rounded-xl shadow-lg bg-white/5 p-1"
        />
      </div>

      {/* Bottom Caption */}
      {caption && (
        <div
          className="mt-3 px-4 py-1.5 bg-black/60 rounded-xl border border-white/15 text-white text-xs font-medium text-center max-w-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {caption}
        </div>
      )}
    </div>
  );
}

