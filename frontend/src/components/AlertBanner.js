'use client';

import React from 'react';

/**
 * AlertBanner: Standardized color-coded notification banner
 * Supports:
 * - 'critical' / 'error': Crimson / Red theme with high-contrast icon and border
 * - 'warning': Amber / Orange theme for notices, grace periods, tab switches, and warnings
 * - 'info': Sky / Blue theme for instructions, timetable notes, and guides
 * - 'success': Emerald theme for successful completions and confirmations
 */
export default function AlertBanner({
  type = 'info',
  title = '',
  message = '',
  children = null,
  action = null,
  onClose = null,
  className = '',
}) {
  const isCritical = type === 'critical' || type === 'error';
  const isWarning = type === 'warning' || type === 'notice';
  const isSuccess = type === 'success';

  const theme = isCritical
    ? {
        container: 'bg-red-50/90 border-red-300 text-red-950',
        badge: 'bg-red-100 text-red-800 border-red-200',
        iconBg: 'bg-red-600 text-white',
        icon: '🛑',
        borderLeft: 'border-l-4 border-l-red-600',
      }
    : isWarning
    ? {
        container: 'bg-amber-50/90 border-amber-300 text-amber-950',
        badge: 'bg-amber-100 text-amber-900 border-amber-200',
        iconBg: 'bg-amber-500 text-white',
        icon: '⚠️',
        borderLeft: 'border-l-4 border-l-amber-500',
      }
    : isSuccess
    ? {
        container: 'bg-emerald-50/90 border-emerald-300 text-emerald-950',
        badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        iconBg: 'bg-emerald-600 text-white',
        icon: '✓',
        borderLeft: 'border-l-4 border-l-emerald-600',
      }
    : {
        container: 'bg-sky-50/90 border-sky-300 text-sky-950',
        badge: 'bg-sky-100 text-sky-800 border-sky-200',
        iconBg: 'bg-sky-600 text-white',
        icon: 'ℹ️',
        borderLeft: 'border-l-4 border-l-sky-600',
      };

  return (
    <div
      className={`p-3.5 sm:p-4 rounded-2xl border shadow-xs transition-all flex items-start gap-3 relative ${theme.container} ${theme.borderLeft} ${className}`}
      role="alert"
    >
      {/* Icon Badge */}
      <div
        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold shadow-2xs ${theme.iconBg}`}
      >
        {theme.icon}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0 text-xs">
        {title && (
          <h5 className="font-extrabold uppercase tracking-wide mb-0.5 flex items-center gap-2">
            <span>{title}</span>
            <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase tracking-wider border ${theme.badge}`}>
              {isCritical ? 'Critical' : isWarning ? 'Notice' : isSuccess ? 'Success' : 'Information'}
            </span>
          </h5>
        )}
        {message && (
          <p className="font-medium leading-relaxed opacity-95">
            {message}
          </p>
        )}
        {children}
        {action && <div className="mt-2.5">{action}</div>}
      </div>

      {/* Close button if provided */}
      {onClose && (
        <button
          onClick={onClose}
          className="text-slate-400 hover:text-slate-700 transition-colors text-xs font-bold p-1 rounded-md cursor-pointer ml-1"
          aria-label="Dismiss alert"
        >
          ✕
        </button>
      )}
    </div>
  );
}

