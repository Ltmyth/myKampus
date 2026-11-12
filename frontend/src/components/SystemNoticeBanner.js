'use client';

import { useState, useEffect } from 'react';
import { getSystemNotice } from '@/lib/api';

export default function SystemNoticeBanner({ variant = 'login' }) {
  const [notice, setNotice] = useState(null);
  const [minimized, setMinimized] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchNotice = async () => {
    try {
      const data = await getSystemNotice();
      if (data && data.is_active) {
        setNotice(data);
      } else {
        setNotice(null);
      }
    } catch (e) {
      // Quiet fail if backend is unreachable; network notifier handles failure
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchNotice();
    // Poll notice every 45s while on page to reflect admin changes in real time
    const interval = setInterval(fetchNotice, 45000);
    return () => clearInterval(interval);
  }, []);

  if (!notice || !notice.is_active) return null;

  const type = notice.notice_type || 'warning';
  const isCritical = type === 'critical';
  const isInfo = type === 'info';

  const themeClasses = isCritical
    ? {
        container: 'bg-gradient-to-r from-red-950/95 via-rose-900/95 to-red-950/95 border-red-500/50 text-red-100 shadow-red-950/40',
        badge: 'bg-red-500/20 text-red-300 border border-red-500/30',
        dot: 'bg-red-500',
        iconBg: 'bg-red-500/20 text-red-300',
        btn: 'hover:bg-red-800/40 text-red-300',
      }
    : isInfo
    ? {
        container: 'bg-gradient-to-r from-sky-950/95 via-blue-900/95 to-sky-950/95 border-sky-500/50 text-sky-100 shadow-sky-950/40',
        badge: 'bg-sky-500/20 text-sky-300 border border-sky-500/30',
        dot: 'bg-sky-400',
        iconBg: 'bg-sky-500/20 text-sky-300',
        btn: 'hover:bg-sky-800/40 text-sky-300',
      }
    : {
        container: 'bg-gradient-to-r from-amber-950/95 via-orange-950/95 to-amber-950/95 border-amber-500/50 text-amber-100 shadow-amber-950/40',
        badge: 'bg-amber-500/20 text-amber-300 border border-amber-500/30',
        dot: 'bg-amber-400',
        iconBg: 'bg-amber-500/20 text-amber-300',
        btn: 'hover:bg-amber-800/40 text-amber-300',
      };

  if (minimized) {
    return (
      <div className={`w-full mb-4 animate-fade-in`}>
        <div className={`backdrop-blur-md rounded-xl px-4 py-2 flex items-center justify-between border shadow-lg ${themeClasses.container}`}>
          <div className="flex items-center space-x-2.5">
            <span className="relative flex h-2.5 w-2.5">
              <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${themeClasses.dot}`}></span>
              <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${themeClasses.dot}`}></span>
            </span>
            <span className="text-xs font-bold uppercase tracking-wider">{notice.title || 'System Update in Progress'}</span>
          </div>
          <button
            onClick={() => setMinimized(false)}
            className={`text-[11px] font-semibold underline px-2 py-0.5 rounded transition-all cursor-pointer ${themeClasses.btn}`}
          >
            Show Details
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`w-full mb-4 animate-slide-down`}>
      <div className={`backdrop-blur-md rounded-2xl p-4 sm:p-5 border shadow-2xl relative overflow-hidden transition-all ${themeClasses.container}`}>
        {/* Subtle patterned background */}
        <div className="absolute -right-8 -bottom-8 opacity-10 pointer-events-none">
          <svg xmlns="http://www.w3.org/2000/svg" className="w-36 h-36" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </div>

        <div className="flex items-start space-x-3.5 relative z-10">
          <div className={`p-2.5 rounded-xl flex-shrink-0 ${themeClasses.iconBg}`}>
            {isCritical ? (
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6 animate-spin-slow" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            )}
          </div>

          <div className="flex-1 min-w-0 pr-6">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className={`inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${themeClasses.badge}`}>
                <span className={`h-1.5 w-1.5 rounded-full animate-ping ${themeClasses.dot}`}></span>
                <span>{isCritical ? 'Restricted Maintenance' : isInfo ? 'System Notice' : 'System Updating'}</span>
              </span>
              {notice.is_blocking && (
                <span className="bg-red-500/20 border border-red-500/40 text-red-200 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                  Logins Temporarily Locked
                </span>
              )}
            </div>

            <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
              {notice.title || 'System Update in Progress'}
            </h3>

            <p className="text-xs sm:text-[13px] leading-relaxed mt-1 text-white/90 font-medium whitespace-pre-line">
              {notice.message}
            </p>

            {notice.updated_at && (
              <p className="text-[10px] text-white/50 mt-2 font-mono" suppressHydrationWarning>
                Notice updated: {new Date(notice.updated_at).toLocaleString('en-UG', { timeZone: 'Africa/Kampala' })} EAT
              </p>
            )}
          </div>

          <button
            onClick={() => setMinimized(true)}
            className={`absolute top-3 right-3 text-white/60 hover:text-white p-1 rounded-lg transition-colors cursor-pointer text-xs`}
            title="Minimize Notice"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
