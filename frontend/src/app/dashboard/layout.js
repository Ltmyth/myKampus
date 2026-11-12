'use client';

import { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import SystemNoticeBanner from '@/components/SystemNoticeBanner';
import { WorkspaceSkeleton } from '@/components/PortalSkeletons';

export default function DashboardLayout({ children }) {
  const { user, loading, logout, reauthenticate } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Change OTP Password State
  const [currentOtpPass, setCurrentOtpPass] = useState('');
  const [newOtpPass, setNewOtpPass] = useState('');
  const [confirmOtpPass, setConfirmOtpPass] = useState('');
  const [showCurrentOtp, setShowCurrentOtp] = useState(false);
  const [showNewOtp, setShowNewOtp] = useState(false);
  const [showConfirmOtp, setShowConfirmOtp] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [otpSuccess, setOtpSuccess] = useState('');
  const [submittingOtp, setSubmittingOtp] = useState(false);

  // Live Ugandan Local Time & Clock Skew Detection
  const [ugandanTimeStr, setUgandanTimeStr] = useState('');
  const [clockSkewNotice, setClockSkewNotice] = useState(null);
  const [dismissSkewNotice, setDismissSkewNotice] = useState(false);

  // 10-Minute Idle Session Lock for All Users (including students)
  const [isIdleLocked, setIsIdleLocked] = useState(false);
  const [idlePassword, setIdlePassword] = useState('');
  const [showIdlePassword, setShowIdlePassword] = useState(false);
  const [idleError, setIdleError] = useState('');
  const [verifyingIdle, setVerifyingIdle] = useState(false);
  const idleTimerRef = useRef(null);

  // Live Ugandan Clock ticker and Clock Skew / Timezone detection
  useEffect(() => {
    let timer = null;
    const checkUgandanTime = async () => {
      try {
        const data = await api.get('/server-time/');
        if (data && data.timestamp) {
          const clientNow = Date.now();
          const serverNow = data.timestamp * 1000;
          const driftSeconds = Math.round(Math.abs(clientNow - serverNow) / 1000);
          const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          
          if (driftSeconds > 120) {
            setClockSkewNotice({
              type: 'skew',
              message: `System Clock Drift Warning: Your device clock differs from Ugandan Standard Server Time by ~${Math.round(driftSeconds / 60)} minute(s). All assessment timers and submissions strictly adhere to Ugandan Local Time (EAT, UTC+3). Please sync your system clock.`
            });
          } else if (browserTz && !browserTz.includes('Kampala') && !browserTz.includes('Nairobi') && Math.abs(new Date().getTimezoneOffset() - (-180)) > 30) {
            setClockSkewNotice({
              type: 'timezone',
              message: `Timezone Notice: Your device timezone (${browserTz}) is not Ugandan Local Time (Africa/Kampala, EAT UTC+3). All test and exam schedules, durations, and deadlines operate strictly on Ugandan Time.`
            });
          }
        }
      } catch (e) {
        // Fallback
      }
    };

    checkUgandanTime();

    const tick = () => {
      const now = new Date();
      setUgandanTimeStr(now.toLocaleTimeString('en-UG', {
        timeZone: 'Africa/Kampala',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      }) + ' EAT');
    };
    tick();
    timer = setInterval(tick, 1000);

    return () => {
      if (timer) clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    // 10-Minute Inactivity Lock: applies to ALL users including students
    if (!user || user.must_change_password) return;

    const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes (600,000 ms)

    const resetIdleTimer = () => {
      if (isIdleLocked) return;
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        setIsIdleLocked(true);
        setIdlePassword('');
        setIdleError('');
      }, IDLE_TIMEOUT_MS);
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach(evt => window.addEventListener(evt, resetIdleTimer, { passive: true }));

    resetIdleTimer();

    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      events.forEach(evt => window.removeEventListener(evt, resetIdleTimer));
    };
  }, [user, isIdleLocked]);

  const handleUnlockSession = async (e) => {
    e.preventDefault();
    if (!idlePassword.trim()) {
      setIdleError('Please enter your password.');
      return;
    }
    setIdleError('');
    setVerifyingIdle(true);
    try {
      const res = await api.post('/auth/verify_password/', {
        password: idlePassword,
        username: user?.username || user?.email || user?.reg_number
      });
      if (res?.tokens) {
        if (reauthenticate) {
          reauthenticate(res.tokens, res.user);
        } else {
          localStorage.setItem('ciu_tokens', JSON.stringify(res.tokens));
          if (res.user) localStorage.setItem('ciu_user', JSON.stringify(res.user));
        }
      }
      setIsIdleLocked(false);
      setIdlePassword('');
      setIdleError('');
    } catch (err) {
      setIdleError(err.response?.data?.detail || err.message || 'Invalid password. Please enter your correct password.');
    } finally {
      setVerifyingIdle(false);
    }
  };

  const handleChangeOneTimePassword = async (e) => {
    e.preventDefault();
    if (!currentOtpPass || !newOtpPass || !confirmOtpPass) {
      setOtpError('Please fill in all password fields.');
      return;
    }
    if (newOtpPass !== confirmOtpPass) {
      setOtpError('New passwords do not match.');
      return;
    }
    if (newOtpPass.length < 6) {
      setOtpError('New password must be at least 6 characters long.');
      return;
    }
    if (newOtpPass === currentOtpPass) {
      setOtpError('New password cannot be identical to your initial one-time password. Please choose a new secure password.');
      return;
    }

    setOtpError('');
    setOtpSuccess('');
    setSubmittingOtp(true);

    try {
      const res = await api.post('/auth/change_password/', {
        current_password: currentOtpPass,
        new_password: newOtpPass
      });

      setOtpSuccess(res.detail || 'Password changed successfully!');
      if (res.user) {
        localStorage.setItem('ciu_user', JSON.stringify(res.user));
        setTimeout(() => {
          window.location.reload();
        }, 800);
      }
    } catch (err) {
      setOtpError(err.message || 'Failed to change password. Double-check your current one-time password.');
    } finally {
      setSubmittingOtp(false);
    }
  };

  if (loading) {
    return <WorkspaceSkeleton />;
  }

  if (!user) return null;

  // Determine navigation menu items based on role
  const menuItems = [
    {
      name: 'Time & Clock Sync',
      path: '/dashboard/time',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      )
    },
    {
      name: 'Overview',
      path: '/dashboard',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4zM14 16a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2v-4z" />
        </svg>
      )
    },
    {
      name: 'Test Portal',
      path: '/dashboard/tests',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      )
    },
    {
      name: 'Exams Portal',
      path: '/dashboard/exams',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
        </svg>
      )
    },
    {
      name: 'Faculty & Timetabling',
      path: '/dashboard/faculty',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
        </svg>
      )
    },
    {
      name: 'Academic Reports',
      path: '/dashboard/reports',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 012-2h2a2 2 0 012 2v6m-6 0h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      )
    }
  ];

  // System Admin, Platform Coordinator & Accounts Personnel get admin/clearance panel
  if (user.role === 'admin' || user.role === 'platform_coordinator' || user.role === 'accounts') {
    menuItems.push({
      name: user.role === 'accounts' ? 'Temporary Clearance & Accounts' : 'Manage Users & Invites',
      path: '/dashboard/admin',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
        </svg>
      )
    });
  }

  const navigateTo = (path) => {
    router.push(path);
    setMobileMenuOpen(false);
  };

  const getRoleBadgeColor = (role) => {
    switch (role) {
      case 'admin': return 'bg-brand-dark text-white border-brand-dark';
      case 'platform_coordinator': return 'bg-purple-900 text-white border-purple-900 font-bold';
      case 'accounts': return 'bg-amber-100 text-amber-900 border-amber-300 font-bold';
      case 'vc': return 'bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold';
      case 'dvc': return 'bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold';
      case 'registrar': return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'dean': return 'bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold';
      case 'faculty_admin': return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'lecturer': return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      default: return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  const getRoleLabel = (role) => {
    switch (role) {
      case 'admin': return 'System Admin';
      case 'platform_coordinator': return 'Platform Coordinator';
      case 'accounts': return 'Accounts Personnel';
      case 'vc': return 'Vice-Chancellor (VC)';
      case 'dvc': return 'DVC / Chancellor';
      case 'registrar': return 'Academic Registrar';
      case 'dean': return 'Faculty Dean';
      case 'faculty_admin': return 'Faculty Secretary';
      case 'lecturer': return 'Lecturer';
      default: return 'Student';
    }
  };

  return (
    <div className="flex-1 flex flex-row min-h-screen bg-slate-50">
      
      {/* Sidebar - Desktop */}
      <aside className="hidden md:flex flex-col w-64 bg-brand-dark text-white border-r border-brand-light/10 shadow-lg shrink-0">
        {/* Sidebar Header */}
        <Link href="/dashboard/time" className="px-6 py-6 border-b border-white/5 flex items-center space-x-3 group cursor-pointer hover:bg-white/5 transition-colors">
          <div className="p-1.5 bg-brand-light rounded-lg group-hover:scale-105 transition-transform">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6 text-brand-emerald" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            </svg>
          </div>
          <div>
            <h2 className="font-bold text-sm leading-tight text-white group-hover:text-emerald-300 transition-colors">My Kampus</h2>
            <p className="text-[10px] text-white/50 font-medium tracking-wider uppercase">Kampus Portal</p>
          </div>
        </Link>

        {/* Sidebar Nav */}
        <nav className="flex-1 px-4 py-6 space-y-1">
          {menuItems.map((item) => {
            const isActive = pathname === item.path;
            return (
              <button
                key={item.name}
                onClick={() => navigateTo(item.path)}
                className={`w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-sm font-medium transition-all ${isActive ? 'bg-brand-light text-white shadow-md' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}
              >
                {item.icon}
                <span>{item.name}</span>
              </button>
            );
          })}
        </nav>

        {/* User Info & Logout */}
        <div className="p-4 border-t border-white/5 bg-black/10">
          <div className="flex items-center space-x-3 mb-3">
            <div className="w-10 h-10 rounded-full bg-brand-light flex items-center justify-center font-bold text-sm text-brand-emerald border border-white/10 uppercase">
              {user.username.slice(0, 2)}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate text-white">{user.first_name || user.username} {user.last_name}</p>
              <span className={`inline-block px-2 py-0.5 mt-1 rounded text-[10px] font-bold border capitalize ${getRoleBadgeColor(user.role)}`}>
                {getRoleLabel(user.role)}
              </span>
            </div>
          </div>
          <button
            onClick={logout}
            className="w-full flex items-center justify-center space-x-2 px-3 py-2 text-xs font-semibold text-white bg-white/5 hover:bg-red-950/20 hover:text-red-300 rounded-lg border border-white/5 transition-all"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        
        {/* Header Bar */}
        <header className="flex items-center justify-between px-6 py-4 bg-white border-b border-slate-100 shadow-sm md:shadow-none">
          <div className="flex items-center">
            {/* Mobile menu toggle */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 text-slate-600 hover:bg-slate-50 rounded-lg mr-2"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div>
              <h1 className="text-lg font-bold text-slate-850">Clarke International University</h1>
              <p className="text-xs text-slate-500 font-medium hidden sm:block">Welcome, {user.first_name || user.username} ({getRoleLabel(user.role).toUpperCase()})</p>
            </div>
          </div>
          
          <div className="flex items-center space-x-3">
            {/* Live Ugandan Local Time Badge - Clickable to Time & Clock Sync */}
            <Link
              href="/dashboard/time"
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold rounded-xl border border-emerald-200 shadow-sm transition-colors cursor-pointer group"
              title="Ugandan Standard Time (UTC+3, EAT) - Click to test system time & clock synchronization"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse group-hover:scale-125 transition-transform"></span>
              <span suppressHydrationWarning>🇺🇬 {ugandanTimeStr || 'Kampala EAT'}</span>
            </Link>

            <div className="hidden sm:flex items-center space-x-2 text-xs text-slate-500 font-medium bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-100">
              <div className="w-2 h-2 bg-brand-emerald rounded-full animate-pulse"></div>
              <span>{user.first_name || user.username} ({getRoleLabel(user.role)})</span>
            </div>
            
            <button
              onClick={logout}
              className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold rounded-xl border border-red-200 transition-all shadow-sm active:scale-95"
              title="Sign out of system"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span>Log Out</span>
            </button>
          </div>
        </header>

        {/* Clock Skew / Timezone Mismatch Warning Banner */}
        {clockSkewNotice && !dismissSkewNotice && (
          <div className="bg-amber-500/10 border-l-4 border-amber-500 px-6 py-2.5 mx-6 mt-3 rounded-r-xl flex items-center justify-between text-xs text-amber-900 shadow-sm animate-fade-in">
            <div className="flex items-center space-x-2">
              <span className="text-base">⚠️</span>
              <div>
                <strong className="font-bold">Ugandan Local Time Notice: </strong>
                <span>{clockSkewNotice.message}</span>
              </div>
            </div>
            <div className="flex items-center space-x-2 shrink-0 ml-3">
              <Link
                href="/dashboard/time"
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold transition shadow-xs"
              >
                Test &amp; Fix Clock &rarr;
              </Link>
              <button
                onClick={() => setDismissSkewNotice(true)}
                className="text-amber-800 hover:text-amber-950 font-bold px-2 py-1 rounded bg-amber-200/50 hover:bg-amber-200 text-[11px]"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Academic Info Banner - Top Faculty Header with Database Recorded Assigned Faculty Name(s) */}
        {((user.assigned_faculty_details && user.assigned_faculty_details.length > 0) || user.faculty_name || user.faculty || ['student', 'lecturer', 'dean', 'faculty_admin', 'faculty_secretary'].includes(user.role)) && (
          <div className="bg-gradient-to-r from-[#0a3520] via-[#0f4a2e] to-[#145a38] text-white px-6 py-3.5 border-b border-emerald-800/60 flex flex-wrap items-center justify-between gap-3 shadow-md animate-fade-in">
            <div className="flex items-center space-x-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center font-extrabold text-white text-lg shadow-sm shrink-0">
                🏛️
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-300 flex items-center gap-1.5">
                  <span>
                    {user.assigned_faculty_details && user.assigned_faculty_details.length > 1
                      ? `ASSIGNED FACULTIES (${user.assigned_faculty_details.length})`
                      : 'ASSIGNED FACULTY'}
                  </span>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                  {user.assigned_faculty_details && user.assigned_faculty_details.length > 0 ? (
                    user.assigned_faculty_details.map(fac => (
                      <span
                        key={fac.id || fac.code}
                        className="px-2.5 py-1 bg-white/20 hover:bg-white/25 border border-white/30 rounded-lg text-xs font-bold text-white shadow-sm flex items-center gap-1.5 transition-all"
                      >
                        <span className="text-emerald-300 font-extrabold">[{fac.code}]</span>
                        <span>{fac.name}</span>
                      </span>
                    ))
                  ) : (
                    <span className="px-2.5 py-1 bg-white/20 border border-white/25 rounded-lg text-xs font-bold text-white shadow-sm">
                      {user.faculty_name
                        ? (user.faculty_code ? `[${user.faculty_code}] ${user.faculty_name}` : user.faculty_name)
                        : (user.faculty_code ? `[${user.faculty_code}]` : 'Institutional General Faculty')}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold">
              {user.role === 'student' && user.year_of_study && (
                <div className="flex items-center space-x-1.5 bg-black/25 px-2.5 py-1.5 rounded-xl border border-white/10 shadow-sm text-[11px]">
                  <span className="text-emerald-300 font-bold">📚 Year {user.year_of_study}, Sem {user.semester || 1}</span>
                  <span className="text-white/40">·</span>
                  <span className="text-white/90 font-mono">{user.academic_year || '2026/2027'}</span>
                </div>
              )}
              <div className="flex items-center space-x-2 bg-black/25 px-3 py-1.5 rounded-xl border border-white/10 shadow-sm">
                <span className="text-emerald-300 font-bold uppercase text-[10px]">
                  {user.role === 'student' ? 'Student Reg No:' : 'Staff ID / Code:'}
                </span>
                <span className="font-mono text-white font-bold">{user.registration_number || user.reg_number || user.username}</span>
              </div>
            </div>
          </div>
        )}


        {/* Page Content */}
        <main className="flex-1 p-6 md:p-8 overflow-y-auto custom-scrollbar">
          <SystemNoticeBanner variant="dashboard" />
          {children}
        </main>
      </div>

      {/* Mobile Sidebar Modal/Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden bg-slate-900/40 backdrop-blur-sm animate-fade-in">
          <div className="relative flex flex-col w-64 max-w-xs bg-brand-dark text-white border-r border-brand-light/10 shadow-2xl h-full p-0">
            {/* Close Button */}
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-4 right-4 p-2 text-white/70 hover:text-white rounded-lg"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>

            {/* Logo */}
            <Link
              href="/dashboard/time"
              onClick={() => setMobileMenuOpen(false)}
              className="px-6 py-6 border-b border-white/5 flex items-center space-x-3 group cursor-pointer"
            >
              <div className="p-1.5 bg-brand-light rounded-lg">
                <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6 text-brand-emerald" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                </svg>
              </div>
              <h2 className="font-bold text-sm text-white">My Kampus</h2>
            </Link>

            {/* Menu */}
            <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
              {menuItems.map((item) => {
                const isActive = pathname === item.path;
                return (
                  <button
                    key={item.name}
                    onClick={() => navigateTo(item.path)}
                    className={`w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-sm font-medium transition-all ${isActive ? 'bg-brand-light text-white' : 'text-white/70 hover:bg-white/5'}`}
                  >
                    {item.icon}
                    <span>{item.name}</span>
                  </button>
                );
              })}
            </nav>

            {/* Profile */}
            <div className="p-4 border-t border-white/5 bg-black/10">
              <div className="flex items-center space-x-3 mb-3">
                <div className="w-10 h-10 rounded-full bg-brand-light flex items-center justify-center font-bold text-sm text-brand-emerald">
                  {user.username.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">{user.first_name || user.username} {user.last_name}</p>
                  <span className={`inline-block px-2 py-0.5 mt-1 rounded text-[10px] font-bold border capitalize ${getRoleBadgeColor(user.role)}`}>
                    {getRoleLabel(user.role)}
                  </span>
                </div>
              </div>
              <button
                onClick={logout}
                className="w-full flex items-center justify-center space-x-2 px-3 py-2 text-xs font-semibold text-white bg-white/5 rounded-lg border border-white/5"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Change One-Time Password Modal */}
      {user.must_change_password && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-8 border border-white/20 space-y-5 animate-slide-up">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center text-2xl mx-auto font-bold border border-amber-200">
                🔒
              </div>
              <h3 className="text-lg font-bold text-slate-900">Change One-Time Password</h3>
              <p className="text-xs text-slate-500 font-medium">
                You logged in using an initial One-Time Password assigned during onboarding. Please set a new secure password to continue.
              </p>
            </div>

            {otpError && (
              <div className="p-3 bg-red-50 border-l-4 border-red-500 rounded-xl text-red-700 text-xs font-semibold">
                {otpError}
              </div>
            )}

            {otpSuccess && (
              <div className="p-3 bg-emerald-50 border-l-4 border-emerald-500 rounded-xl text-emerald-800 text-xs font-semibold">
                {otpSuccess}
              </div>
            )}

            <form onSubmit={handleChangeOneTimePassword} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Current One-Time Password</label>
                <div className="relative">
                  <input
                    type={showCurrentOtp ? "text" : "password"}
                    value={currentOtpPass}
                    onChange={(e) => setCurrentOtpPass(e.target.value)}
                    placeholder="e.g. CIU-123456"
                    className="w-full px-4 py-2.5 pr-11 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentOtp(!showCurrentOtp)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-1"
                    title={showCurrentOtp ? "Hide password" : "Show password"}
                  >
                    {showCurrentOtp ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">New Password</label>
                <div className="relative">
                  <input
                    type={showNewOtp ? "text" : "password"}
                    value={newOtpPass}
                    onChange={(e) => setNewOtpPass(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-4 py-2.5 pr-11 bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewOtp(!showNewOtp)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-1"
                    title={showNewOtp ? "Hide password" : "Show password"}
                  >
                    {showNewOtp ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Confirm New Password</label>
                <div className="relative">
                  <input
                    type={showConfirmOtp ? "text" : "password"}
                    value={confirmOtpPass}
                    onChange={(e) => setConfirmOtpPass(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-4 py-2.5 pr-11 bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmOtp(!showConfirmOtp)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-1"
                    title={showConfirmOtp ? "Hide password" : "Show password"}
                  >
                    {showConfirmOtp ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingOtp}
                className="w-full py-3 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-md transition-all active:scale-[0.98] disabled:opacity-50"
              >
                {submittingOtp ? 'Updating Password...' : 'Save New Password & Continue'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 10-MINUTE IDLE RE-AUTHENTICATION MODAL FOR ALL USERS */}
      {isIdleLocked && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full space-y-5 shadow-2xl border-2 border-emerald-500/20 text-center">
            <div className="w-16 h-16 bg-emerald-50 border-2 border-emerald-200 rounded-2xl flex items-center justify-center mx-auto text-3xl shadow-inner">
              🔒
            </div>

            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider bg-emerald-100 text-emerald-800 font-bold px-2.5 py-1 rounded-full">
                Security Session Timeout
              </span>
              <h3 className="text-xl font-black text-slate-900 mt-2">Resume Session</h3>
              <p className="text-slate-500 text-xs mt-1 leading-relaxed">
                You have been inactive for over <strong className="text-slate-700">10 minutes</strong>. For single-device session integrity and institutional security, please confirm your password to unlock your workspace.
              </p>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100 text-left flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-slate-800">{user?.first_name ? `${user.first_name} ${user.last_name}` : user?.username}</p>
                <p className="text-[10px] text-slate-500 font-mono">@{user?.username} · <span className="capitalize font-bold text-emerald-700">{user?.role?.replace('_', ' ')}</span></p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="text-[11px] font-bold text-rose-600 hover:text-rose-800 hover:underline px-2 py-1 cursor-pointer"
              >
                Sign Out
              </button>
            </div>

            {idleError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs font-semibold text-left">
                {idleError}
              </div>
            )}

            <form onSubmit={handleUnlockSession} className="space-y-4 text-xs text-left">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Your Account Password</label>
                <div className="relative">
                  <input
                    type={showIdlePassword ? "text" : "password"}
                    value={idlePassword}
                    onChange={(e) => setIdlePassword(e.target.value)}
                    placeholder="Enter your password to unlock..."
                    autoFocus
                    required
                    className="w-full px-4 py-3 pr-11 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/30 focus:border-brand-light outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowIdlePassword(!showIdlePassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-1"
                    title={showIdlePassword ? "Hide password" : "Show password"}
                  >
                    {showIdlePassword ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex space-x-2">
                <button
                  type="submit"
                  disabled={verifyingIdle}
                  className="flex-1 py-3 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-md transition-all active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                >
                  {verifyingIdle ? 'Verifying Password...' : 'Unlock Workspace'}
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                >
                  Exit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
