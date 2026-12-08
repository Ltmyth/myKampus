'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { ScorecardSkeleton } from '@/components/PortalSkeletons';
import AlertBanner from '@/components/AlertBanner';
import ImageLightboxModal from '@/components/ImageLightboxModal';
import QuestionTableViewer from '@/components/QuestionTableViewer';

export default function ExamResultsPage() {
  const { id: examId } = useParams();
  const { user } = useAuth();
  const router = useRouter();

  const [attempt, setAttempt] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [lightboxImage, setLightboxImage] = useState(null);
  // Two scorecard tabs: Logs first (default), Answers second (flashing cue)
  const [activeTab, setActiveTab] = useState('logs');

  useEffect(() => {
    if (examId) {
      loadResults();
    }
  }, [examId]);

  async function loadResults() {
    let isRedirecting = false;
    try {
      setLoading(true);
      setErrorMsg('');
      let targetAttemptId = null;

      // Extract attemptId from query parameters
      if (typeof window !== 'undefined') {
        const searchParams = new URLSearchParams(window.location.search);
        targetAttemptId = searchParams.get('attemptId');
      }

      if (!targetAttemptId) {
        // Fetch user's attempts to find the one for this exam
        const attemptsData = await api.get('/attempts/').catch(() => []);
        const attemptsList = Array.isArray(attemptsData) ? attemptsData : (attemptsData?.results || []);
        const matchingAttempts = attemptsList.filter(att => Number(att.exam) === Number(examId));
        const userAttempt = matchingAttempts.find(att => Boolean(att.completed_at)) || matchingAttempts[0];

        if (!userAttempt) {
          setErrorMsg('No graded attempt found for this exam.');
          return;
        }

        if (!userAttempt.completed_at) {
          // Not completed, redirect to take exam without flashing null-attempt state
          isRedirecting = true;
          router.replace(`/dashboard/exams/${examId}`);
          return;
        }
        targetAttemptId = userAttempt.id;
      }

      // Fetch results details (includes questions and correct options)
      const data = await api.get(`/attempts/${targetAttemptId}/results/`);
      const resolvedAttempt = data?.attempt || (data?.id ? data : null);

      if (data?.is_results_released === false && (!user || user.role === 'student')) {
        setErrorMsg(data.detail || 'Examination results are currently withheld by the Academic Registrar / Dean and will be visible once released.');
        setAttempt(resolvedAttempt);
        setQuestions([]);
        return;
      }

      if (!resolvedAttempt) {
        setErrorMsg(data?.detail || 'Examination scorecard data is currently unavailable. Please return to the Exams Portal and try again.');
        setAttempt(null);
        setQuestions([]);
        return;
      }

      setAttempt(resolvedAttempt);
      setQuestions(data?.questions || []);

    } catch (err) {
      setErrorMsg(err.message || 'Failed to load results.');
    } finally {
      if (!isRedirecting) {
        setLoading(false);
      }
    }
  }

  if (loading) {
    return <ScorecardSkeleton />;
  }

  if (errorMsg || !attempt) {
    return (
      <div className="max-w-lg mx-auto py-20 px-4 space-y-4">
        <AlertBanner
          type="warning"
          title="Results Status"
          message={errorMsg || 'Examination scorecard could not be loaded for this attempt.'}
          action={
            <button
              onClick={() => router.push('/dashboard/exams')}
              className="px-5 py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer"
            >
              Return to Exams Portal
            </button>
          }
        />
      </div>
    );
  }

  const isUngraded = attempt?.is_graded === false;
  const rawPassMark = attempt?.pass_mark ?? attempt?.pass_percentage;
  const passMark = rawPassMark !== undefined && rawPassMark !== null ? Number(rawPassMark) : 0;
  const passed = isUngraded ? false : (attempt?.passed !== undefined && attempt?.passed !== null ? Boolean(attempt.passed) : (Number(attempt?.score || 0) >= passMark));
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
                Clarke International University · Official Examination Scorecard
              </span>
              <h1 className="text-lg sm:text-xl font-black text-slate-900 mt-1">
                {attempt.exam_title}
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Course: <strong className="text-slate-700">[{attempt.exam_course_code}] {attempt.exam_course_name}</strong> · Lecturer: {attempt.lecturer_name || 'N/A'}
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
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Candidate Full Name</span>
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
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Examination Status</span>
            {isUngraded ? (
              <span className="font-extrabold block text-amber-700">⏳ UNGRADED</span>
            ) : (
              <span className={`font-extrabold block ${passed ? 'text-emerald-700' : 'text-red-700'}`}>
                {passed ? `PASSED (≥ ${passMark} pts)` : `FAILED (< ${passMark} pts)`}
              </span>
            )}
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Grade Outcome</span>
            <span className="font-extrabold text-slate-900 block">
              {isUngraded ? 'Pending Final Grading' : `${attempt.score} pts${Number(attempt.total_points || 0) > 0 ? ` (of ${attempt.total_points} max)` : ' Final'}`}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Assessment Score & Timing Banner */}
      <div className={`rounded-3xl p-8 border shadow-sm text-center relative overflow-hidden ${
        isUngraded
          ? 'bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white border-indigo-500/40'
          : (passed ? 'bg-gradient-to-br from-emerald-900 to-brand-dark text-white border-brand-light/30' : 'bg-gradient-to-br from-red-950 to-slate-900 text-white border-red-900/30')
      }`}>

        {isUngraded ? (
          <span className="inline-block px-3.5 py-1 rounded-full text-xs font-black tracking-wider uppercase border mb-3 bg-indigo-500/20 text-indigo-200 border-indigo-400/40">
            ⏳ UNGRADED SUBMISSION
          </span>
        ) : (
          <span className={`inline-block px-3.5 py-1 rounded-full text-xs font-black tracking-wider uppercase border mb-3 ${passed ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-red-500/20 text-red-300 border-red-500/30'}`}>
            {passed ? '🎉 EXAMINATION PASSED' : '⚠️ EXAMINATION FAILED'}
          </span>
        )}

        {/* Big Score Display */}
        <div className="my-4">
          {isUngraded ? (
            <>
              <span className="text-4xl sm:text-5xl font-black tracking-tight text-indigo-200">Pending Final Grading</span>
              {Number(attempt.total_points || 0) > 0 && user?.role !== 'student' && (
                <p className="text-xs text-amber-200 font-bold mt-2">
                  Autograded Draft: {attempt.earned_points} pts (of {attempt.total_points} paper pts) — Not Finalized
                </p>
              )}
              <p className="text-xs text-white/70 font-semibold mt-1.5">
                Official pass/fail outcome will appear after lecturer grading is finalized.
              </p>
            </>
          ) : (
            <>
              <span className="text-6xl sm:text-7xl font-black tracking-tight">
                {attempt.exam_max_score != null ? `${attempt.score}%` : `${attempt.score} pts`}
              </span>
              {Number(attempt.effective_max_score || attempt.total_points || 0) > 0 && (
                <p className="text-sm text-emerald-200 font-black mt-1.5">
                  Points Considered: {attempt.earned_points} / {attempt.effective_max_score || attempt.total_points} pts
                  {attempt.percentage_score !== undefined && attempt.percentage_score !== null ? ` (${attempt.percentage_score}%)` : ''}
                </p>
              )}
              {Number(attempt.exam_weight_percentage ?? 100) < 100 && (
                <p className="text-xs text-amber-200 font-bold mt-1">
                  Exam Contribution to Final Score: {attempt.weighted_contribution}% out of {attempt.exam_weight_percentage}% Weight (Coursework: {attempt.coursework_weight_percentage}%)
                </p>
              )}
              <p className="text-xs text-white/70 font-semibold mt-1.5">
                Pass Mark Target: {passMark}{attempt.exam_max_score != null ? '%' : ' pts'} · Official Evaluation: {passed ? 'Academic Clearance Satisfied' : 'Supplementary Recommended'}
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
              {elapsedMinutes !== null ? `${elapsedMinutes}m elapsed` : 'N/A'} ({attempt.duration_minutes || 60}m cap)
            </span>
          </div>
          <div>
            <span className="text-white/60 text-[10px] uppercase font-bold block">🛡️ Submission Mode</span>
            <span className="font-extrabold text-amber-200 block mt-0.5 truncate">
              {attempt.submission_type_display || (attempt.submission_type === 'manual' ? 'MANUAL SUBMISSION' : (attempt.submission_type === 'security logs' ? 'SECURITY LOGS TRIGGERED' : 'SYSTEM AUTO-SUBMIT'))}
            </span>
          </div>
        </div>

        {/* Proctoring & AI Surveillance Audit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-3xl mx-auto mt-3 text-left text-xs">
          <div className="bg-black/20 p-3 rounded-xl border border-white/10 flex items-center justify-between">
            <span className="text-white/70 text-[11px] font-medium">Proctoring Tab Switch Count:</span>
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
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <span>🛡️</span>
            <span>Security &amp; Proctoring Audit Logs ({attempt.security_logs?.length || 0})</span>
          </h3>
        </div>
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
          <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl text-xs font-semibold text-emerald-900">
            ✓ Clean proctoring session — no security warnings were logged during this examination.
          </div>
        )}
      </div>
      </div>
      )}

      {/* TAB 2: ANSWERS */}
      {activeTab === 'answers' && (
      <div className="bg-white rounded-3xl p-6 md:p-8 shadow-sm border border-slate-100 space-y-6">
        <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider border-b border-slate-100 pb-3 flex items-center justify-between">
          <span>Questionnaire Breakdown &amp; Performance</span>
          <span className="text-xs text-slate-500 font-semibold lowercase">
            {questions.length} total question{questions.length === 1 ? '' : 's'}
          </span>
        </h3>

        <div className="space-y-6 divide-y divide-slate-150">
          {questions.map((q, idx) => {
            const rawAns = attempt.answers?.[q.id.toString()] ?? attempt.answers?.[q.id];
            const rawAnsText = (typeof rawAns === 'object' && rawAns !== null) ? rawAns.text : rawAns;
            // Clean written response without raw pipe table text lines
            const studentAns = typeof rawAnsText === 'string'
              ? rawAnsText.split('\n').filter(line => !line.trim().startsWith('|')).join('\n').trim()
              : rawAnsText;
            const studentTable = (typeof rawAns === 'object' && rawAns !== null) ? (rawAns.table_data || rawAns.table) : null;
            const studentGraph = (typeof rawAns === 'object' && rawAns !== null) ? rawAns.graph_image : (attempt.answers?.[`${q.id}_graph`] || null);
            const correctAns = q.correct_option;
            const qType = (q.question_type || 'mcq').toLowerCase();
            const isMCQ = qType === 'mcq';
            const isCorrect = isMCQ && studentAns && correctAns && studentAns.toString().trim().toUpperCase() === correctAns.toString().trim().toUpperCase();
            const qPoints = q.points ?? 1;

            return (
              <div key={q.id} className="pt-6 first:pt-0 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[10px] font-black uppercase">
                      Section {q.section || 'A'}
                    </span>
                    <span className="text-xs font-bold text-slate-500">
                      Q{q.question_number || idx + 1}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${isMCQ
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : qType === 'calculation'
                          ? 'bg-blue-100 text-blue-900 border-blue-200'
                          : qType === 'tabular'
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-purple-100 text-purple-900 border-purple-200'
                      }`}>
                      {isMCQ ? '🔘 Multiple Choice' : qType === 'calculation' ? '🧮 Calculation' : qType === 'tabular' ? '📊 Tabular' : '✍️ Structured / Essay'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">
                      Value: {qPoints} Mark{Number(qPoints) === 1 ? '' : 's'}
                    </span>
                    {isMCQ && (
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border uppercase tracking-wider ${isCorrect ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 'bg-red-50 text-red-700 border-red-100'}`}>
                        {isCorrect ? '✓ Correct' : '✕ Incorrect'}
                      </span>
                    )}
                  </div>
                </div>

                <h4 className="text-sm font-bold text-slate-880 leading-relaxed whitespace-pre-wrap">
                  {q.question_text}
                </h4>

                {/* Formula / Given Parameters */}
                {q.formula_data && (
                  <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                    <span className="text-[10px] font-sans font-extrabold uppercase text-blue-800 block mb-0.5">
                      🧮 Formula / Given Parameters:
                    </span>
                    {q.formula_data}
                  </div>
                )}

                {/* Question Image Diagram with Lightbox Zoom */}
                {q.image_data && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-center space-y-1.5 group">
                    <div
                      className="relative inline-block cursor-pointer"
                      onClick={() => setLightboxImage({ src: q.image_data, caption: q.image_caption || 'Question diagram' })}
                      title="Click to expand diagram in high-resolution lightbox"
                    >
                      <img
                        src={q.image_data}
                        alt={q.image_caption || 'Question diagram'}
                        className="max-h-64 mx-auto rounded-xl object-contain border border-slate-200 bg-white p-1 hover:brightness-95 transition"
                      />
                      <div className="absolute bottom-2 right-2 px-2 py-0.5 bg-black/75 hover:bg-black/90 text-white text-[9.5px] font-extrabold rounded-lg backdrop-blur-xs flex items-center gap-1 shadow-md">
                        🔍 Enlarge
                      </div>
                    </div>
                    {q.image_caption && (
                      <p className="text-xs font-bold text-slate-600 italic">{q.image_caption}</p>
                    )}
                  </div>
                )}

                {/* Question Tabular Data (from table_data or parsed pipe tables) */}
                <QuestionTableViewer
                  tableData={q.table_data}
                  rawText={q.question_text}
                  title={q.table_data?.title || (qType === 'tabular' ? 'Schedule Data' : null)}
                />

                {/* Sub-parts breakdown if present */}
                {Array.isArray(q.sub_parts) && q.sub_parts.length > 0 && (
                  <div className="space-y-1.5 pl-3 border-l-2 border-purple-300">
                    <span className="text-[10px] font-black uppercase tracking-wider text-purple-800 block">
                      Question Sub-Parts Breakdown:
                    </span>
                    {q.sub_parts.map((sp, spIdx) => (
                      <div key={spIdx} className="flex items-start justify-between gap-2 bg-purple-50/50 p-2 rounded-xl border border-purple-200/70 text-xs">
                        <div>
                          <strong className="text-purple-950 mr-1.5">{sp.label || `(${String.fromCharCode(97 + spIdx)})`}</strong>
                          <span className="text-slate-800 font-medium">{sp.text}</span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-extrabold text-[10px] shrink-0">
                          {sp.marks || sp.points || 2} marks
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* MCQ Question Answer Grid */}
                {isMCQ ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-semibold text-slate-700 pt-1">
                      {[
                        { label: 'A', text: q.option_a },
                        { label: 'B', text: q.option_b },
                        { label: 'C', text: q.option_c },
                        { label: 'D', text: q.option_d },
                      ].map((opt) => {
                        const isStudentChoice = studentAns === opt.label;
                        const isCorrectChoice = correctAns === opt.label;

                        let bgStyle = 'bg-slate-50 border-slate-200';
                        let labelStyle = 'bg-white border-slate-300 text-slate-500';

                        if (isCorrectChoice) {
                          bgStyle = 'bg-emerald-50 border-emerald-300 text-emerald-900';
                          labelStyle = 'bg-emerald-600 border-emerald-600 text-white';
                        } else if (isStudentChoice && !isCorrect) {
                          bgStyle = 'bg-red-50 border-red-300 text-red-950';
                          labelStyle = 'bg-red-650 border-red-650 text-white';
                        }

                        return (
                          <div
                            key={opt.label}
                            className={`px-4 py-2.5 rounded-xl border flex items-center space-x-2.5 ${bgStyle}`}
                          >
                            <span className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[10px] border ${labelStyle}`}>
                              {opt.label}
                            </span>
                            <span>{opt.text}</span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
                      <div className={`p-3 rounded-xl border ${isCorrect ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">Student Selected Answer</span>
                        <span className={`font-bold text-sm block mt-0.5 ${isCorrect ? 'text-emerald-800' : 'text-red-700'}`}>
                          {formatExamAnswerText(q, studentAns)}
                        </span>
                      </div>
                      <div className="p-3 rounded-xl bg-emerald-100/60 border border-emerald-300">
                        <span className="text-[10px] text-emerald-900 font-bold uppercase block">✓ Official Correct Answer Key</span>
                        <span className="font-bold text-sm text-emerald-950 block mt-0.5">
                          {formatExamAnswerText(q, correctAns)}
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  /* Non-MCQ Structured / Written / Calculation / Tabular Answer Display */
                  <div className="space-y-2.5 pt-1">
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                          Candidate Submitted Answer / Workings:
                        </span>
                        {studentGraph && (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9.5px] font-black border border-emerald-300">
                            ✓ Graph Attached
                          </span>
                        )}
                      </div>
                      <p className="text-slate-850 font-medium whitespace-pre-wrap leading-relaxed text-xs">
                        {studentAns ? (typeof studentAns === 'object' ? JSON.stringify(studentAns, null, 2) : String(studentAns)) : <span className="italic text-slate-400">(No written answer provided)</span>}
                      </p>
                    </div>

                    {/* Candidate Submitted Plotted Graph */}
                    {studentGraph && (
                      <div className="p-3 bg-sky-50 border border-sky-300 rounded-xl space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-[10.5px] text-sky-950 font-black uppercase tracking-wider flex items-center gap-1.5">
                            <span>📈</span>
                            <span>Candidate Submitted Graph / Curve:</span>
                          </span>
                          <span className="text-[9.5px] font-bold text-sky-700 bg-sky-100 px-2 py-0.5 rounded border border-sky-200">
                            Candidate Drawing
                          </span>
                        </div>
                        <div
                          className="text-center group relative cursor-pointer inline-block"
                          onClick={() => setLightboxImage({ src: studentGraph, caption: `Candidate Submitted Graph for Question ${q.question_number || idx + 1}` })}
                          title="Click to view full size diagram"
                        >
                          <img
                            src={studentGraph}
                            alt="Candidate Submitted Graph"
                            className="max-h-60 mx-auto rounded-lg object-contain border border-sky-300 bg-white p-1 hover:brightness-95 transition"
                          />
                          <div className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 hover:bg-black/90 text-white text-[9px] font-bold rounded flex items-center gap-1 shadow-xs">
                            🔍 Enlarge Plot
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Candidate Submitted Table (if structured table or markdown pipe schedule) */}
                    {(studentTable && studentTable.headers) ? (
                      <div className="space-y-1">
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Candidate Attached Table Schedule:</span>
                        <QuestionTableViewer tableData={studentTable} title="Candidate Table Submission" />
                      </div>
                    ) : (typeof studentAns === 'object' && studentAns?.headers) ? (
                      <div className="space-y-1">
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Candidate Submitted Table Schedule:</span>
                        <QuestionTableViewer tableData={studentAns} title="Candidate Table Submission" />
                      </div>
                    ) : typeof studentAns === 'string' && studentAns.includes('|') ? (
                      <div className="space-y-1">
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Candidate Submitted Schedule / Table:</span>
                        <QuestionTableViewer rawText={studentAns} title="Candidate Table Submission" />
                      </div>
                    ) : null}

                    {/* Examiner Structured Grading & Marks Awarded */}
                    {attempt.structured_grades && attempt.structured_grades[q.id] && (
                      <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-extrabold uppercase text-emerald-900 tracking-wider">
                            👨‍🏫 Examiner Awarded Score:
                          </span>
                          <span className="font-black text-xs text-emerald-950 bg-emerald-100 px-2.5 py-0.5 rounded-lg border border-emerald-300">
                            {attempt.structured_grades[q.id].marks_awarded ?? attempt.structured_grades[q.id].score ?? 0} / {q.points || 1} Marks
                          </span>
                        </div>
                        {attempt.structured_grades[q.id].feedback && (
                          <p className="text-xs text-emerald-950 font-medium italic mt-1">
                            <strong>Examiner Comment:</strong> &quot;{attempt.structured_grades[q.id].feedback}&quot;
                          </p>
                        )}
                      </div>
                    )}

                    {q.guidelines && (
                      <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-xl text-purple-950 text-xs">
                        <span className="font-extrabold uppercase text-[10px] block text-purple-800 tracking-wider">
                          Official Marking Scheme &amp; Rubric:
                        </span>
                        <p className="mt-0.5 text-[11px] leading-relaxed">{q.guidelines}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}

      <div className="text-center pt-2">
        <button
          onClick={() => router.push('/dashboard/exams')}
          className="px-6 py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-md transition-all active:scale-[0.98] cursor-pointer"
        >
          Return to Exams Portal
        </button>
      </div>

      {/* Diagram Lightbox Modal */}
      <ImageLightboxModal
        isOpen={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        src={lightboxImage?.src}
        caption={lightboxImage?.caption}
      />

    </div>
  );
}

function formatExamAnswerText(q, key) {
  if (!key) return '(No Answer Provided)';
  const k = String(key).trim().toUpperCase();
  if (k === 'A' && q.option_a) return `Option A: ${q.option_a}`;
  if (k === 'B' && q.option_b) return `Option B: ${q.option_b}`;
  if (k === 'C' && q.option_c) return `Option C: ${q.option_c}`;
  if (k === 'D' && q.option_d) return `Option D: ${q.option_d}`;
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
