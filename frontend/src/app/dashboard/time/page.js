'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api, formatUgandanTime } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import AlertBanner from '@/components/AlertBanner';

export default function SystemTimeSyncPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { success: showToastSuccess, warning: showToastWarning, error: showToastError } = useToast();
  const isExecutive = ['dvc', 'vc', 'dean'].includes(user?.role);

  // Clocks state
  const [mounted, setMounted] = useState(false);
  const [localDate, setLocalDate] = useState(new Date());
  const [serverDate, setServerDate] = useState(null);
  const [clockSkewMs, setClockSkewMs] = useState(0); // clientNow + clockSkewMs = serverNow
  const [serverData, setServerData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [testingPing, setTestingPing] = useState(false);
  const [pingLatencyMs, setPingLatencyMs] = useState(null);
  const [diagnosticResult, setDiagnosticResult] = useState(null);
  const [selectedOsTab, setSelectedOsTab] = useState('windows'); // 'windows' | 'mac' | 'linux' | 'mobile'

  // Assessment time conflict simulator state
  const [simExamTimeEAT, setSimExamTimeEAT] = useState('09:00');
  const [simExamDurationMins, setSimExamDurationMins] = useState(180);

  // Mount safety
  useEffect(() => {
    setMounted(true);
  }, []);

  // Auto-detect user OS on client
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const ua = window.navigator.userAgent.toLowerCase();
      if (ua.includes('win')) setSelectedOsTab('windows');
      else if (ua.includes('mac')) setSelectedOsTab('mac');
      else if (ua.includes('linux') || ua.includes('ubuntu')) setSelectedOsTab('linux');
      else if (ua.includes('android') || ua.includes('iphone') || ua.includes('ipad')) setSelectedOsTab('mobile');
    }
  }, []);

  // Live 1-second ticker for local and server clocks
  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      setLocalDate(now);
      if (serverDate) {
        setServerDate(new Date(now.getTime() + clockSkewMs));
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [serverDate, clockSkewMs]);

  // Primary diagnostic probe function
  const runDiagnostic = useCallback(async (isManual = false) => {
    if (isManual) setTestingPing(true);
    const startPing = performance.now();
    try {
      const clientNow = Date.now();
      const clientTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown';
      const clientOffsetMins = -new Date().getTimezoneOffset(); // e.g. +180 for EAT, 0 for GMT

      // Send client time payload to backend diagnostic endpoint
      const res = await api.post('/server-time/', {
        client_timestamp_ms: clientNow,
        client_timezone: clientTz,
        client_offset_minutes: clientOffsetMins,
      });

      const endPing = performance.now();
      const latency = Math.round(endPing - startPing);
      setPingLatencyMs(latency);

      if (res && res.timestamp_ms) {
        // Half of RTT is estimated network transit delay
        const halfRtt = latency / 2;
        const estimatedServerNow = res.timestamp_ms + halfRtt;
        const computedSkew = estimatedServerNow - Date.now();

        setClockSkewMs(computedSkew);
        setServerDate(new Date(Date.now() + computedSkew));
        setServerData(res);

        const diag = res.diagnostic || {};
        setDiagnosticResult({
          ...diag,
          rtt_ms: latency,
          estimated_skew_ms: Math.round(computedSkew),
        });

        if (isManual) {
          if (diag.severity === 'critical') {
            showToastError(diag.status_message || 'Critical clock drift detected! Please sync your system time.', 'Clock Skew Alert');
          } else if (diag.severity === 'warning') {
            showToastWarning(diag.status_message || 'Moderate clock drift detected.', 'Clock Notice');
          } else if (diag.severity === 'notice') {
            showToastWarning(diag.status_message || 'Timezone offset detected in comparison to EAT.', 'Timezone Offset Notice');
          } else {
            showToastSuccess('Your device clock is perfectly synchronized with CIU Examination Server (EAT).', 'Clock Synchronized');
          }
        }
      }
    } catch (err) {
      console.error('Time diagnostic error:', err);
      if (isManual) {
        showToastError('Failed to probe server time. Please check your internet connection.', 'Diagnostic Error');
      }
    } finally {
      setLoading(false);
      if (isManual) setTestingPing(false);
    }
  }, [showToastError, showToastSuccess, showToastWarning]);

  // Initial load
  useEffect(() => {
    runDiagnostic(false);
  }, [runDiagnostic]);

  // Derived values for local device
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown Local Timezone';
  const localOffsetMins = -localDate.getTimezoneOffset();
  const localOffsetSign = localOffsetMins >= 0 ? '+' : '-';
  const localOffsetHours = Math.floor(Math.abs(localOffsetMins) / 60).toString().padStart(2, '0');
  const localOffsetRemainingMins = (Math.abs(localOffsetMins) % 60).toString().padStart(2, '0');
  const localUtcOffsetStr = `UTC${localOffsetSign}${localOffsetHours}:${localOffsetRemainingMins}`;

  // Time difference in hours between EAT (+180) and Local
  const eatOffsetMins = 180;
  const tzDiffMins = eatOffsetMins - localOffsetMins;
  const tzDiffHours = tzDiffMins / 60;

  // Drift in seconds
  const driftSec = diagnosticResult?.drift_seconds ?? (clockSkewMs / 1000);
  const absDriftSec = Math.abs(driftSec);

  // Status computation
  const isCriticalDrift = absDriftSec > 60;
  const isModerateDrift = absDriftSec > 5 && absDriftSec <= 60;
  const isTimezoneMismatch = tzDiffMins !== 0;

  // Format digital clock strings
  const formatTimeDigits = (date, tz = null) => {
    if (!date) return '--:--:--';
    try {
      return date.toLocaleTimeString('en-GB', {
        timeZone: tz || undefined,
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return date.toLocaleTimeString();
    }
  };

  const formatDateString = (date, tz = null) => {
    if (!date) return 'Loading date...';
    try {
      return date.toLocaleDateString('en-GB', {
        timeZone: tz || undefined,
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
    } catch {
      return date.toLocaleDateString();
    }
  };

  // Assessment conflict simulation calculations
  const calculateSimulatedLocalTime = () => {
    const [hStr, mStr] = simExamTimeEAT.split(':');
    const h = parseInt(hStr || '9', 10);
    const m = parseInt(mStr || '0', 10);

    // EAT date today with target hours
    const dEAT = new Date();
    // Convert target EAT to UTC by subtracting 3 hours (180 mins)
    const targetUtcMs = Date.UTC(dEAT.getUTCFullYear(), dEAT.getUTCMonth(), dEAT.getUTCDate(), h - 3, m, 0);
    const localStartObj = new Date(targetUtcMs);
    const localEndObj = new Date(targetUtcMs + simExamDurationMins * 60 * 1000);

    return {
      eatStart: `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} EAT`,
      localStart: localStartObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }),
      localEnd: localEndObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }),
      isSameDay: localStartObj.getDate() === dEAT.getDate(),
    };
  };

  const simResult = calculateSimulatedLocalTime();

  return (
    <div className="space-y-6 w-full animate-fade-in p-2 sm:p-4">
      {/* Welcome Banner */}
      {user && (
        <div className="bg-gradient-to-r from-brand-dark via-brand-medium to-brand-light rounded-3xl p-6 md:p-8 text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between border border-white/10 relative overflow-hidden">
          <div className="absolute right-0 top-0 w-80 h-80 bg-white/5 rounded-full -mr-20 -mt-20 pointer-events-none"></div>
          
          <div className="space-y-2 z-10">
            <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight">Welcome, {user.first_name || user.username}!</h2>
            <p className="text-white/80 text-sm max-w-md font-light">
              Logged in as <span className="font-semibold text-brand-emerald capitalize">{user.role === 'faculty_admin' ? 'Faculty Secretary' : user.role?.replace('_', ' ')}</span>. Manage academic timetables, course exams, and tests.
            </p>
          </div>
          
          <div className="mt-4 md:mt-0 flex flex-wrap gap-2.5 z-10">
            {user.role === 'student' && (
              <>
                <button onClick={() => router.push('/dashboard/exams')} className="px-5 py-2.5 bg-brand-emerald hover:bg-brand-emerald/90 text-brand-dark rounded-xl font-bold text-sm shadow-md transition-all active:scale-[0.98] cursor-pointer">
                  Take Exam
                </button>
                <button onClick={() => router.push('/dashboard/faculty')} className="px-5 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl font-semibold text-sm border border-white/15 transition-all cursor-pointer">
                  View Class Timetable
                </button>
              </>
            )}
            {user.role === 'lecturer' && (
              <>
                <button onClick={() => router.push('/dashboard/exams')} className="px-5 py-2.5 bg-brand-emerald hover:bg-brand-emerald/90 text-brand-dark rounded-xl font-bold text-sm shadow-md transition-all active:scale-[0.98] cursor-pointer">
                  Create Exam / Test
                </button>
              </>
            )}
            {user.role === 'faculty_admin' && (
              <button onClick={() => router.push('/dashboard/faculty')} className="px-5 py-2.5 bg-brand-emerald hover:bg-brand-emerald/90 text-brand-dark rounded-xl font-bold text-sm shadow-md transition-all active:scale-[0.98] cursor-pointer">
                Manage Class Timetables
              </button>
            )}
            {user.role === 'registrar' && (
              <button onClick={() => router.push('/dashboard/exams')} className="px-5 py-2.5 bg-brand-emerald hover:bg-brand-emerald/90 text-brand-dark rounded-xl font-bold text-sm shadow-md transition-all active:scale-[0.98] cursor-pointer">
                Manage Exam Timetables
              </button>
            )}
            {(user.role === 'admin' || user.role === 'platform_coordinator') && (
              <button onClick={() => router.push('/dashboard/admin')} className="px-5 py-2.5 bg-brand-emerald hover:bg-brand-emerald/90 text-brand-dark rounded-xl font-bold text-sm shadow-md transition-all active:scale-[0.98] cursor-pointer">
                Manage Users & Audit Logs
              </button>
            )}
            {isExecutive && (
              <button onClick={() => router.push('/dashboard/reports')} className="px-5 py-2.5 bg-brand-emerald hover:bg-brand-emerald/90 text-brand-dark rounded-xl font-bold text-sm shadow-md transition-all active:scale-[0.98] cursor-pointer">
                View Academic Analytics
              </button>
            )}
          </div>
        </div>
      )}

      {/* 1. Header Banner */}
      <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-start space-x-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-800 to-emerald-600 text-white flex items-center justify-center text-2xl font-black shadow-sm shrink-0">
              🕒
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                  System Time, Server Time &amp; Ugandan Time Comparison
                </h1>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  isCriticalDrift
                    ? 'bg-red-50 text-red-800 border-red-300 animate-pulse'
                    : isModerateDrift
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : isTimezoneMismatch
                    ? 'bg-blue-50 text-blue-800 border-blue-300'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                }`}>
                  {isCriticalDrift
                    ? '🔴 Wrong System Time'
                    : isModerateDrift
                    ? '⚠️ Minor Clock Drift'
                    : isTimezoneMismatch
                    ? 'ℹ️ Timezone Difference'
                    : '🟢 Clock Synchronized'}
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-1 leading-relaxed">
                Compare your local device system time, the CIU application server time, and official Ugandan Standard Time (Kampala EAT, UTC+3) to eliminate time discrepancies, clock drift, and assessment scheduling conflicts.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => runDiagnostic(true)}
              disabled={testingPing}
              className="px-4 py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-2 cursor-pointer disabled:opacity-50"
            >
              <span>{testingPing ? '⏳ Checking Ping...' : '⚡ Test Clock Sync'}</span>
            </button>
          </div>
        </div>

        {/* Dynamic Alert Banner based on clock status */}
        {isCriticalDrift ? (
          <AlertBanner
            type="critical"
            title="CRITICAL CLOCK DRIFT: ACTION REQUIRED"
            message={`Your device clock is off by ${Math.round(absDriftSec)} seconds (~${Math.round(absDriftSec / 60)} min) ${driftSec > 0 ? 'ahead of' : 'behind'} server time. Timed assessments and automatic submission countdowns strictly follow Ugandan Server Time (EAT). Having a wrong device clock may cause sudden test expirations or lockout.`}
            action={
              <a
                href="#correction-guide"
                className="inline-block px-3.5 py-1.5 bg-red-700 hover:bg-red-800 text-white rounded-lg text-xs font-bold shadow-xs transition"
              >
                View Correction Guide Below ↓
              </a>
            }
          />
        ) : isModerateDrift ? (
          <AlertBanner
            type="warning"
            title="Notice: Minor Clock Drift Detected"
            message={`Your device clock has a drift of ${absDriftSec.toFixed(1)} seconds. While tests will still function, enabling automatic time synchronization is recommended to avoid countdown mismatch.`}
          />
        ) : isTimezoneMismatch ? (
          <AlertBanner
            type="info"
            title={`Timezone Notice: You are in ${localTz}`}
            message={`Your device timezone (${localUtcOffsetStr}) differs from Ugandan Local Time (EAT / UTC+3 by ${Math.abs(tzDiffHours)} hour${Math.abs(tzDiffHours) === 1 ? '' : 's'}). All course schedules, tests, and exam timetables operate strictly in Ugandan Time (EAT).`}
          />
        ) : (
          <AlertBanner
            type="success"
            title="System &amp; Server Clocks Synchronized"
            message="Your device system time and backend server are accurately aligned with Ugandan Standard Time (Kampala, EAT UTC+3). Assessment timers and auto-submissions are fully synchronized."
          />
        )}
      </div>

      {/* 2. Live 3-Way Digital Clocks Comparison (System vs Server vs Ugandan Time) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        
        {/* Card 1: System Time (Your Device Clock) */}
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-3 relative overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <span>💻</span>
              <span>1. System Time (Device Clock)</span>
            </span>
            <span className="text-[10px] font-mono font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
              {localUtcOffsetStr}
            </span>
          </div>

          <div className="space-y-1">
            <div className="text-3xl sm:text-4xl font-mono font-black text-slate-900 tracking-tight" suppressHydrationWarning>
              {mounted ? formatTimeDigits(localDate) : '--:--:--'}
            </div>
            <p className="text-xs font-bold text-slate-600 truncate" title={localTz} suppressHydrationWarning>
              📍 {mounted ? localTz : 'Detecting...'}
            </p>
            <p className="text-[11px] text-slate-400 font-medium" suppressHydrationWarning>
              {mounted ? formatDateString(localDate) : '------'}
            </p>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] flex justify-between items-center text-slate-500">
            <span>Clock Source:</span>
            <span className="font-semibold text-slate-800">Local Operating System</span>
          </div>
        </div>

        {/* Card 2: Server Time (CIU Application Server Clock) */}
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-3 relative overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <span>🖥️</span>
              <span>2. Server Time (Backend Host)</span>
            </span>
            <span className="text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded border border-emerald-200" suppressHydrationWarning>
              {serverData?.server_host_offset || '+03:00'}
            </span>
          </div>

          <div className="space-y-1">
            <div className="text-3xl sm:text-4xl font-mono font-black text-slate-850 tracking-tight" suppressHydrationWarning>
              {mounted ? (serverDate ? formatTimeDigits(serverDate) : formatTimeDigits(localDate)) : '--:--:--'}
            </div>
            <p className="text-xs font-bold text-slate-600 truncate" title={serverData?.server_host_timezone || 'CIU Server Host'} suppressHydrationWarning>
              ⚙️ {serverData?.server_host_timezone || 'CIU Cloud Backend (Ubuntu / Host)'}
            </p>
            <p className="text-[11px] text-slate-400 font-medium" suppressHydrationWarning>
              {mounted ? (serverDate ? formatDateString(serverDate) : formatDateString(localDate)) : '------'}
            </p>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] flex justify-between items-center text-slate-500">
            <span>Latency / Status:</span>
            <span className="font-bold text-emerald-700 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              {pingLatencyMs !== null ? `${pingLatencyMs}ms RTT` : 'Online'}
            </span>
          </div>
        </div>

        {/* Card 3: Kampala / Ugandan Time (Official University Standard - REPLACES Universal Time) */}
        <div className="bg-gradient-to-br from-slate-900 via-emerald-950 to-[#072414] text-white rounded-3xl p-6 border border-emerald-500/40 shadow-xl space-y-3 relative overflow-hidden">
          <div className="absolute -top-12 -right-12 w-32 h-32 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none"></div>

          <div className="flex items-center justify-between border-b border-white/10 pb-2 relative z-10">
            <span className="text-[10.5px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
              <span>🇺🇬</span>
              <span>3. Ugandan Time (Kampala Standard)</span>
            </span>
            <span className="text-[10px] font-mono font-bold bg-emerald-400/20 text-emerald-300 px-2 py-0.5 rounded border border-emerald-500/30">
              UTC+03:00 (EAT)
            </span>
          </div>

          <div className="space-y-1 relative z-10">
            <div className="text-3xl sm:text-4xl font-mono font-black text-emerald-300 tracking-tight" suppressHydrationWarning>
              {mounted ? (serverDate ? formatTimeDigits(serverDate, 'Africa/Kampala') : formatTimeDigits(localDate, 'Africa/Kampala')) : '--:--:--'}
            </div>
            <p className="text-xs font-bold text-emerald-100/90 truncate">
              🏛️ Kampala, Uganda (East Africa Time)
            </p>
            <p className="text-[11px] text-emerald-200/70 font-medium" suppressHydrationWarning>
              {mounted ? (serverDate ? formatDateString(serverDate, 'Africa/Kampala') : formatDateString(localDate, 'Africa/Kampala')) : '------'}
            </p>
          </div>

          <div className="pt-2 border-t border-white/10 text-[11px] flex justify-between items-center text-white/80 relative z-10">
            <span>Assessment Benchmark:</span>
            <span className="font-extrabold text-emerald-300 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
              Official University Clock
            </span>
          </div>
        </div>

      </div>

      {/* 3. Deep 3-Way Discrepancy Diagnostics & Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        
        {/* Metric 1: System Time vs Ugandan Time */}
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-2">
          <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400 block">
            1. System Time vs. Ugandan Time
          </span>
          <div className="flex items-baseline space-x-2">
            <span className={`text-2xl font-mono font-black ${isTimezoneMismatch ? 'text-blue-700' : 'text-emerald-700'}`}>
              {tzDiffHours === 0 ? '0h Difference' : `${tzDiffHours > 0 ? `-${tzDiffHours}h` : `+${Math.abs(tzDiffHours)}h`} vs Kampala`}
            </span>
            <span className="text-xs text-slate-500 font-semibold">
              {tzDiffHours === 0 ? '(Same as Kampala)' : tzDiffHours > 0 ? 'EAT is ahead' : 'EAT is behind'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            {isTimezoneMismatch
              ? `You are ${Math.abs(tzDiffHours)} hour(s) ${tzDiffHours > 0 ? 'behind' : 'ahead of'} Uganda. Convert timetable times accordingly.`
              : '✓ Your device timezone is already aligned with East Africa Time (Africa/Kampala).'}
          </p>
        </div>

        {/* Metric 2: System Time vs Server Time (Clock Drift) */}
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-2">
          <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400 block">
            2. System Time vs. Server Time (Drift)
          </span>
          <div className="flex items-baseline space-x-2">
            <span className={`text-2xl font-mono font-black ${
              isCriticalDrift ? 'text-red-600' : isModerateDrift ? 'text-amber-600' : 'text-emerald-700'
            }`}>
              {driftSec > 0 ? `+${driftSec.toFixed(2)}s` : `${driftSec.toFixed(2)}s`}
            </span>
            <span className="text-xs text-slate-500 font-semibold">
              ({driftSec > 0.5 ? 'Ahead of Server' : driftSec < -0.5 ? 'Behind Server' : 'In Perfect Sync'})
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            {isCriticalDrift
              ? '❌ Discrepancy exceeds safe threshold (60s). Adjust your clock immediately.'
              : '✓ Clock is well within acceptable network tolerance for assessment countdowns.'}
          </p>
        </div>

        {/* Metric 3: Server Time vs Ugandan Time (Backend Calibration) */}
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-2">
          <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400 block">
            3. Server Time vs. Ugandan Time
          </span>
          <div className="flex items-baseline space-x-2">
            <span className="text-2xl font-mono font-black text-emerald-800">
              Synchronized
            </span>
            <span className="text-xs text-slate-500 font-semibold">
              (EAT UTC+3)
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            CIU backend server operates on authoritative Ugandan Time. Network round-trip ping: <strong className="text-slate-700">{pingLatencyMs !== null ? `${pingLatencyMs} ms` : 'calculating...'}</strong>.
          </p>
        </div>

      </div>

      {/* 4. Assessment Schedule Simulator (Avoid Time Conflicts) */}
      <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 uppercase tracking-wide flex items-center gap-2">
              <span>📅</span>
              <span>Assessment Time Conflict Calculator &amp; Converter</span>
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Convert any scheduled East Africa Time (EAT) exam or class timetable slot into your local device time.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => { setSimExamTimeEAT('09:00'); setSimExamDurationMins(180); }}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-lg cursor-pointer transition"
            >
              Morning Slot (09:00)
            </button>
            <button
              onClick={() => { setSimExamTimeEAT('14:00'); setSimExamDurationMins(180); }}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-lg cursor-pointer transition"
            >
              Afternoon Slot (14:00)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
          
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Timetabled Scheduled Start Time in Uganda (EAT / UTC+3):
              </label>
              <input
                type="time"
                value={simExamTimeEAT}
                onChange={(e) => setSimExamTimeEAT(e.target.value)}
                className="w-full sm:w-60 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-brand-light"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Assessment Duration (Minutes):
              </label>
              <select
                value={simExamDurationMins}
                onChange={(e) => setSimExamDurationMins(parseInt(e.target.value, 10))}
                className="w-full sm:w-60 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
              >
                <option value={60}>60 minutes (1 Hour - Test/Quiz)</option>
                <option value={120}>120 minutes (2 Hours)</option>
                <option value={180}>180 minutes (3 Hours - Standard Final Exam)</option>
                <option value={240}>240 minutes (4 Hours - Clinical / Engineering Paper)</option>
              </select>
            </div>
          </div>

          {/* Converted Output Card */}
          <div className="bg-gradient-to-br from-emerald-50 via-teal-50 to-blue-50 p-5 rounded-2xl border border-emerald-200 shadow-2xs space-y-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800 block">
              Converted Schedule For Your Device System Clock
            </span>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-600 font-medium">Official Ugandan (Kampala) Start:</span>
                <span className="font-mono font-bold text-slate-900">{simResult.eatStart}</span>
              </div>
              <div className="flex justify-between items-center text-sm bg-white/70 p-2.5 rounded-xl border border-emerald-200/60">
                <span className="text-emerald-950 font-bold">Your Device System Start Time:</span>
                <span className="font-mono font-black text-emerald-800 text-base">{simResult.localStart}</span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-600 font-medium">Your Device System End Time:</span>
                <span className="font-mono font-bold text-slate-900">{simResult.localEnd}</span>
              </div>
            </div>

            <p className="text-[10.5px] text-emerald-900/80 leading-relaxed italic border-t border-emerald-200/60 pt-2">
              💡 Set your calendar reminders and alarms according to your <strong>Device System Start Time ({simResult.localStart})</strong>. When the official Kampala clock reaches {simResult.eatStart}, the portal opens the assessment.
            </p>
          </div>

        </div>
      </div>

      {/* 5. OS-Specific Time Correction Guide */}
      <div id="correction-guide" className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200 shadow-sm space-y-5">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 uppercase tracking-wide flex items-center gap-2">
            <span>⚙️</span>
            <span>How to Correct Your System Time (Operating System Instructions)</span>
          </h3>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Follow the guide below for your device to enable automatic network time synchronization and prevent clock skew.
          </p>
        </div>

        {/* OS Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
          {[
            { id: 'windows', label: '🪟 Windows 10 & 11' },
            { id: 'mac', label: '🍎 macOS (Apple)' },
            { id: 'linux', label: '🐧 Ubuntu / Linux' },
            { id: 'mobile', label: '📱 Mobile (Android & iOS)' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSelectedOsTab(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                selectedOsTab === tab.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-650 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div className="text-xs text-slate-700 space-y-3">
          {selectedOsTab === 'windows' && (
            <div className="space-y-3 animate-fade-in">
              <div className="bg-blue-50/80 p-4 rounded-2xl border border-blue-200 space-y-2">
                <h4 className="font-extrabold text-xs text-blue-950 uppercase">Windows 10 / 11 Automatic Sync Guide</h4>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-800 leading-relaxed font-medium">
                  <li>Press <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">Win + I</kbd> to open Windows <strong>Settings</strong>.</li>
                  <li>Click on <strong>Time &amp; Language</strong>, then select <strong>Date &amp; Time</strong>.</li>
                  <li>Ensure the toggle for <strong>&quot;Set time automatically&quot;</strong> is switched to <strong>ON</strong>.</li>
                  <li>Scroll down to the <em>&quot;Synchronize your clock&quot;</em> section and click the <strong>&quot;Sync now&quot;</strong> button.</li>
                  <li>(Recommended) If in Uganda, ensure Time Zone is set to <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200">(UTC+03:00) Nairobi</code>.</li>
                  <li>After clicking &quot;Sync now&quot;, return to this page and click <strong>&quot;⚡ Test Clock Sync&quot;</strong> above.</li>
                </ol>
              </div>
            </div>
          )}

          {selectedOsTab === 'mac' && (
            <div className="space-y-3 animate-fade-in">
              <div className="bg-purple-50/80 p-4 rounded-2xl border border-purple-200 space-y-2">
                <h4 className="font-extrabold text-xs text-purple-950 uppercase">macOS Automatic Time Sync Guide</h4>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-800 leading-relaxed font-medium">
                  <li>Click the Apple menu () in the top-left corner and choose <strong>System Settings</strong> (or <strong>System Preferences</strong>).</li>
                  <li>Click <strong>General</strong> in the sidebar, then click <strong>Date &amp; Time</strong>.</li>
                  <li>Turn on <strong>&quot;Set date and time automatically&quot;</strong> using Apple&apos;s network time server (<code className="bg-white px-1.5 py-0.5 rounded border border-purple-200">time.apple.com</code>).</li>
                  <li>(Optional) Turn on <strong>&quot;Set time zone automatically using current location&quot;</strong>.</li>
                  <li>Return to this page and click <strong>&quot;⚡ Test Clock Sync&quot;</strong> to confirm calibration.</li>
                </ol>
              </div>
            </div>
          )}

          {selectedOsTab === 'linux' && (
            <div className="space-y-3 animate-fade-in">
              <div className="bg-amber-50/80 p-4 rounded-2xl border border-amber-200 space-y-2">
                <h4 className="font-extrabold text-xs text-amber-950 uppercase">Ubuntu / Debian Linux NTP Sync Guide</h4>
                <p className="text-slate-700">Open a terminal on your Linux machine and execute the following commands:</p>
                <div className="bg-slate-900 text-emerald-400 p-3 rounded-xl font-mono text-[11px] space-y-1">
                  <p># 1. Enable Network Time Protocol (NTP) synchronization</p>
                  <p className="text-white font-bold">sudo timedatectl set-ntp true</p>
                  <p className="text-slate-400 mt-2"># 2. (Optional) Set timezone to Kampala / East Africa Time</p>
                  <p className="text-white font-bold">sudo timedatectl set-timezone Africa/Kampala</p>
                  <p className="text-slate-400 mt-2"># 3. Verify status</p>
                  <p className="text-white font-bold">timedatectl status</p>
                </div>
                <p className="text-[11px] text-slate-600">Ensure <code className="bg-white px-1 rounded border">NTP service: active</code> and <code className="bg-white px-1 rounded border">System clock synchronized: yes</code> appear in the output.</p>
              </div>
            </div>
          )}

          {selectedOsTab === 'mobile' && (
            <div className="space-y-3 animate-fade-in">
              <div className="bg-emerald-50/80 p-4 rounded-2xl border border-emerald-200 space-y-2">
                <h4 className="font-extrabold text-xs text-emerald-950 uppercase">Android &amp; iOS Mobile Time Calibration</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="bg-white p-3 rounded-xl border border-emerald-200">
                    <strong className="text-emerald-900 block mb-1">Android Phones / Tablets:</strong>
                    <p className="text-[11px] leading-relaxed">
                      Go to <strong>Settings</strong> → <strong>System</strong> (or General Management) → <strong>Date &amp; Time</strong>. Enable <strong>&quot;Set time automatically&quot;</strong> and <strong>&quot;Use network-provided timezone&quot;</strong>.
                    </p>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-emerald-200">
                    <strong className="text-emerald-900 block mb-1">Apple iPhone / iPad (iOS):</strong>
                    <p className="text-[11px] leading-relaxed">
                      Go to <strong>Settings</strong> → <strong>General</strong> → <strong>Date &amp; Time</strong>. Toggle <strong>&quot;Set Automatically&quot;</strong> to ON.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

    </div>
  );
}

