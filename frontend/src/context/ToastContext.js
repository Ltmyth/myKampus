'use client';

import React, { createContext, useContext, useState, useCallback } from 'react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(({ type = 'info', title, message, duration = 4500 }) => {
    const id = Date.now() + Math.random().toString(36).substring(2, 9);
    const newToast = { id, type, title, message };
    setToasts((prev) => [...prev.slice(-4), newToast]); // Keep at most 5 toasts visible

    if (duration > 0) {
      setTimeout(() => {
        removeToast(id);
      }, duration);
    }
    return id;
  }, [removeToast]);

  const success = useCallback((message, title = 'Success') => {
    return showToast({ type: 'success', title, message });
  }, [showToast]);

  const error = useCallback((message, title = 'Error') => {
    return showToast({ type: 'error', title, message });
  }, [showToast]);

  const warning = useCallback((message, title = 'Notice') => {
    return showToast({ type: 'warning', title, message });
  }, [showToast]);

  const info = useCallback((message, title = 'Information') => {
    return showToast({ type: 'info', title, message });
  }, [showToast]);

  return (
    <ToastContext.Provider value={{ showToast, removeToast, success, error, warning, info }}>
      {children}
      {/* Toast Notification Container */}
      <div
        className="fixed top-4 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-3 sm:px-0"
        aria-live="assertive"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-2xl p-4 shadow-xl border backdrop-blur-md transition-all duration-300 animate-slide-in flex items-start gap-3 relative overflow-hidden ${
              t.type === 'success'
                ? 'bg-slate-900/95 border-emerald-500/60 text-emerald-100 shadow-emerald-950/30'
                : t.type === 'error'
                ? 'bg-slate-900/95 border-rose-500/60 text-rose-100 shadow-rose-950/30'
                : t.type === 'warning'
                ? 'bg-slate-900/95 border-amber-500/60 text-amber-100 shadow-amber-950/30'
                : 'bg-slate-900/95 border-sky-500/60 text-sky-100 shadow-sky-950/30'
            }`}
          >
            {/* Severity Accent Glow Line */}
            <div
              className={`absolute left-0 top-0 bottom-0 w-1.5 ${
                t.type === 'success'
                  ? 'bg-emerald-400'
                  : t.type === 'error'
                  ? 'bg-rose-500'
                  : t.type === 'warning'
                  ? 'bg-amber-400'
                  : 'bg-sky-400'
              }`}
            />

            {/* Severity Icon */}
            <div
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 text-xs font-bold ${
                t.type === 'success'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : t.type === 'error'
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  : t.type === 'warning'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
              }`}
            >
              {t.type === 'success' ? '✓' : t.type === 'error' ? '✕' : t.type === 'warning' ? '⚠️' : 'ℹ️'}
            </div>

            {/* Message Body */}
            <div className="flex-1 min-w-0 pr-4">
              {t.title && (
                <h5 className="text-xs font-extrabold uppercase tracking-wider mb-0.5 text-white">
                  {t.title}
                </h5>
              )}
              <p className="text-xs font-medium leading-relaxed opacity-90 break-words">
                {t.message}
              </p>
            </div>

            {/* Close Button */}
            <button
              onClick={() => removeToast(t.id)}
              className="text-white/40 hover:text-white transition-colors text-xs font-bold p-1 rounded-md cursor-pointer absolute top-2 right-2"
              aria-label="Dismiss notification"
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    // Fallback if rendered outside provider: no-op without crashing
    return {
      showToast: () => {},
      removeToast: () => {},
      success: () => {},
      error: () => {},
      warning: () => {},
      info: () => {},
    };
  }
  return context;
}
