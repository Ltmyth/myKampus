'use client';

import { useState, useEffect } from 'react';

export default function NetworkStatusNotifier() {
  const [alert, setAlert] = useState(null);
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      setAlert({
        type: 'success',
        title: 'Connection Restored',
        message: 'Back online. All services are responsive.',
        autoHide: true,
      });
      setTimeout(() => setAlert(null), 3500);
    };

    const handleOffline = () => {
      setIsOffline(true);
      setAlert({
        type: 'error',
        title: 'Network Disconnected',
        message: 'You are currently offline. Please check your internet connection.',
        autoHide: false,
      });
    };

    const handleNetworkAlert = (e) => {
      const detail = e.detail || {};
      setAlert({
        type: detail.isTimeout ? 'warning' : 'error',
        title: detail.isTimeout ? 'Connection Timeout' : 'Connection Notice',
        message: detail.message || 'Connecting to server. Please check your network connection and retry...',
        autoHide: false,
      });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('ciu:network-alert', handleNetworkAlert);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOffline(true);
      setAlert({
        type: 'error',
        title: 'Offline Mode',
        message: 'No internet connection detected.',
        autoHide: false,
      });
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('ciu:network-alert', handleNetworkAlert);
    };
  }, []);

  if (!alert) return null;

  const isWarning = alert.type === 'warning';
  const isSuccess = alert.type === 'success';

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[99999] w-[92%] max-w-lg animate-slide-down">
      <div className={`backdrop-blur-md rounded-2xl p-3.5 shadow-2xl border transition-all ${
        isSuccess
          ? 'bg-emerald-900/90 border-emerald-500/40 text-emerald-100'
          : isWarning
          ? 'bg-amber-950/95 border-amber-500/50 text-amber-100'
          : 'bg-rose-950/95 border-rose-500/50 text-rose-100'
      }`}>
        <div className="flex items-start space-x-3">
          <div className="flex-shrink-0 mt-0.5">
            {isSuccess ? (
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                ✓
              </span>
            ) : isWarning ? (
              <span className="relative flex h-5 w-5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-5 w-5 bg-amber-500 text-[10px] font-bold text-amber-950 items-center justify-center">!</span>
              </span>
            ) : (
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-rose-500/20 text-rose-400 font-bold text-xs">
                ✕
              </span>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="text-xs font-bold tracking-tight uppercase">
              {alert.title}
            </h4>
            <p className="text-[11px] leading-relaxed mt-0.5 opacity-90">
              {alert.message}
            </p>
          </div>
          <div className="flex items-center space-x-1.5 flex-shrink-0">
            <button
              onClick={() => window.location.reload()}
              className="text-[10px] font-bold px-2.5 py-1 bg-white/10 hover:bg-white/20 rounded-lg transition-colors cursor-pointer"
              title="Refresh and retry"
            >
              Retry
            </button>
            <button
              onClick={() => setAlert(null)}
              className="text-[14px] leading-none px-2 py-1 text-white/60 hover:text-white transition-colors cursor-pointer"
              title="Dismiss"
            >
              ×
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
