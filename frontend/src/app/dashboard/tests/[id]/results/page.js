'use client';

import { useState, useEffect, use } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { useRouter, useSearchParams } from 'next/navigation';
import { ScorecardSkeleton } from '@/components/PortalSkeletons';

export default function TestResultsPage({ params }) {
  const unwrappedParams = use(params);
  const testId = unwrappedParams.id;
  const searchParams = useSearchParams();
  const attemptId = searchParams.get('attemptId');

  const { user } = useAuth();
  const router = useRouter();

  const [resultData, setResultData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  // Two scorecard tabs: Logs first (default), Answers second (flashing cue)
  const [activeTab, setActiveTab] = useState('logs');

  useEffect(() => {
    fetchResults();
  }, [testId, attemptId]);

  async function fetchResults() {
    try {
      setLoading(true);
      setErrorMsg('');
      if (!attemptId) {
        // Fetch student's latest attempt for this test
        const attemptsData = await api.get('/test-attempts/').catch(() => []);
        const attemptsList = Array.isArray(attemptsData) ? attemptsData : (attemptsData?.results || []);
        const match = attemptsList.find(a => Number(a.test) === Number(testId) && a.completed_at);
        if (match) {
          const res = await api.get(`/test-attempts/${match.id}/results/`);
          setResultData(res);
        } else {
          setErrorMsg('No completed attempt found for this test.');
        }
      } else {
        const res = await api.get(`/test-attempts/${attemptId}/results/`);
        setResultData(res);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to retrieve test scorecard.');
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return <ScorecardSkeleton />;
  }

  const resolvedAttempt = resultData?.attempt || (resultData?.id ? resultData : null);

  if (errorMsg || !resultData || (!resolvedAttempt && resultData.is_results_released !== false)) {
    return (
      <div className="max-w-lg mx-auto py-20 text-center space-y-4">
        <div className="p-6 bg-red-50 border-l-4 border-red-500 rounded-2xl text-red-700 text-xs font-semibold">
          {errorMsg || 'Unable to load test result scorecard.'}
        </div>
        <button
          onClick={() => router.push('/dashboard/tests')}
          className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl cursor-pointer"
        >
          Return to Test Portal
        </button>
      </div>
    );
  }

  if ((!user || user.role === 'student') && resultData && resultData.is_results_released === false) {
    return (
      <div className="max-w-lg mx-auto py-20 text-center space-y-5 animate-fade-in">
        <div className="p-8 bg-purple-50 border-2 border-purple-200 rounded-3xl shadow-sm space-y-3">
          <div className="w-14 h-14 bg-purple-100 rounded-2xl flex items-center justify-center mx-auto text-purple-700 font-black text-2xl">
            🔒
          </div>
          <h3 className="font-extrabold text-purple-950 text-lg">Test Results Currently Withheld</h3>
          <p className="text-xs text-purple-800 font-medium leading-relaxed">
            {resultData.detail || 'Your attempt was submitted successfully. Scores and answer breakdowns are currently withheld by the lecturer and will be published once released.'}
          </p>
          <div className="pt-2 text-[11px] text-purple-700 font-mono font-semibold">
            Attempt Submitted At: {formatUgandanTime(resultData.attempt?.completed_at || resultData.attempt?.submission_time)}
          </div>
        </div>
        <button
          onClick={() => router.push('/dashboard/tests')}
          className="px-5 py-2.5 bg-brand-dark hover:bg-brand-medium text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer"
        >
          ← Return to Test Portal
        </button>
      </div>
    );
  }

  const attempt = resolvedAttempt;
  const questions = resultData.questions || [];
  const isUngraded = attempt?.is_graded === false;
  const rawPassThreshold = attempt?.pass_mark ?? attempt?.pass_percentage;
  const passThreshold = rawPassThreshold !== undefined && rawPassThreshold !== null ? Number(rawPassThreshold) : 0;
  const isPassed = isUngraded ? false : (attempt?.passed !== undefined && attempt?.passed !== null ? Boolean(attempt.passed) : (Number(attempt?.score || 0) >= passThreshold));
  const studentDisplayName = attempt?.student_name || (user?.id === attempt?.student ? (user.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user.username) : attempt?.student_username || 'Student');
  const studentRegNo = attempt?.student_reg_number || attempt?.registration_number || (user?.id === attempt?.student ? user.reg_number : '') || 'N/A';
  const studentEmail = attempt?.student_email || (user?.id === attempt?.student ? user.email : '') || 'N/A';
  const facultyName = attempt?.student_faculty || 'Clarke International University';
  const academicYear = attempt?.academic_year || '2026/2027';
  const yearOfStudy = attempt?.year_of_study || (user?.id === attempt?.student ? user.year_of_study : 1) || 1;
  const semesterVal = attempt?.semester || (user?.id === attempt?.student ? user.semester : 1) || 1;

  // Calculate duration elapsed
  const startTimeObj = attempt?.started_at ? new Date(attempt.started_at) : null;
  const compTimeObj = attempt?.completed_at ? new Date(attempt.completed_at) : null;
  let elapsedMinutes = null;
  if (startTimeObj && compTimeObj && compTimeObj >= startTimeObj) {
    elapsedMinutes = Math.round((compTimeObj - startTimeObj) / 60000);
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto animate-fade-in">
      
      {/* 1. Official Candidate Profile & Scorecard Header Banner */}
      <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-dark to-brand-light text-white flex items-center justify-center text-xl font-black shadow-sm">
              🎓
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-brand-dark bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                Clarke International University · Official Assessment Scorecard
              </span>
              <h1 className="text-lg sm:text-xl font-black text-slate-900 mt-1">
                {attempt.test_title}
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Course: <strong className="text-slate-700">[{attempt.test_course_code}] {attempt.test_course_name}</strong> · Category: {attempt.test_category ? attempt.test_category.replace('_', ' ').toUpperCase() : 'TEST'}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 self-start sm:self-center">
            {renderSubmissionTypeBadge(attempt.submission_type, attempt.auto_submitted_reason)}
          </div>
        </div>

        {/* Student Personal & Academic Details Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200/80 text-xs">
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Candidate Name</span>
            <span className="font-extrabold text-slate-900 block truncate">{studentDisplayName}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Registration Number</span>
            <span className="font-mono font-bold text-brand-dark block">{studentRegNo}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Academic Scope</span>
            <span className="font-bold text-slate-800 block">Year {yearOfStudy} · Sem {semesterVal}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Academic Year</span>
            <span className="font-bold text-emerald-800 block">{academicYear}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Faculty / School</span>
            <span className="font-semibold text-slate-700 block truncate">{facultyName}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Student Email</span>
            <span className="font-mono text-[11px] text-slate-600 block truncate">{studentEmail}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Attempt Number</span>
            <span className="font-extrabold text-slate-800 block">Attempt #{attempt.attempt_number || 1}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Pass Threshold</span>
            <span className="font-extrabold text-slate-800 block">{passThreshold}% Mark</span>
          </div>
        </div>
      </div>

      {/* 2. Assessment Score & Performance Banner */}
      <div className={`rounded-3xl p-8 border shadow-sm text-center relative overflow-hidden ${
        isUngraded
          ? 'bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white border-indigo-500/40'
          : (isPassed ? 'bg-gradient-to-br from-emerald-900 to-brand-dark text-white border-brand-light/30' : 'bg-gradient-to-br from-red-950 to-slate-900 text-white border-red-900/30')
      }`}>
        
        {isUngraded ? (
          <span className="inline-block px-3.5 py-1 rounded-full text-xs font-black tracking-wider uppercase border mb-3 bg-indigo-500/20 text-indigo-200 border-indigo-400/40">
            ⏳ UNGRADED SUBMISSION
          </span>
        ) : (
          <span className={`inline-block px-3.5 py-1 rounded-full text-xs font-black tracking-wider uppercase border mb-3 ${isPassed ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-red-500/20 text-red-300 border-red-500/30'}`}>
            {isPassed ? '🎉 TEST PASSED' : '⚠️ TEST FAILED'}
          </span>
        )}

        {/* Big Score Display */}
        <div className="my-4">
          {isUngraded ? (
            <>
              <span className="text-4xl sm:text-5xl font-black tracking-tight text-indigo-200">Pending Final Grading</span>
              <p className="text-xs text-white/70 font-semibold mt-1.5">
                Official pass/fail status will appear once the lecturer finalizes grading.
              </p>
            </>
          ) : (
            <>
              <span className="text-6xl sm:text-7xl font-black tracking-tight">{attempt.score}%</span>
              {Number(attempt.total_points || 0) > 0 && (
                <p className="text-sm text-emerald-200 font-black mt-1.5">
                  Total Score: {attempt.earned_points} / {attempt.total_points} Points
                </p>
              )}
              <p className="text-xs text-white/70 font-semibold mt-1.5">
                Pass Mark Target: {passThreshold}% · Result: {isPassed ? 'Satisfied Requirements' : 'Did Not Meet Minimum Threshold'}
              </p>
            </>
          )}
        </div>

        {/* Timing & Security Audit Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-black/25 p-4 rounded-2xl border border-white/10 max-w-3xl mx-auto text-xs text-left">
          <div>
            <span className="text-white/60 text-[10px] uppercase font-bold block">🟢 Student Started (EAT)</span>
            <span className="font-mono font-bold text-white text-[11px] block mt-0.5">
              {formatUgandanTime(attempt.started_at || attempt.start_time)}
            </span>
          </div>
          <div>
            <span className="text-white/60 text-[10px] uppercase font-bold block">🔴 Submitted At (EAT)</span>
            <span className="font-mono font-bold text-white text-[11px] block mt-0.5">
              {formatUgandanTime(attempt.completed_at || attempt.submission_time)}
            </span>
          </div>
          <div>
            <span className="text-white/60 text-[10px] uppercase font-bold block">⏱️ Duration / Time Taken</span>
            <span className="font-bold text-white block mt-0.5">
              {elapsedMinutes !== null ? `${elapsedMinutes}m elapsed` : 'N/A'} ({attempt.duration_minutes || 30}m cap)
            </span>
          </div>
          <div>
            <span className="text-white/60 text-[10px] uppercase font-bold block">🛡️ Submission Mode</span>
            <span className="font-extrabold text-amber-200 block mt-0.5 truncate">
              {attempt.submission_type_display || (attempt.submission_type === 'manual' ? 'MANUAL SUBMISSION' : (attempt.submission_type === 'security logs' ? 'SECURITY LOGS TRIGGERED' : 'SYSTEM AUTO-SUBMIT'))}
            </span>
          </div>
        </div>

        {/* Security & Proctoring Logs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-3xl mx-auto mt-3 text-left text-xs">
          <div className="bg-black/20 p-3 rounded-xl border border-white/10 flex items-center justify-between">
            <span className="text-white/70 text-[11px] font-medium">Focus &amp; Tab Switches Tracked:</span>
            <span className={`px-2 py-0.5 rounded font-mono font-bold text-[11px] ${attempt.tab_switches_count > 0 ? 'bg-amber-400 text-amber-950' : 'bg-emerald-400/20 text-emerald-300'}`}>
              {attempt.tab_switches_count > 0 ? `⚠️ ${attempt.tab_switches_count} switch(es)` : '✓ Clean (0 switches)'}
            </span>
          </div>
          <div className="bg-black/20 p-3 rounded-xl border border-white/10 flex items-center justify-between">
            <span className="text-white/70 text-[11px] font-medium">Security Trigger:</span>
            <span className="font-bold text-white/90 text-[11px] truncate max-w-[180px]" title={attempt.auto_submitted_reason || 'Clean submission'}>
              {attempt.auto_submitted_reason || 'Normal Completion'}
            </span>
          </div>
        </div>

        {/* Late Submission Flag & Student Comments */}
        {attempt.is_late && (
          <div className="mt-4 p-3.5 bg-amber-500/20 border border-amber-400/40 rounded-2xl max-w-3xl mx-auto text-left text-xs text-amber-200">
            <span className="px-2 py-0.5 rounded bg-amber-400 text-amber-950 font-extrabold text-[10px] uppercase">
              ⚠️ Late Submission
            </span>
            {attempt.late_submission_reason && (
              <p className="mt-1.5 text-white/90 italic">
                <strong className="text-amber-300">Student Justification:</strong> &quot;{attempt.late_submission_reason}&quot;
              </p>
            )}
          </div>
        )}

      </div>

      {/* Two-Tab Navigation: Logs FIRST (default), Answers SECOND (flashing cue while on Logs) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-100 border border-slate-200 rounded-2xl p-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('logs')}
            className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${
              activeTab === 'logs'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
            }`}
          >
            <span>🛡️</span>
            <span>Logs</span>
            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
              activeTab === 'logs' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}>
              {(attempt.security_logs?.length || 0) + (attempt.proctoring_summary?.camera_events?.length || 0)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('answers')}
            className={`relative px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${
              activeTab === 'answers'
                ? 'bg-emerald-700 text-white shadow-md ring-2 ring-emerald-300'
                : 'bg-amber-500 hover:bg-amber-600 text-white shadow-md ring-2 ring-amber-300 animate-pulse'
            }`}
          >
            {activeTab !== 'answers' && (
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-90"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white"></span>
              </span>
            )}
            <span>📝</span>
            <span>Answers</span>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-black/20 text-white">
              {questions.length} Qs
            </span>
          </button>
        </div>
        {Number(attempt.total_points || 0) > 0 && (
          <span className="px-3 py-1 rounded-xl bg-white border border-slate-200 text-xs font-black text-slate-800">
            Total: {attempt.earned_points} / {attempt.total_points} pts
          </span>
        )}
      </div>

      {/* TAB 1: LOGS (DEFAULT FIRST) */}
      {activeTab === 'logs' && (
      <div className="space-y-6">
      {/* Camera State & Proctoring Integrity Summary (Attached to Scorecard for Grading Review) */}
      {(() => {
        const pSum = attempt.proctoring_summary || {};
        const camState = (pSum.camera_state || attempt.camera_state || 'unknown').toLowerCase();
        const hasViolation = Boolean(
          pSum.has_proctoring_violation ||
          ['camera_off', 'camera_blocked', 'face_not_visible'].includes(camState) ||
          (attempt.camera_violation_count || 0) > 0
        );
        const stateLabel = pSum.camera_state_label || (
          camState === 'camera_on' ? 'Camera On (Verified)' :
          camState === 'camera_off' ? 'Camera Off (Proctoring Violation)' :
          camState === 'camera_blocked' ? 'Camera Blocked / Obstructed (Violation)' :
          camState === 'face_not_visible' ? 'Face Not Visible / Turned Away (Violation)' :
          'No Camera Telemetry Recorded'
        );
        return (
          <div className={`rounded-2xl p-5 border shadow-sm space-y-3 ${hasViolation ? 'bg-red-50/90 border-red-300' : 'bg-emerald-50/60 border-emerald-200'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <span className="text-lg">{hasViolation ? '🚨' : '📷'}</span>
                <div>
                  <h3 className={`text-xs font-extrabold uppercase tracking-wider ${hasViolation ? 'text-red-900' : 'text-emerald-900'}`}>
                    Camera &amp; Proctoring Integrity Summary
                  </h3>
                  <p className={`text-[11px] font-medium ${hasViolation ? 'text-red-700' : 'text-emerald-700'}`}>
                    Camera state, lens obstruction checks, and candidate visibility log for lecturers &amp; administrators.
                  </p>
                </div>
              </div>
              <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase border ${
                hasViolation ? 'bg-red-600 text-white border-red-700' : 'bg-emerald-600 text-white border-emerald-700'
              }`}>
                {stateLabel}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera On</span>
                <span className="font-black text-sm text-emerald-700">
                  {Number(pSum.camera_on_incidents ?? 0)}
                </span>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera Off</span>
                <span className={`font-black text-sm ${Number(pSum.camera_off_incidents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                  {Number(pSum.camera_off_incidents ?? 0)}
                </span>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera Blocked</span>
                <span className={`font-black text-sm ${Number(pSum.camera_blocked_incidents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                  {Number(pSum.camera_blocked_incidents ?? 0)}
                </span>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">No Face Detected</span>
                <span className={`font-black text-sm ${Number(pSum.face_not_visible_incidents ?? 0) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {Number(pSum.face_not_visible_incidents ?? 0)}
                </span>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Total Violations</span>
                <span className={`font-black text-sm ${Number(pSum.total_camera_violations ?? attempt.camera_violation_count ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                  {Number(pSum.total_camera_violations ?? attempt.camera_violation_count ?? 0)}
                </span>
              </div>
            </div>
            {pSum.grading_advisory && (
              <div className={`p-3 rounded-xl text-xs font-semibold border ${hasViolation ? 'bg-red-100 border-red-300 text-red-950' : 'bg-white border-emerald-200 text-emerald-900'}`}>
                {hasViolation ? '⚠️ ' : '✓ '}{pSum.grading_advisory}
              </div>
            )}
          </div>
        );
      })()}

      {/* Security & Proctoring Audit Logs Table */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-3">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
          <span>🛡️</span>
          <span>Security &amp; Proctoring Audit Logs ({attempt.security_logs?.length || 0})</span>
        </h3>
        {attempt.security_logs && attempt.security_logs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-black text-slate-500">
                  <th className="px-3 py-2">Timestamp (EAT)</th>
                  <th className="px-3 py-2">Level</th>
                  <th className="px-3 py-2">Event</th>
                  <th className="px-3 py-2">IP Address</th>
                  <th className="px-3 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attempt.security_logs.map((log, i) => (
                  <tr key={log.id || i}>
                    <td className="px-3 py-2 font-mono text-[10.5px] text-slate-600 whitespace-nowrap">{log.timestamp_eat || formatUgandanTime(log.timestamp)}</td>
                    <td className="px-3 py-2 font-black text-[10px]">{log.level}</td>
                    <td className="px-3 py-2 font-bold text-slate-800 whitespace-nowrap">{log.action}</td>
                    <td className="px-3 py-2 font-mono text-[10.5px] text-slate-500 whitespace-nowrap">{log.ip_address || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-900">
            ✓ Clean proctoring session — no security warnings were logged during this test.
          </div>
        )}
      </div>
      </div>
      )}

      {/* TAB 2: ANSWERS */}
      {activeTab === 'answers' && (
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-6">
        {(attempt.feedback || attempt.structured_grades?.general_feedback) && (
          <div className="p-4 bg-purple-50 border border-purple-200 rounded-2xl text-purple-950 text-xs space-y-1">
            <span className="font-extrabold text-[10px] uppercase tracking-wider text-purple-800 block">
              👨‍🏫 Lecturer Overall Assessment Feedback:
            </span>
            <p className="italic font-semibold">{attempt.feedback || attempt.structured_grades?.general_feedback}</p>
          </div>
        )}
        <h3 className="text-sm font-bold text-slate-850 uppercase tracking-wider">Detailed Answer Breakdown &amp; Explanations</h3>

        <div className="space-y-4">
          {questions.map((q, idx) => {
            const rawStudentAns = attempt.answers?.[strVal(q.id)] ?? attempt.answers?.[q.id];
            let studentText = '';
            let studentGraph = attempt.answers?.[`${q.id}_graph`] || null;
            let studentTable = null;

            if (typeof rawStudentAns === 'object' && rawStudentAns !== null) {
              studentText = (rawStudentAns.text || '')
                .split('\n')
                .filter(line => !line.trim().startsWith('|'))
                .join('\n')
                .trim();
              if (rawStudentAns.graph_image) studentGraph = rawStudentAns.graph_image;
              if (rawStudentAns.table_data) studentTable = rawStudentAns.table_data;
            } else {
              studentText = String(rawStudentAns || '')
                .split('\n')
                .filter(line => !line.trim().startsWith('|'))
                .join('\n')
                .trim();
            }

            const correctAns = strVal(q.correct_answer);
            const autoCorrect = q.question_type === 'short'
              ? (studentText && correctAns && studentText.toLowerCase() === correctAns.toLowerCase())
              : (studentText && correctAns && studentText.toUpperCase() === correctAns.toUpperCase());
            const qGradeEntry = attempt.structured_grades?.[String(q.id)] ?? attempt.structured_grades?.[q.id];
            const manualPts = (qGradeEntry && typeof qGradeEntry === 'object' && qGradeEntry.points_awarded !== undefined && qGradeEntry.points_awarded !== '')
              ? Number(qGradeEntry.points_awarded)
              : (typeof qGradeEntry === 'number' ? qGradeEntry : null);
            const awardedPts = manualPts !== null ? manualPts : (autoCorrect ? Number(q.points || 1) : 0);
            const qComment = (qGradeEntry && typeof qGradeEntry === 'object') ? qGradeEntry.comment : '';
            const isCorrect = awardedPts > 0;

            return (
              <div key={q.id} className={`p-4 rounded-2xl border transition-all ${isCorrect ? 'bg-emerald-50/50 border-emerald-200' : 'bg-red-50/50 border-red-200'}`}>
                
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Q{idx + 1} ({q.question_type.toUpperCase()} · {q.points} Point{q.points > 1 ? 's' : ''})
                    </span>
                    <h4 className="font-bold text-slate-850 text-sm">{q.question_text}</h4>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded text-[10px] font-extrabold border whitespace-nowrap ${isCorrect ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-red-100 text-red-800 border-red-300'}`}>
                    {isCorrect ? `✓ ${awardedPts} / ${q.points} PTS` : `✗ 0 / ${q.points} PTS`}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 text-xs">
                  <div className={`p-3 rounded-xl border ${isCorrect ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'} space-y-2`}>
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">Student Selected Answer</span>
                    <span className={`font-bold text-sm block mt-0.5 whitespace-pre-wrap ${isCorrect ? 'text-emerald-800' : 'text-red-700'}`}>
                      {formatAnswerText(q, studentText)}
                    </span>

                    {/* Candidate Attached Graph */}
                    {studentGraph && (
                      <div className="pt-2 border-t border-slate-200/60 space-y-1">
                        <span className="text-[10px] font-black uppercase text-indigo-900 block">📈 Attached Plotted Graph:</span>
                        <img
                          src={studentGraph}
                          alt="Student Plotted Graph"
                          className="max-h-48 rounded-lg border border-indigo-200 bg-white p-1"
                        />
                      </div>
                    )}

                    {/* Candidate Attached Table */}
                    {studentTable && Array.isArray(studentTable.headers) && studentTable.headers.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/60 space-y-1">
                        <span className="text-[10px] font-black uppercase text-amber-900 block">📊 Attached Structured Table:</span>
                        <div className="overflow-x-auto bg-white rounded-lg border border-amber-200 p-1">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-amber-100/70 border-b border-amber-200">
                                {studentTable.headers.map((h, hi) => (
                                  <th key={hi} className="p-1 border-r border-amber-200 font-bold text-amber-950">{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(studentTable.rows || []).map((row, ri) => (
                                <tr key={ri} className="border-b border-slate-100">
                                  {row.map((cell, ci) => (
                                    <td key={ci} className="p-1 border-r border-slate-100 text-slate-800 font-medium">{cell || '-'}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-100/60 border border-emerald-300">
                    <span className="text-[10px] text-emerald-900 font-bold uppercase block">✓ Official Correct Answer Key</span>
                    <span className="font-bold text-sm text-emerald-950 block mt-0.5">
                      {formatAnswerText(q, correctAns)}
                    </span>
                  </div>
                </div>

                {qComment && (
                  <div className="mt-3 p-3 bg-purple-50 rounded-xl border border-purple-200 text-xs text-purple-900 space-y-0.5">
                    <span className="font-bold text-purple-800 text-[10px] uppercase block">✍️ Examiner Remark:</span>
                    <p className="italic">{qComment}</p>
                  </div>
                )}

                {q.explanation && (
                  <div className="mt-3 p-3 bg-white/80 rounded-xl border border-slate-200 text-xs text-slate-650 space-y-0.5">
                    <span className="font-bold text-brand-medium text-[10px] uppercase block">💡 Lecturer Explanation:</span>
                    <p className="italic">{q.explanation}</p>
                  </div>
                )}

              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center justify-between pt-2">
        <button
          onClick={() => router.push('/dashboard/tests')}
          className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs rounded-xl transition-all cursor-pointer"
        >
          ← Return to Test Portal
        </button>

        <button
          onClick={() => router.push(`/dashboard/tests/${testId}`)}
          className="px-5 py-2.5 bg-brand-light hover:bg-brand-medium text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
        >
          Retake Test →
        </button>
      </div>

    </div>
  );
}

function strVal(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'object') {
    return (val.text || '')
      .split('\n')
      .filter(line => !line.trim().startsWith('|'))
      .join('\n')
      .trim();
  }
  return String(val)
    .split('\n')
    .filter(line => !line.trim().startsWith('|'))
    .join('\n')
    .trim();
}

function formatAnswerText(q, key) {
  if (!key) return '(No Answer Provided)';
  const k = String(key).trim();
  if (q.question_type === 'mcq') {
    const upper = k.toUpperCase();
    if (upper === 'A' && q.option_a) return `Option A: ${q.option_a}`;
    if (upper === 'B' && q.option_b) return `Option B: ${q.option_b}`;
    if (upper === 'C' && q.option_c) return `Option C: ${q.option_c}`;
    if (upper === 'D' && q.option_d) return `Option D: ${q.option_d}`;
  }
  return k;
}

function formatUgandanTime(dateStr) {
  if (!dateStr) return 'N/A';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleString('en-UG', {
      timeZone: 'Africa/Kampala',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }) + ' EAT';
  } catch {
    return dateStr;
  }
}

function renderSubmissionTypeBadge(type, reason) {
  const t = (type || '').toLowerCase();
  if (t === 'security logs' || (reason && (reason.toLowerCase().includes('security') || reason.toLowerCase().includes('tab switch') || reason.toLowerCase().includes('lockdown')))) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-red-100 text-red-800 border border-red-300">
        <span>🛡️</span>
        <span>Security Logs Triggered</span>
      </span>
    );
  }
  if (t === 'system' || (reason && (reason.toLowerCase().includes('duration') || reason.toLowerCase().includes('timeout') || reason.toLowerCase().includes('window closed') || reason.toLowerCase().includes('auto-finalized') || reason.toLowerCase().includes('ended')))) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-800 border border-amber-300">
        <span>⏱️</span>
        <span>System Auto-Submit</span>
      </span>
    );
  }
  if (t === 'manual') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
        <span>✅</span>
        <span>Manual Submission</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-slate-100 text-slate-800 border border-slate-300">
      <span>⏱️</span>
      <span>System Auto-Submit</span>
    </span>
  );
}
