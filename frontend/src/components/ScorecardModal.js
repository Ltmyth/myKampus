'use client';

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api, formatUgandanTime } from '@/lib/api';
import ImageLightboxModal from '@/components/ImageLightboxModal';
import QuestionTableViewer from '@/components/QuestionTableViewer';
import { SnapshotDetailModal } from '@/components/ProctoringSnapshotArchive';

export default function ScorecardModal({
  isOpen,
  onClose,
  attemptId,
  type = 'exam', // 'exam' | 'test'
  paperId = null,
  candidateName = null,
}) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [attempt, setAttempt] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [retryCount, setRetryCount] = useState(0);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [showAttemptSnapshots, setShowAttemptSnapshots] = useState(false);
  const [attemptSnapshots, setAttemptSnapshots] = useState([]);
  const [loadingAttemptSnapshots, setLoadingAttemptSnapshots] = useState(false);
  const [inspectedSnapshot, setInspectedSnapshot] = useState(null);
  // Two scorecard tabs: 'logs' shows first by default, 'answers' flashes to prompt review
  const [activeTab, setActiveTab] = useState('logs');

  const isStaffViewer = Boolean(
    user && (user.is_superuser || ['admin', 'platform_coordinator', 'lecturer', 'dean', 'faculty_admin', 'faculty_secretary', 'registrar', 'dvc', 'vc'].includes(user.role))
  );

  const handleToggleAttemptSnapshots = async () => {
    if (showAttemptSnapshots) {
      setShowAttemptSnapshots(false);
      return;
    }
    setShowAttemptSnapshots(true);
    if (!attempt) return;
    setLoadingAttemptSnapshots(true);
    try {
      const params = new URLSearchParams();
      if (attempt.student) params.append('student_id', String(attempt.student));
      if (attempt.id) params.append('attempt_id', String(attempt.id));
      if (type === 'exam' && attempt.exam) params.append('exam_id', String(attempt.exam));
      if (type === 'test' && attempt.test) params.append('test_id', String(attempt.test));
      params.append('limit', '100');
      const res = await api.get(`/proctoring-monitor/candidate_snapshots/?${params.toString()}`);
      setAttemptSnapshots(Array.isArray(res) ? res : (res?.results || []));
    } catch (_) {
      setAttemptSnapshots([]);
    } finally {
      setLoadingAttemptSnapshots(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !attemptId) return;

    let isMounted = true;

    async function loadScorecard() {
      try {
        setLoading(true);
        setErrorMsg('');
        setActiveTab('logs');
        setShowAttemptSnapshots(false);

        const endpoint = type === 'test'
          ? `/test-attempts/${attemptId}/results/`
          : `/attempts/${attemptId}/results/`;

        const data = await api.get(endpoint);
        if (!isMounted) return;

        const att = data.attempt || data;
        setAttempt(att);
        setQuestions(data.questions || []);
      } catch (err) {
        if (!isMounted) return;
        console.error('Failed to load scorecard:', err);
        setErrorMsg(err.message || 'Unable to retrieve assessment scorecard from the server.');
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    loadScorecard();

    return () => {
      isMounted = false;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, attemptId, type, onClose, retryCount]);

  if (!isOpen) return null;

  const isExamScorecard = type === 'exam';
  const isUngraded = attempt?.is_graded === false;
  const rawPassMark = attempt?.pass_mark ?? attempt?.pass_percentage;
  const passMark = rawPassMark !== undefined && rawPassMark !== null ? Number(rawPassMark) : 0;
  const passed = isUngraded ? false : (attempt?.passed !== undefined && attempt?.passed !== null ? Boolean(attempt.passed) : (Number(attempt?.score ?? 0) >= passMark));
  const studentDisplayName = attempt?.student_name || candidateName || attempt?.student_username || 'Student Candidate';
  const studentRegNo = attempt?.student_reg_number || attempt?.registration_number || 'N/A';
  const studentEmail = attempt?.student_email || 'N/A';
  const facultyName = attempt?.student_faculty || attempt?.faculty_name || 'Clarke International University';
  const academicYear = attempt?.academic_year || '2026/2027';
  const yearOfStudy = attempt?.year_of_study || 1;
  const semesterVal = attempt?.semester || 1;

  // Elapsed duration
  const startTimeObj = attempt?.started_at ? new Date(attempt.started_at) : (attempt?.start_time ? new Date(attempt.start_time) : null);
  const compTimeObj = attempt?.completed_at ? new Date(attempt.completed_at) : (attempt?.submission_time ? new Date(attempt.submission_time) : null);
  let elapsedMinutes = null;
  if (startTimeObj && compTimeObj && compTimeObj >= startTimeObj) {
    elapsedMinutes = Math.round((compTimeObj - startTimeObj) / 60000);
  }

  const paperTitle = attempt?.exam_title || attempt?.test_title || attempt?.paper_title || (type === 'exam' ? 'Examination Scorecard' : 'Continuous Test Scorecard');
  const courseCode = attempt?.exam_course_code || attempt?.test_course_code || attempt?.course_code || '';
  const courseName = attempt?.exam_course_name || attempt?.test_course_name || attempt?.course_name || '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-4xl w-full my-auto max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 transition-all overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Sticky Header Bar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/90 backdrop-blur-xs shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-brand-dark to-brand-light text-white flex items-center justify-center text-lg font-black shadow-xs shrink-0">
              🎓
            </div>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-brand-dark bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  CIU Official Scorecard
                </span>
                <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                  {type === 'exam' ? '📝 End of Sem Exam' : '🧪 Continuous Assessment'}
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 truncate mt-0.5">
                {paperTitle}
              </h2>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            <button
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center space-x-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
              title="Print Scorecard"
            >
              <span>🖨️</span>
              <span>Print</span>
            </button>
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 hover:text-slate-900 flex items-center justify-center text-base font-bold transition cursor-pointer"
              title="Close Scorecard Pop-up"
              aria-label="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-6 sm:p-7 overflow-y-auto space-y-6 flex-1">
          {loading && (
            <div className="py-20 text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-full border-4 border-emerald-500/20 border-t-emerald-600 animate-spin"></div>
              <p className="text-xs font-bold text-slate-500">Retrieving official assessment scorecard...</p>
            </div>
          )}

          {errorMsg && !loading && (
            <div className="p-6 bg-red-50 border border-red-200 rounded-2xl text-center space-y-3">
              <div className="text-2xl">⚠️</div>
              <p className="text-xs font-semibold text-red-800">{errorMsg}</p>
              <button
                onClick={() => setRetryCount(c => c + 1)}
                className="px-4 py-2 bg-red-600 text-white rounded-xl text-xs font-bold hover:bg-red-700 transition cursor-pointer"
              >
                Retry Loading
              </button>
            </div>
          )}

          {!loading && !errorMsg && attempt && (
            <div className="space-y-6">

              {/* Top Banner Info */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Course & Academic Context</span>
                    <span className="text-xs sm:text-sm font-black text-slate-800">
                      {courseCode ? `[${courseCode}] ` : ''}{courseName || 'Clarke International University Assessment'}
                    </span>
                    {attempt.lecturer_name && (
                      <p className="text-[11px] text-slate-500 font-medium">Lecturer: {attempt.lecturer_name}</p>
                    )}
                  </div>
                  <div className="self-start sm:self-center">
                    {renderModalSubmissionBadge(attempt.submission_type, attempt.auto_submitted_reason, attempt.completed_at)}
                  </div>
                </div>

                {/* Candidate Personal & Scope Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200/80 text-xs">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Candidate Name</span>
                    <span className="font-extrabold text-slate-900 block truncate">{studentDisplayName}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Registration Number</span>
                    <span className="font-mono font-bold text-brand-dark block">{studentRegNo}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Scope / Year</span>
                    <span className="font-bold text-slate-800 block">Year {yearOfStudy} · Sem {semesterVal}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Academic Session</span>
                    <span className="font-bold text-emerald-800 block">{academicYear}</span>
                  </div>
                  <div className="col-span-2 sm:col-span-2">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Faculty / School</span>
                    <span className="font-semibold text-slate-700 block truncate">{facultyName}</span>
                  </div>
                  <div className="col-span-2 sm:col-span-2">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Student Email</span>
                    <span className="font-mono text-[11px] text-slate-600 block truncate">{studentEmail}</span>
                  </div>
                </div>
              </div>

              {/* Assessment Score & Timing Hero Card */}
              <div className={`rounded-3xl p-6 sm:p-7 border shadow-sm text-center relative overflow-hidden ${isUngraded
                  ? 'bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white border-indigo-500/40'
                  : (passed ? 'bg-gradient-to-br from-emerald-900 via-brand-dark to-slate-900 text-white border-brand-light/30' : 'bg-gradient-to-br from-red-950 via-slate-900 to-black text-white border-red-900/40')
                }`}>
                {isUngraded ? (
                  <span className="inline-block px-3.5 py-1 rounded-full text-xs font-black tracking-wider uppercase border mb-2 bg-indigo-500/20 text-indigo-300 border-indigo-500/40">
                    ⏳ UNGRADED SUBMISSION
                  </span>
                ) : (
                  <span className={`inline-block px-3.5 py-1 rounded-full text-xs font-black tracking-wider uppercase border mb-2 ${passed ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-red-500/20 text-red-300 border-red-500/30'}`}>
                    {passed ? '🎉 ASSESSMENT PASSED' : '⚠️ ASSESSMENT FAILED'}
                  </span>
                )}

                <div className="my-3">
                  {isUngraded ? (
                    <div>
                      <span className="text-3xl sm:text-4xl font-black tracking-tight text-indigo-200">Pending Evaluation</span>
                      {Number(attempt.total_points || 0) > 0 && isStaffViewer && (
                        <p className="text-xs text-amber-200 font-bold mt-1">
                          Autograded Draft: {attempt.earned_points} pts (of {attempt.total_points} paper pts) — Not Finalized
                        </p>
                      )}
                      <p className="text-xs text-white/70 font-semibold mt-1">
                        Outcome: Awaiting Lecturer &amp; Authorised User Final Grading
                      </p>
                    </div>
                  ) : (
                    <div>
                      <span className="text-5xl sm:text-6xl font-black tracking-tight">
                        {isExamScorecard && attempt.exam_max_score == null
                          ? `${attempt.score ?? 0} pts`
                          : `${attempt.score ?? 0}%`}
                      </span>
                      {Number(attempt.effective_max_score || attempt.total_points || 0) > 0 && (
                        <p className="text-sm text-emerald-200 font-black mt-1">
                          Points Considered: {attempt.earned_points} / {attempt.effective_max_score || attempt.total_points} pts
                          {attempt.percentage_score !== undefined && attempt.percentage_score !== null ? ` (${attempt.percentage_score}%)` : ''}
                        </p>
                      )}
                      {isExamScorecard && Number(attempt.exam_weight_percentage ?? 100) < 100 && (
                        <p className="text-xs text-amber-200 font-bold mt-1">
                          Final Course Contribution: {attempt.weighted_contribution}% out of {attempt.exam_weight_percentage}% Exam Weight (Coursework: {attempt.coursework_weight_percentage}%)
                        </p>
                      )}
                      <p className="text-xs text-white/70 font-semibold mt-1">
                        Pass Mark Benchmark: {passMark}{isExamScorecard && attempt.exam_max_score == null ? ' pts' : '%'} · Outcome: {passed ? 'Clearance Satisfied' : 'Supplemental Required'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Timing & Proctoring Audit Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-black/30 p-3.5 rounded-2xl border border-white/10 max-w-2xl mx-auto text-xs text-left mt-4">
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">🟢 Started (EAT)</span>
                    <span className="font-mono font-bold text-white text-[10.5px] block mt-0.5">
                      {formatTime(attempt.started_at || attempt.start_time)}
                    </span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">🔴 Submitted (EAT)</span>
                    <span className="font-mono font-bold text-white text-[10.5px] block mt-0.5">
                      {formatTime(attempt.completed_at || attempt.submission_time)}
                    </span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">⏱️ Elapsed Time</span>
                    <span className="font-bold text-white block mt-0.5">
                      {elapsedMinutes !== null ? `${elapsedMinutes}m elapsed` : 'N/A'} ({attempt.duration_minutes || 60}m cap)
                    </span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">🛡️ Proctoring State</span>
                    <span className={`font-mono font-bold text-[11px] block mt-0.5 ${attempt.tab_switches_count > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                      {attempt.tab_switches_count > 0 ? `⚠️ ${attempt.tab_switches_count} Switches` : '✓ Clean (0)'}
                    </span>
                  </div>
                </div>

                {/* Security trigger audit */}
                {attempt.auto_submitted_reason && (
                  <div className="mt-3 text-left max-w-2xl mx-auto p-2.5 bg-black/25 rounded-xl border border-white/10 text-xs">
                    <span className="text-white/70 font-semibold">Security / Completion Note: </span>
                    <span className="text-amber-200 font-bold">{attempt.auto_submitted_reason}</span>
                  </div>
                )}

                {/* Late submission notice */}
                {attempt.is_late && (
                  <div className="mt-3 p-3 bg-amber-500/20 border border-amber-400/40 rounded-xl max-w-2xl mx-auto text-left text-xs text-amber-200">
                    <span className="px-2 py-0.5 rounded bg-amber-400 text-amber-950 font-extrabold text-[10px] uppercase">
                      ⚠️ Late Submission Flagged
                    </span>
                    {attempt.late_submission_reason && (
                      <p className="mt-1 text-white/90 italic">
                        <strong>Student Justification:</strong> &quot;{attempt.late_submission_reason}&quot;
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
                    className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${activeTab === 'logs'
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
                      }`}
                  >
                    <span>🛡️</span>
                    <span>Logs</span>
                    <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${activeTab === 'logs' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                      }`}>
                      {(attempt.security_logs?.length || 0) + (attempt.proctoring_summary?.camera_events?.length || 0)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('answers')}
                    className={`relative px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${activeTab === 'answers'
                        ? 'bg-emerald-700 text-white shadow-md ring-2 ring-emerald-300'
                        : 'bg-amber-500 hover:bg-amber-600 text-white shadow-md ring-2 ring-amber-300 animate-pulse'
                      }`}
                    title="Click to inspect full question answers and awarded points"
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

              {activeTab === 'logs' && (
                <div className="space-y-6">
                  {/* Camera State & Proctoring Integrity Summary (For Lecturers & Admins While Grading) */}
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
                    const camEvents = Array.isArray(pSum.camera_events) && pSum.camera_events.length > 0
                      ? pSum.camera_events
                      : (Array.isArray(attempt.camera_events) ? attempt.camera_events : []);

                    return (
                      <div className={`rounded-2xl p-5 border shadow-2xs space-y-3 ${hasViolation
                          ? 'bg-red-50/80 border-red-300'
                          : 'bg-emerald-50/50 border-emerald-200'
                        }`}>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2.5">
                          <div className="flex items-center space-x-2">
                            <span className="text-lg">{hasViolation ? '🚨' : '📷'}</span>
                            <div>
                              <h3 className={`text-xs font-extrabold uppercase tracking-wider ${hasViolation ? 'text-red-900' : 'text-emerald-900'}`}>
                                Camera &amp; Proctoring Integrity Summary (Grading Reference)
                              </h3>
                              <p className={`text-[11px] font-medium ${hasViolation ? 'text-red-700' : 'text-emerald-700'}`}>
                                Logged webcam status, lens obstruction checks, and candidate visibility telemetry attached to this scorecard.
                              </p>
                            </div>
                          </div>
                          <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase border ${hasViolation
                              ? 'bg-red-600 text-white border-red-700'
                              : (camState === 'camera_on' ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-slate-200 text-slate-700 border-slate-300')
                            }`}>
                            {stateLabel}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                          <div className="bg-white/90 p-2.5 rounded-xl border border-slate-200">
                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera On</span>
                            <span className="font-black text-sm text-emerald-700">
                              {Number(pSum.camera_on_incidents ?? 0)}
                            </span>
                          </div>
                          <div className="bg-white/90 p-2.5 rounded-xl border border-slate-200">
                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera Off</span>
                            <span className={`font-black text-sm ${Number(pSum.camera_off_incidents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                              {Number(pSum.camera_off_incidents ?? 0)}
                            </span>
                          </div>
                          <div className="bg-white/90 p-2.5 rounded-xl border border-slate-200">
                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera Blocked</span>
                            <span className={`font-black text-sm ${Number(pSum.camera_blocked_incidents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                              {Number(pSum.camera_blocked_incidents ?? 0)}
                            </span>
                          </div>
                          <div className="bg-white/90 p-2.5 rounded-xl border border-slate-200">
                            <span className="text-[10px] font-bold text-slate-400 uppercase block">No Face Detected</span>
                            <span className={`font-black text-sm ${Number(pSum.face_not_visible_incidents ?? 0) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                              {Number(pSum.face_not_visible_incidents ?? 0)}
                            </span>
                          </div>
                          <div className="bg-white/90 p-2.5 rounded-xl border border-slate-200">
                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Total Violations</span>
                            <span className={`font-black text-sm ${Number(pSum.total_camera_violations ?? attempt.camera_violation_count ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                              {Number(pSum.total_camera_violations ?? attempt.camera_violation_count ?? 0)} <span className="text-[10px] font-bold text-slate-500">({Number(pSum.snapshots_count ?? 0)} snaps)</span>
                            </span>
                          </div>
                        </div>

                        {pSum.grading_advisory && (
                          <div className={`p-3 rounded-xl text-xs font-semibold border ${hasViolation
                              ? 'bg-red-100/90 border-red-300 text-red-950'
                              : 'bg-white/80 border-emerald-200 text-emerald-900'
                            }`}>
                            {hasViolation ? '⚠️ ' : '✓ '}{pSum.grading_advisory}
                          </div>
                        )}

                        {isStaffViewer && Number(pSum.snapshots_count ?? 0) > 0 && (
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between">
                              <button
                                type="button"
                                onClick={handleToggleAttemptSnapshots}
                                className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-extrabold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                              >
                                <span>🖼️</span>
                                <span>
                                  {showAttemptSnapshots
                                    ? `Hide Stored Database Snapshots (${Number(pSum.snapshots_count ?? 0)})`
                                    : `Inspect Individual Stored Snapshots (${Number(pSum.snapshots_count ?? 0)})`}
                                </span>
                              </button>
                              <span className="text-[10.5px] text-slate-500 font-medium">
                                Click any frame to inspect full image &amp; prune date
                              </span>
                            </div>

                            {showAttemptSnapshots && (
                              <div className="bg-white rounded-xl border border-slate-200 p-3">
                                {loadingAttemptSnapshots ? (
                                  <div className="py-6 text-center text-xs text-slate-500 font-semibold">
                                    Loading stored database snapshots for this attempt...
                                  </div>
                                ) : attemptSnapshots.length === 0 ? (
                                  <div className="py-6 text-center text-xs text-slate-400">
                                    No stored snapshots found for this attempt.
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                    {attemptSnapshots.map((snap) => (
                                      <div
                                        key={snap.id}
                                        onClick={() => setInspectedSnapshot(snap)}
                                        className="bg-slate-50 hover:bg-emerald-50/50 border border-slate-200 hover:border-emerald-400 rounded-xl p-2 space-y-1 cursor-pointer transition group"
                                      >
                                        {snap.image_data ? (
                                          <img src={snap.image_data} alt={`Snapshot #${snap.id}`} className="w-full h-24 object-cover rounded-lg bg-black" />
                                        ) : (
                                          <div className="w-full h-24 bg-slate-200 rounded-lg flex items-center justify-center text-[10px] font-bold text-slate-500">
                                            Camera Off
                                          </div>
                                        )}
                                        <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-600">
                                          <span>#{snap.id}</span>
                                          <span className={snap.is_camera_active ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                                            {(snap.camera_state || (snap.is_camera_active ? 'on' : 'off')).replace(/_/g, ' ')}
                                          </span>
                                        </div>
                                        <div className="text-[9px] text-blue-800 font-bold truncate">
                                          {snap.effective_prune_at ? `🗓️ Prunes in ${snap.days_until_prune ?? '?'}d` : '📌 Pinned'}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {camEvents.length > 0 && (
                          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                            <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase text-slate-600">
                              Chronological Camera State &amp; Visibility Log ({camEvents.length})
                            </div>
                            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-[11px]">
                              {camEvents.map((ev, i) => {
                                const isWarn = ev.severity === 'WARNING' || ['camera_off', 'camera_blocked', 'face_not_visible'].includes(ev.state);
                                return (
                                  <div key={i} className="px-3 py-2 flex items-start justify-between gap-3">
                                    <div className="flex items-start gap-2 min-w-0">
                                      <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase shrink-0 ${isWarn ? 'bg-red-100 text-red-800 border border-red-200' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                        }`}>
                                        {(ev.state || 'event').replace(/_/g, ' ')}
                                      </span>
                                      <span className="text-slate-700 leading-snug">{ev.details}</span>
                                    </div>
                                    <span className="font-mono text-[10px] text-slate-500 shrink-0">{ev.timestamp}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Dynamic Security & Proctoring Audit Logs (Not Hardcoded) */}
                  <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                      <div className="flex items-center space-x-2">
                        <span className="text-base">🛡️</span>
                        <div>
                          <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                            Institutional Security &amp; Proctoring Audit Logs
                          </h3>
                          <p className="text-[11px] text-slate-500 font-medium">
                            Live browser events, tab-switch incidents, and proctoring surveillance audit trail.
                          </p>
                        </div>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${(attempt.security_logs && attempt.security_logs.length > 0) || attempt.tab_switches_count > 0
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                        }`}>
                        {(attempt.security_logs && attempt.security_logs.length > 0) ? `${attempt.security_logs.length} Logged Incident(s)` : (attempt.tab_switches_count > 0 ? `${attempt.tab_switches_count} Tab Switch(es)` : '✓ Clean Session')}
                      </span>
                    </div>

                    {attempt.security_logs && attempt.security_logs.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border border-slate-200 rounded-xl overflow-hidden">
                          <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-600 border-b border-slate-200">
                            <tr>
                              <th className="px-3 py-2">Timestamp (EAT)</th>
                              <th className="px-3 py-2">Event / Action</th>
                              <th className="px-3 py-2">Level</th>
                              <th className="px-3 py-2">Audit Details</th>
                              <th className="px-3 py-2">Source IP</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {attempt.security_logs.map((log) => {
                              const levelStyles = {
                                ERROR: 'bg-red-100 text-red-900 border-red-300',
                                WARNING: 'bg-amber-100 text-amber-900 border-amber-300',
                                AUDIT: 'bg-blue-100 text-blue-900 border-blue-300'
                              };
                              return (
                                <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                                    {log.timestamp_eat || formatTime(log.timestamp)}
                                  </td>
                                  <td className="px-3 py-2 font-mono font-bold text-[11px] text-slate-900 whitespace-nowrap">
                                    {log.action}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase border ${levelStyles[log.level] || 'bg-slate-100 text-slate-800 border-slate-200'}`}>
                                      {log.level}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-[11px] text-slate-700 leading-snug">
                                    {log.details}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                                    {log.ip_address || '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl text-emerald-900 text-xs flex items-center space-x-2.5">
                        <span className="text-lg">✓</span>
                        <div>
                          <strong className="block font-bold">Clean Proctoring Session Recorded</strong>
                          <span className="text-[11px] text-emerald-800">
                            No unauthorized browser tab switches, background window blurs, or suspicious proctoring alerts were detected during this candidate&#39;s assessment session.
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'answers' && (
                <div className="space-y-6">
                  {/* Structured questions pending grading notice */}
                  {attempt.is_graded === false && (
                    <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl text-amber-900 text-xs flex items-center space-x-3">
                      <span className="text-xl">⏳</span>
                      <div>
                        <strong className="block font-bold">Pending Lecturer &amp; Authorised User Evaluation</strong>
                        <span className="text-[11px] text-amber-800">
                          This assessment submission is currently pending final evaluation. The official pass or fail status and verified marks will be attached once finalized and released.
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Overall Lecturer Feedback banner */}
                  {(attempt.structured_grades?.general_feedback || attempt.feedback) && (
                    <div className="p-4 bg-purple-50 border border-purple-200 rounded-2xl text-purple-950 text-xs space-y-1">
                      <span className="font-extrabold text-[10px] uppercase tracking-wider text-purple-800 block">
                        👨‍🏫 Lecturer Overall Assessment Feedback:
                      </span>
                      <p className="text-xs font-semibold italic text-purple-900 leading-relaxed">
                        &quot;{attempt.structured_grades?.general_feedback || attempt.feedback}&quot;
                      </p>
                    </div>
                  )}

                  {/* Questionnaire Breakdown */}
                  {questions && questions.length > 0 ? (
                    <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-2xs space-y-5">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                          Questionnaire Breakdown &amp; Answer Evaluation ({questions.length} questions)
                        </h3>
                      </div>

                      <div className="space-y-5 divide-y divide-slate-100">
                        {questions.map((q, idx) => {
                          const rawAns = attempt.answers?.[q.id.toString()] ?? attempt.answers?.[q.id];
                          const rawAnsText = (typeof rawAns === 'object' && rawAns !== null) ? rawAns.text : rawAns;
                          // Clean written answer without raw pipe table text lines
                          const studentAns = typeof rawAnsText === 'string'
                            ? rawAnsText.split('\n').filter(line => !line.trim().startsWith('|')).join('\n').trim()
                            : rawAnsText;
                          const studentTable = (typeof rawAns === 'object' && rawAns !== null) ? (rawAns.table_data || rawAns.table) : null;
                          const studentGraph = (typeof rawAns === 'object' && rawAns !== null) ? rawAns.graph_image : (attempt.answers?.[`${q.id}_graph`] || null);
                          const qTypeLower = (q.question_type || 'mcq').toLowerCase();
                          const isStructured = type === 'test'
                            ? !['mcq', 'tf'].includes(qTypeLower)
                            : qTypeLower !== 'mcq';
                          const qPoints = q.points || 1.0;
                          const typeLabels = {
                            short: '✏️ Short Answer',
                            structured: '✍️ Structured / Essay',
                            calculation: '🧮 Calculation & Formula',
                            tabular: '📊 Tabular / Schedule',
                            fill_blank: '🔤 Fill-in-Blank / Matching'
                          };

                          if (isStructured) {
                            const gradeEntry = attempt.structured_grades?.[q.id.toString()];
                            let pointsAwarded = (gradeEntry && typeof gradeEntry === 'object') ? gradeEntry.points_awarded : (typeof gradeEntry === 'number' ? gradeEntry : undefined);
                            if (pointsAwarded === undefined && type === 'test' && qTypeLower === 'short' && q.correct_answer) {
                              pointsAwarded = (studentAns && String(studentAns).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase()) ? qPoints : 0;
                            }
                            const comment = (gradeEntry && typeof gradeEntry === 'object') ? gradeEntry.comment : '';
                            const isExcludedOptional = Boolean(gradeEntry && typeof gradeEntry === 'object' && gradeEntry.include_in_total === false);

                            return (
                              <div key={q.id} className={`pt-5 first:pt-0 space-y-3 ${isExcludedOptional ? 'opacity-70' : ''}`}>
                                <div className="flex items-start justify-between gap-4">
                                  <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[9.5px] font-black uppercase">
                                        Section {q.section || 'A'}
                                      </span>
                                      <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-purple-100 text-purple-900 border border-purple-200">
                                        {typeLabels[q.question_type] || '✍️ Written'}
                                      </span>
                                      {isExcludedOptional && (
                                        <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300">
                                          ⊘ Excluded Optional Extra (Not Counted)
                                        </span>
                                      )}
                                      <span className="text-[10px] text-slate-500 font-bold">Max: {qPoints} Mark{qPoints > 1 ? 's' : ''}</span>
                                    </div>
                                    <h4 className="text-xs sm:text-sm font-bold text-slate-800 leading-relaxed whitespace-pre-wrap">
                                      Q{q.question_number || idx + 1}: {q.question_text}
                                    </h4>
                                  </div>

                                  <div className="shrink-0 text-right">
                                    {isExcludedOptional ? (
                                      <span className="px-2.5 py-1 rounded-xl text-[10.5px] font-black bg-slate-100 text-slate-600 border border-slate-300 line-through">
                                        {pointsAwarded ?? 0} / {qPoints} Marks (Excl.)
                                      </span>
                                    ) : pointsAwarded !== undefined ? (
                                      <span className={`px-2.5 py-1 rounded-xl text-xs font-black border ${Number(pointsAwarded) > 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                        {pointsAwarded} / {qPoints} Marks
                                      </span>
                                    ) : (
                                      <span className="px-2.5 py-1 rounded-xl text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 uppercase">
                                        Pending Grade
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Formula / Given Data */}
                                {q.formula_data && (
                                  <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                                    <span className="text-[9.5px] font-sans font-extrabold uppercase text-blue-800 block mb-0.5">🧮 Formula / Given Parameters:</span>
                                    {q.formula_data}
                                  </div>
                                )}

                                {/* Question Image with Lightbox Preview */}
                                {q.image_data && (
                                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1 group">
                                    <div
                                      className="relative inline-block cursor-pointer"
                                      onClick={() => setLightboxImage({ src: q.image_data, caption: q.image_caption || 'Question diagram' })}
                                      title="Click to view full size diagram"
                                    >
                                      <img src={q.image_data} alt={q.image_caption || 'Question diagram'} className="max-h-48 mx-auto rounded-lg object-contain hover:brightness-95 transition" />
                                      <div className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 hover:bg-black/90 text-white text-[9px] font-bold rounded flex items-center gap-1 shadow-xs">
                                        🔍 Enlarge
                                      </div>
                                    </div>
                                    {q.image_caption && <p className="text-[10.5px] font-bold text-slate-600 italic">{q.image_caption}</p>}
                                  </div>
                                )}

                                {/* Question Tabular Data */}
                                <QuestionTableViewer tableData={q.table_data} rawText={q.question_text} />

                                {/* Sub-parts */}
                                {Array.isArray(q.sub_parts) && q.sub_parts.length > 0 && (
                                  <div className="space-y-1 pl-3 border-l-2 border-purple-300">
                                    {q.sub_parts.map((sp, spIdx) => (
                                      <div key={spIdx} className="flex items-start justify-between gap-2 bg-slate-50 p-2 rounded-lg border border-slate-200 text-xs">
                                        <div>
                                          <strong className="text-purple-900 mr-1.5">{sp.label || `(${String.fromCharCode(97 + spIdx)})`}</strong>
                                          <span className="text-slate-800">{sp.text}</span>
                                        </div>
                                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-900 font-extrabold text-[10px] shrink-0">
                                          {sp.marks} {Number(sp.marks) === 1 ? 'mark' : 'marks'}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Candidate Written Answer */}
                                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                                      Candidate Submitted Answer:
                                    </span>
                                    {studentGraph && (
                                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9.5px] font-black border border-emerald-300">
                                        ✓ Graph Attached
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-slate-850 font-medium whitespace-pre-wrap leading-relaxed text-[11.5px]">
                                    {studentAns ? String(studentAns) : <span className="italic text-slate-400">(No written answer provided)</span>}
                                  </p>
                                </div>

                                {/* Candidate Submitted Plotted Graph */}
                                {studentGraph && (
                                  <div className="p-3 bg-sky-50 border border-sky-300 rounded-xl space-y-1.5 text-xs">
                                    <div className="flex items-center justify-between">
                                      <span className="text-[10px] text-sky-900 font-bold uppercase tracking-wider flex items-center gap-1">
                                        <span>📈</span>
                                        <span>Candidate Submitted Graph / Curve:</span>
                                      </span>
                                      <span className="text-[9.5px] font-bold text-sky-700 bg-sky-100 px-2 py-0.5 rounded border border-sky-200">
                                        Candidate Drawn &amp; Attached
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
                                        className="max-h-56 mx-auto rounded-lg object-contain border border-sky-300 bg-white p-1 hover:brightness-95 transition"
                                      />
                                      <div className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 hover:bg-black/90 text-white text-[9px] font-bold rounded flex items-center gap-1 shadow-xs">
                                        🔍 Enlarge
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Candidate Submitted Table */}
                                {studentTable && Array.isArray(studentTable.headers) && studentTable.headers.length > 0 && (
                                  <div className="space-y-1">
                                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Candidate Attached Table Schedule:</span>
                                    <QuestionTableViewer tableData={studentTable} title="Candidate Table Submission" />
                                  </div>
                                )}

                                {/* Lecturer Feedback / Comments */}
                                {comment && (
                                  <div className="p-3 bg-purple-50/80 border border-purple-200 rounded-xl text-xs text-purple-900 space-y-0.5">
                                    <span className="font-bold text-[10px] uppercase text-purple-800">Lecturer Feedback &amp; Marks Commentary:</span>
                                    <p className="text-[11.5px] italic leading-relaxed">{comment}</p>
                                  </div>
                                )}

                                {q.guidelines && (
                                  <p className="text-[10.5px] text-slate-500 italic">
                                    <strong className="not-italic text-slate-600">Grading Guidelines:</strong> {q.guidelines}
                                  </p>
                                )}
                              </div>
                            );
                          }

                          // MCQ / True-False Questions
                          const correctAns = q.correct_option ?? q.correct_answer;
                          const isCorrect = studentAns && correctAns && String(studentAns).trim().toUpperCase() === String(correctAns).trim().toUpperCase();
                          const mcqGradeEntry = attempt.structured_grades?.[q.id.toString()];
                          const mcqOverriddenPts = (mcqGradeEntry && typeof mcqGradeEntry === 'object' && mcqGradeEntry.points_awarded !== undefined && mcqGradeEntry.points_awarded !== '')
                            ? Number(mcqGradeEntry.points_awarded)
                            : (typeof mcqGradeEntry === 'number' ? mcqGradeEntry : null);
                          const mcqAwardedPts = mcqOverriddenPts !== null ? mcqOverriddenPts : (isCorrect ? qPoints : 0);
                          const mcqComment = (mcqGradeEntry && typeof mcqGradeEntry === 'object') ? mcqGradeEntry.comment : '';

                          return (
                            <div key={q.id} className="pt-5 first:pt-0 space-y-3">
                              <div className="flex items-start justify-between gap-4">
                                <div className="space-y-0.5">
                                  <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[9px] font-black uppercase mr-1.5">
                                    Section {q.section || 'A'}
                                  </span>
                                  <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200 mr-2">
                                    🔘 {q.question_type === 'tf' ? 'True / False' : 'Multiple Choice'} ({qPoints} Pt{qPoints > 1 ? 's' : ''})
                                  </span>
                                  <h4 className="text-xs sm:text-sm font-bold text-slate-800 leading-relaxed inline">
                                    Q{q.question_number || idx + 1}: {q.question_text}
                                  </h4>
                                </div>
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 uppercase tracking-wider ${mcqAwardedPts > 0 ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 'bg-red-50 text-red-700 border-red-100'}`}>
                                  {mcqAwardedPts > 0 ? `✓ ${mcqAwardedPts} / ${qPoints} pt` : `✕ 0 / ${qPoints} pt`}
                                </span>
                              </div>

                              {/* Formula / Given Data for MCQ */}
                              {q.formula_data && (
                                <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                                  <span className="text-[9.5px] font-sans font-extrabold uppercase text-blue-800 block mb-0.5">🧮 Formula / Given Parameters:</span>
                                  {q.formula_data}
                                </div>
                              )}

                              {/* Question Image with Lightbox Preview for MCQ */}
                              {q.image_data && (
                                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1 group">
                                  <div
                                    className="relative inline-block cursor-pointer"
                                    onClick={() => setLightboxImage({ src: q.image_data, caption: q.image_caption || 'Question diagram' })}
                                    title="Click to view full size diagram"
                                  >
                                    <img src={q.image_data} alt={q.image_caption || 'Question diagram'} className="max-h-48 mx-auto rounded-lg object-contain hover:brightness-95 transition" />
                                    <div className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 hover:bg-black/90 text-white text-[9px] font-bold rounded flex items-center gap-1 shadow-xs">
                                      🔍 Enlarge
                                    </div>
                                  </div>
                                  {q.image_caption && <p className="text-[10.5px] font-bold text-slate-600 italic">{q.image_caption}</p>}
                                </div>
                              )}

                              {/* Question Tabular Data for MCQ */}
                              <QuestionTableViewer tableData={q.table_data} rawText={q.question_text} />

                              {/* Options grid */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-semibold text-slate-700">
                                {[
                                  { label: 'A', text: q.option_a },
                                  { label: 'B', text: q.option_b },
                                  { label: 'C', text: q.option_c },
                                  { label: 'D', text: q.option_d },
                                ].map((opt) => {
                                  const isStudentChoice = studentAns === opt.label;
                                  const isCorrectChoice = correctAns === opt.label;

                                  let bgStyle = 'bg-slate-50 border-slate-200 text-slate-700';
                                  let labelStyle = 'bg-white border-slate-300 text-slate-500';

                                  if (isCorrectChoice) {
                                    bgStyle = 'bg-emerald-50 border-emerald-300 text-emerald-900';
                                    labelStyle = 'bg-emerald-600 border-emerald-600 text-white';
                                  } else if (isStudentChoice && !isCorrect) {
                                    bgStyle = 'bg-red-50 border-red-300 text-red-950';
                                    labelStyle = 'bg-red-600 border-red-600 text-white';
                                  }

                                  return (
                                    <div
                                      key={opt.label}
                                      className={`px-3 py-2 rounded-xl border flex items-center space-x-2.5 ${bgStyle}`}
                                    >
                                      <span className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[10px] border shrink-0 ${labelStyle}`}>
                                        {opt.label}
                                      </span>
                                      <span className="truncate">{opt.text}</span>
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Answers comparison row */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
                                <div className={`p-2.5 rounded-xl border ${isCorrect ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
                                  <span className="text-[10px] text-slate-500 font-bold uppercase block">Candidate Selected</span>
                                  <span className={`font-bold text-xs block mt-0.5 ${isCorrect ? 'text-emerald-800' : 'text-red-700'}`}>
                                    {formatAnswerText(q, studentAns)}
                                  </span>
                                </div>
                                <div className="p-2.5 rounded-xl bg-emerald-100/60 border border-emerald-300">
                                  <span className="text-[10px] text-emerald-900 font-bold uppercase block">✓ Official Answer Key</span>
                                  <span className="font-bold text-xs text-emerald-950 block mt-0.5">
                                    {formatAnswerText(q, correctAns)}
                                  </span>
                                </div>
                              </div>
                              {mcqComment && (
                                <div className="p-2.5 bg-purple-50/80 border border-purple-200 rounded-xl text-xs text-purple-900">
                                  <span className="font-bold text-[10px] uppercase text-purple-800">Examiner Remark: </span>
                                  <span className="italic">{mcqComment}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center text-xs text-slate-500 font-semibold">
                      No question answers are available to display yet.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Bar */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-100 bg-slate-50/90 shrink-0">
          <div className="text-[11px] text-slate-400 font-medium">
            Closing pop-up preserves page state without reloading.
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={() => window.print()}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
            >
              🖨️ Print
            </button>
            <button
              onClick={onClose}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition shadow-sm cursor-pointer"
            >
              Close Pop-up
            </button>
          </div>
        </div>
      </div>

      {/* Lightbox Diagram Preview Modal */}
      <ImageLightboxModal
        isOpen={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        src={lightboxImage?.src}
        caption={lightboxImage?.caption}
      />

      {/* Individual Database Snapshot Inspector Modal */}
      <SnapshotDetailModal
        snapshot={inspectedSnapshot}
        snapshotsList={attemptSnapshots}
        onClose={() => setInspectedSnapshot(null)}
        onSelectSnapshot={(snap) => setInspectedSnapshot(snap)}
        canManagePrune={Boolean(user?.is_superuser || ['admin', 'platform_coordinator', 'faculty_admin', 'dean'].includes(user?.role))}
        onSnapshotUpdated={(updated) => {
          setAttemptSnapshots((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        }}
        onSnapshotDeleted={(deletedId) => {
          setAttemptSnapshots((prev) => prev.filter((s) => s.id !== deletedId));
        }}
      />
    </div>
  );
}

function formatAnswerText(q, key) {
  if (!key) return '(No Answer Provided)';
  const k = String(key).trim().toUpperCase();
  if (k === 'A' && q.option_a) return `Option A: ${q.option_a}`;
  if (k === 'B' && q.option_b) return `Option B: ${q.option_b}`;
  if (k === 'C' && q.option_c) return `Option C: ${q.option_c}`;
  if (k === 'D' && q.option_d) return `Option D: ${q.option_d}`;
  return k;
}

const formatTime = formatUgandanTime;

function renderModalSubmissionBadge(type, reason, completedAt) {
  const t = (type || '').toLowerCase();
  if (t === 'security logs' || (reason && (reason.toLowerCase().includes('security') || reason.toLowerCase().includes('tab switch')))) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-red-100 text-red-800 border border-red-300">
        <span>🛡️</span>
        <span>Security Logs Triggered</span>
      </span>
    );
  }
  if (t === 'system' || (reason && (reason.toLowerCase().includes('duration') || reason.toLowerCase().includes('timeout')))) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-800 border border-amber-300">
        <span>⏱️</span>
        <span>System Auto-Submit</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
      <span>✅</span>
      <span>Manual Submission</span>
    </span>
  );
}
