'use client';

import { useState, useEffect, useMemo } from 'react';
import { api } from '@/lib/api';
import QuestionTableViewer from '@/components/QuestionTableViewer';

function formatEAT(isoString) {
  if (!isoString) return 'N/A';
  try {
    return (
      new Date(isoString).toLocaleString('en-GB', {
        timeZone: 'Africa/Kampala',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }) + ' EAT'
    );
  } catch {
    return String(isoString);
  }
}

function formatPoints(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '');
}

export default function AssessmentGradingModal({
  attempt,
  type = 'exam', // 'exam' | 'test'
  onClose,
  onSaved,
  onInspectSnapshots,
  onLightboxImage,
}) {
  // Two tabs: 'logs' (default first) and 'answers' (flashing cue while on logs)
  const [activeTab, setActiveTab] = useState('logs');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fullAttempt, setFullAttempt] = useState(attempt);
  const [questions, setQuestions] = useState([]);
  // gradesMap: { [qIdStr]: { points_awarded: string|number, comment: string, max_points: number, touched?: boolean } }
  const [gradesMap, setGradesMap] = useState({});
  const [overallFeedback, setOverallFeedback] = useState('');
  const [localLightbox, setLocalLightbox] = useState(null);

  // Inline Exam Scoring Settings (Max Score, Weight, Pass Mark) — editable even on past/ended exams without altering dates!
  const [showScoringEditor, setShowScoringEditor] = useState(false);
  const [inlineMaxScore, setInlineMaxScore] = useState('');
  const [inlineExamWeight, setInlineExamWeight] = useState('100');
  const [inlinePassMark, setInlinePassMark] = useState('50');
  const [savingScoring, setSavingScoring] = useState(false);
  const [scoringNotice, setScoringNotice] = useState('');

  const isExam = type === 'exam';

  useEffect(() => {
    if (!attempt?.id) return;
    let cancelled = false;

    const loadDetails = async () => {
      setLoading(true);
      setError('');
      setActiveTab('logs');
      try {
        const endpoint = isExam
          ? `/attempts/${attempt.id}/results/`
          : `/test-attempts/${attempt.id}/results/`;
        const res = await api.get(endpoint);
        if (cancelled) return;

        const loadedAttempt = res?.attempt || attempt;
        const loadedQuestions = Array.isArray(res?.questions) ? res.questions : [];
        setFullAttempt(loadedAttempt);
        setQuestions(loadedQuestions);
        if (isExam) {
          setInlineMaxScore(
            loadedAttempt?.exam_max_score !== null && loadedAttempt?.exam_max_score !== undefined
              ? String(loadedAttempt.exam_max_score)
              : ''
          );
          setInlineExamWeight(
            loadedAttempt?.exam_weight_percentage !== null && loadedAttempt?.exam_weight_percentage !== undefined
              ? String(loadedAttempt.exam_weight_percentage)
              : '100'
          );
          setInlinePassMark(
            loadedAttempt?.pass_mark !== null && loadedAttempt?.pass_mark !== undefined
              ? String(loadedAttempt.pass_mark)
              : '50'
          );
          setShowScoringEditor(false);
          setScoringNotice('');
        }

        const existingGrades = loadedAttempt.structured_grades || {};
        const answers = loadedAttempt.answers || {};
        const initGrades = {};

        loadedQuestions.forEach((q) => {
          const qKey = String(q.id);
          const maxPts = Number(q.points || 1.0);
          const existing = existingGrades[qKey] ?? existingGrades[Number(q.id)];
          const rawAns = answers[qKey] ?? answers[Number(q.id)];
          const ansText =
            typeof rawAns === 'object' && rawAns !== null
              ? String(rawAns.text || '').trim()
              : rawAns !== undefined && rawAns !== null
                ? String(rawAns).trim()
                : '';

          const qType = String(q.question_type || 'mcq').toLowerCase();
          const isObjective = isExam ? qType === 'mcq' : ['mcq', 'tf'].includes(qType);

          if (existing !== undefined && existing !== null) {
            if (typeof existing === 'object') {
              initGrades[qKey] = {
                points_awarded:
                  existing.points_awarded !== undefined && existing.points_awarded !== null
                    ? String(existing.points_awarded)
                    : '0',
                comment: existing.comment || '',
                max_points: maxPts,
                include_in_total: existing.include_in_total !== false,
                overridden: true,
              };
            } else {
              initGrades[qKey] = {
                points_awarded: String(existing),
                comment: '',
                max_points: maxPts,
                include_in_total: true,
                overridden: true,
              };
            }
          } else if (isObjective) {
            const expected = isExam ? q.correct_option : q.correct_answer;
            const autoPts =
              rawAns !== undefined &&
                rawAns !== null &&
                expected &&
                ansText.toUpperCase() === String(expected).trim().toUpperCase()
                ? maxPts
                : 0;
            initGrades[qKey] = {
              points_awarded: String(autoPts),
              comment: '',
              max_points: maxPts,
              include_in_total: true,
              overridden: false,
            };
          } else if (!isExam && qType === 'short') {
            const expected = q.correct_answer;
            const autoPts =
              rawAns !== undefined &&
                rawAns !== null &&
                expected &&
                ansText.toLowerCase() === String(expected).trim().toLowerCase()
                ? maxPts
                : 0;
            initGrades[qKey] = {
              points_awarded: String(autoPts),
              comment: '',
              max_points: maxPts,
              include_in_total: true,
              overridden: false,
            };
          } else {
            initGrades[qKey] = {
              points_awarded: '0',
              comment: '',
              max_points: maxPts,
              include_in_total: true,
              overridden: false,
            };
          }
        });

        setGradesMap(initGrades);
        setOverallFeedback(
          existingGrades.general_feedback || loadedAttempt.feedback || ''
        );
      } catch (err) {
        if (!cancelled) {
          setError(
            err?.message ||
            'Failed to load submission questions and proctoring logs.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadDetails();
    return () => {
      cancelled = true;
    };
  }, [attempt?.id, isExam]);

  // Live points, optional-question exclusion, max-score percentage & weight contribution calculation
  const liveScore = useMemo(() => {
    let totalMax = 0;
    let totalEarned = 0;
    let objectiveMax = 0;
    let objectiveEarned = 0;
    let writtenMax = 0;
    let writtenEarned = 0;
    let excludedCount = 0;

    questions.forEach((q) => {
      const qKey = String(q.id);
      const maxPts = Number(q.points || 0);
      totalMax += maxPts;

      const qType = String(q.question_type || 'mcq').toLowerCase();
      const isObjective = isExam ? qType === 'mcq' : ['mcq', 'tf'].includes(qType);

      const entry = gradesMap[qKey];
      const includeInTotal = entry?.include_in_total !== false;
      const parsed = parseFloat(entry?.points_awarded);
      const safePts = Number.isFinite(parsed)
        ? Math.min(Math.max(0, parsed), maxPts)
        : 0;

      if (isObjective) {
        objectiveMax += maxPts;
        if (includeInTotal) objectiveEarned += safePts;
      } else {
        writtenMax += maxPts;
        if (includeInTotal) writtenEarned += safePts;
      }

      if (includeInTotal) {
        totalEarned += safePts;
      } else {
        excludedCount += 1;
      }
    });

    const roundedPaperMax = Math.round(totalMax * 100) / 100;
    const configuredMax =
      isExam && fullAttempt?.exam_max_score !== null && fullAttempt?.exam_max_score !== undefined && Number(fullAttempt.exam_max_score) > 0
        ? Math.round(Number(fullAttempt.exam_max_score) * 100) / 100
        : null;
    const effectiveMax = configuredMax !== null ? configuredMax : roundedPaperMax;
    const roundedEarned = Math.round(totalEarned * 100) / 100;
    const pct = effectiveMax > 0 ? Math.round((totalEarned / effectiveMax) * 10000) / 100 : 0;
    const rawPassMark = fullAttempt?.pass_mark ?? fullAttempt?.pass_percentage;
    const passMark = rawPassMark !== undefined && rawPassMark !== null ? Number(rawPassMark) : 0;

    const examWeight = isExam && fullAttempt?.exam_weight_percentage !== undefined && fullAttempt?.exam_weight_percentage !== null
      ? Number(fullAttempt.exam_weight_percentage)
      : 100;
    const courseworkWeight = Math.round((100 - examWeight) * 100) / 100;
    const weightedContribution = Math.round(((pct / 100) * examWeight) * 100) / 100;

    // When configuredMax is set on exam, finalScore is normalized percentage against configuredMax;
    // when configuredMax is blank on legacy exam, cumulative earned points is the final score.
    const finalScore = isExam ? (configuredMax !== null ? pct : roundedEarned) : pct;
    const exceedsMax = effectiveMax > 0 && roundedEarned > effectiveMax;

    return {
      totalMax: roundedPaperMax,
      configuredMax,
      effectiveMax,
      totalEarned: roundedEarned,
      objectiveMax: Math.round(objectiveMax * 100) / 100,
      objectiveEarned: Math.round(objectiveEarned * 100) / 100,
      writtenMax: Math.round(writtenMax * 100) / 100,
      writtenEarned: Math.round(writtenEarned * 100) / 100,
      excludedCount,
      examWeight,
      courseworkWeight,
      weightedContribution,
      finalScore,
      percentage: pct,
      passMark,
      exceedsMax,
      willPass: finalScore >= passMark,
    };
  }, [questions, gradesMap, fullAttempt, isExam]);

  const handleToggleIncludeQuestion = (qId, maxPts) => {
    const qKey = String(qId);
    setGradesMap((prev) => {
      const current = prev[qKey] || { points_awarded: '0', comment: '', max_points: maxPts, include_in_total: true };
      return {
        ...prev,
        [qKey]: {
          ...current,
          include_in_total: current.include_in_total === false ? true : false,
        },
      };
    });
  };

  const isQuestionAttempted = (q) => {
    const qKey = String(q.id);
    const rawAns =
      (fullAttempt?.answers || {})[qKey] ??
      (fullAttempt?.answers || {})[Number(q.id)];
    if (rawAns === null || rawAns === undefined || rawAns === '') return false;
    if (typeof rawAns === 'object') {
      const hasText = Boolean(rawAns.text && String(rawAns.text).trim().length > 0);
      const hasGraph = Boolean(rawAns.graph_image || fullAttempt?.answers?.[`${q.id}_graph`]);
      const tbl = rawAns.table_data || rawAns.table;
      const hasTable = Boolean(tbl && Array.isArray(tbl.headers) && tbl.headers.length > 0);
      return hasText || hasGraph || hasTable;
    }
    return String(rawAns).trim().length > 0;
  };

  // One-click helper: Count all attempted written/optional questions, exclude unattempted ones
  const handleSelectAllAttemptedOptional = () => {
    setGradesMap((prev) => {
      const next = { ...prev };
      questions.forEach((q) => {
        const qType = String(q.question_type || 'mcq').toLowerCase();
        const isObj = isExam ? qType === 'mcq' : ['mcq', 'tf'].includes(qType);
        if (isObj) return;
        const qKey = String(q.id);
        const maxPts = Number(q.points || 0);
        const attempted = isQuestionAttempted(q);
        next[qKey] = {
          ...(next[qKey] || { points_awarded: '0', comment: '', max_points: maxPts }),
          include_in_total: attempted,
        };
      });
      return next;
    });
  };

  // One-click helper: Auto-pick best-scoring attempted optional questions that fit within effectiveMax (prevents >100%)
  const handleAutoFitOptionalWithinMax = () => {
    const targetMax = liveScore.effectiveMax > 0 ? liveScore.effectiveMax : liveScore.totalMax;
    const remainingBudget = Math.max(0, targetMax - liveScore.objectiveMax);
    const writtenQs = questions.filter((q) => {
      const qType = String(q.question_type || 'mcq').toLowerCase();
      return !(isExam ? qType === 'mcq' : ['mcq', 'tf'].includes(qType));
    });
    // Sort attempted written questions by highest awarded points first, then max points
    const ranked = writtenQs
      .map((q) => {
        const qKey = String(q.id);
        const maxPts = Number(q.points || 0);
        const aw = parseFloat(gradesMap[qKey]?.points_awarded);
        return {
          q,
          qKey,
          maxPts,
          attempted: isQuestionAttempted(q),
          awarded: Number.isFinite(aw) ? Math.min(Math.max(0, aw), maxPts) : 0,
        };
      })
      .sort((a, b) => {
        if (a.attempted !== b.attempted) return a.attempted ? -1 : 1;
        return b.awarded - a.awarded;
      });

    let usedMax = 0;
    const selectedKeys = new Set();
    ranked.forEach((item) => {
      if (!item.attempted) return;
      if (remainingBudget <= 0 || usedMax + item.maxPts <= remainingBudget + 0.001) {
        selectedKeys.add(item.qKey);
        usedMax += item.maxPts;
      }
    });

    setGradesMap((prev) => {
      const next = { ...prev };
      writtenQs.forEach((q) => {
        const qKey = String(q.id);
        const maxPts = Number(q.points || 0);
        next[qKey] = {
          ...(next[qKey] || { points_awarded: '0', comment: '', max_points: maxPts }),
          include_in_total: selectedKeys.has(qKey),
        };
      });
      return next;
    });
  };

  // Save inline Exam Max Score / Weight / Pass Mark right from the grading modal (works on past/ended exams!)
  const handleSaveInlineExamScoring = async () => {
    const targetExamId = fullAttempt?.exam || attempt?.exam;
    if (!isExam || !targetExamId) return;
    setSavingScoring(true);
    setError('');
    setScoringNotice('');
    try {
      const ewVal = inlineExamWeight !== '' ? Math.min(Math.max(0, parseFloat(inlineExamWeight)), 100) : 100;
      const pmVal = inlinePassMark !== '' ? Math.min(Math.max(0, parseFloat(inlinePassMark)), 100) : 50;
      const msVal = inlineMaxScore !== '' && parseFloat(inlineMaxScore) > 0 ? parseFloat(inlineMaxScore) : null;
      const updatedExam = await api.post(`/exams/${targetExamId}/update_scoring_settings/`, {
        max_score: msVal,
        exam_weight_percentage: ewVal,
        coursework_weight_percentage: Math.round((100 - ewVal) * 100) / 100,
        pass_mark: pmVal,
      });
      setFullAttempt((prev) => ({
        ...prev,
        exam_max_score: updatedExam?.max_score ?? msVal,
        effective_max_score: updatedExam?.effective_max_score ?? msVal ?? prev?.total_points,
        exam_weight_percentage: updatedExam?.exam_weight_percentage ?? ewVal,
        coursework_weight_percentage: updatedExam?.coursework_weight_percentage ?? Math.round((100 - ewVal) * 100) / 100,
        pass_mark: updatedExam?.pass_mark ?? pmVal,
      }));
      setShowScoringEditor(false);
      setScoringNotice(
        `Exam scoring updated without changing schedule/date: Max Score = ${msVal ?? 'Paper Sum'}, Exam Weight = ${ewVal}% (${Math.round((100 - ewVal) * 100) / 100}% CW), Pass Mark = ${pmVal}%.`
      );
    } catch (err) {
      setError(err?.message || 'Failed to update exam scoring settings.');
    } finally {
      setSavingScoring(false);
    }
  };

  const handlePointsChange = (qId, rawValue, maxPts) => {
    const qKey = String(qId);
    if (rawValue === '' || rawValue === '.') {
      setGradesMap((prev) => ({
        ...prev,
        [qKey]: {
          ...(prev[qKey] || { comment: '', max_points: maxPts }),
          points_awarded: rawValue,
          overridden: true,
        },
      }));
      return;
    }
    const parsed = parseFloat(rawValue);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.min(Math.max(0, parsed), maxPts);
    const displayVal = parsed > maxPts ? String(clamped) : rawValue;
    setGradesMap((prev) => ({
      ...prev,
      [qKey]: {
        ...(prev[qKey] || { comment: '', max_points: maxPts }),
        points_awarded: displayVal,
        max_points: maxPts,
        overridden: true,
      },
    }));
  };

  const handleQuickPoints = (qId, value, maxPts) => {
    const qKey = String(qId);
    setGradesMap((prev) => ({
      ...prev,
      [qKey]: {
        ...(prev[qKey] || { comment: '', max_points: maxPts }),
        points_awarded: String(value),
        max_points: maxPts,
        overridden: true,
      },
    }));
  };

  const handleCommentChange = (qId, comment, maxPts) => {
    const qKey = String(qId);
    setGradesMap((prev) => ({
      ...prev,
      [qKey]: {
        ...(prev[qKey] || { points_awarded: '0', max_points: maxPts }),
        comment,
        max_points: maxPts,
      },
    }));
  };

  const handleSaveGrades = async () => {
    if (!fullAttempt?.id) return;
    setSaving(true);
    setError('');
    try {
      const sanitizedGrades = {};
      questions.forEach((q) => {
        const qKey = String(q.id);
        const maxPts = Number(q.points || 1.0);
        const entry = gradesMap[qKey] || {};
        const parsed = parseFloat(entry.points_awarded);
        const safePts = Number.isFinite(parsed)
          ? Math.min(Math.max(0, parsed), maxPts)
          : 0;
        sanitizedGrades[qKey] = {
          points_awarded: Math.round(safePts * 100) / 100,
          max_points: maxPts,
          comment: (entry.comment || '').trim(),
          include_in_total: entry.include_in_total !== false,
        };
      });

      const endpoint = isExam
        ? `/attempts/${fullAttempt.id}/grade_structured/`
        : `/test-attempts/${fullAttempt.id}/grade_structured/`;

      const res = await api.post(endpoint, {
        grades: sanitizedGrades,
        feedback: overallFeedback,
      });

      if (onSaved) onSaved(res);
      if (onClose) onClose();
    } catch (err) {
      setError(
        err?.message ||
        'Failed to save grades. Please check your entries and try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (!attempt) return null;

  const pSum = fullAttempt?.proctoring_summary || {};
  const camState = String(
    pSum.camera_state || fullAttempt?.camera_state || 'unknown'
  ).toLowerCase();
  const hasViolation = Boolean(
    pSum.has_proctoring_violation ||
    ['camera_off', 'camera_blocked', 'face_not_visible'].includes(camState) ||
    Number(pSum.total_camera_violations ?? fullAttempt?.camera_violation_count ?? 0) > 0 ||
    Number(fullAttempt?.tab_switches_count || 0) > 0
  );
  const securityLogs = Array.isArray(fullAttempt?.security_logs)
    ? fullAttempt.security_logs
    : [];
  const cameraEvents = Array.isArray(pSum.camera_events) ? pSum.camera_events : [];

  const titleText = isExam
    ? fullAttempt?.exam_title || attempt.exam_title
    : fullAttempt?.test_title || attempt.test_title;
  const isUngraded = fullAttempt?.is_graded === false;

  const openImage = (src) => {
    if (onLightboxImage) {
      onLightboxImage(src);
    } else {
      setLocalLightbox(src);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col border border-slate-200 overflow-hidden">
        {/* Top Modal Header */}
        <div className="bg-gradient-to-r from-brand-dark via-brand-medium to-slate-900 px-6 py-4 text-white flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black tracking-tight flex items-center gap-2">
                <span>✍️</span>
                <span>{isExam ? 'Examination' : 'Test / Assessment'} Grading &amp; Evaluation</span>
              </h3>
              {isUngraded ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-400 text-slate-950 shadow-xs">
                  ⏳ Ungraded — Pending Finalization
                </span>
              ) : (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${fullAttempt?.passed
                      ? 'bg-emerald-400 text-slate-950'
                      : 'bg-red-400 text-slate-950'
                    }`}
                >
                  {fullAttempt?.passed ? '✓ Graded • Passed' : '✕ Graded • Failed'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/85 font-semibold">
              <span>
                Candidate:{' '}
                <strong className="text-white">
                  {fullAttempt?.student_name || fullAttempt?.student_username}
                </strong>
              </span>
              <span>•</span>
              <span>
                Reg No:{' '}
                <strong className="text-white font-mono">
                  {fullAttempt?.student_reg_number || fullAttempt?.registration_number || 'N/A'}
                </strong>
              </span>
              <span>•</span>
              <span className="truncate">
                Paper: <strong className="text-amber-200">{titleText}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Live Total Points Pill in Header */}
            {!loading && (
              <div className="hidden sm:flex flex-col items-end bg-white/10 border border-white/20 rounded-xl px-3 py-1.5 backdrop-blur-xs">
                <span className="text-[9.5px] font-black uppercase tracking-wider text-white/75">
                  {isExam ? 'Considered Score' : 'Live Computed Score'}
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-base font-black text-white">
                    {formatPoints(liveScore.totalEarned)} / {formatPoints(liveScore.effectiveMax)} pts
                  </span>
                  <span className="text-xs font-black text-amber-300">
                    ({liveScore.percentage}%)
                  </span>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-sm font-bold transition cursor-pointer"
              aria-label="Close grading modal"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Two-Tab Navigation Bar: Logs FIRST (default), Answers SECOND (flashing cue while on Logs) */}
        <div className="bg-slate-100 border-b border-slate-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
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
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${hasViolation
                    ? 'bg-red-500 text-white'
                    : activeTab === 'logs'
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
              >
                {securityLogs.length + cameraEvents.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('answers')}
              className={`relative px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${activeTab === 'answers'
                  ? 'bg-emerald-700 text-white shadow-md ring-2 ring-emerald-300'
                  : 'bg-amber-500 hover:bg-amber-600 text-white shadow-md ring-2 ring-amber-300 animate-pulse'
                }`}
              title="Switch to Answers tab to inspect responses and assign points"
            >
              {activeTab !== 'answers' && (
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-90"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white"></span>
                </span>
              )}
              <span>✍️</span>
              <span>Answers</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-black/20 text-white">
                {questions.length} Qs
              </span>
            </button>
          </div>

          <div className="text-[11px] font-bold text-slate-600 flex items-center gap-2">
            <span>
              Set Pass Mark:{' '}
              <strong className="text-slate-900">
                {formatPoints(liveScore.passMark)}{isExam ? ' pts' : '%'}
              </strong>
            </span>
            {!loading && (
              <>
                <span>•</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${liveScore.willPass
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-red-50 text-red-800 border-red-300'
                    }`}
                >
                  Projected on Save: {liveScore.willPass ? 'PASSED' : 'FAILED'}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mx-6 mt-4 bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between">
            <span>⚠️ {error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="text-red-500 hover:text-red-800 font-black ml-3 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto custom-scrollbar flex-1 bg-slate-50/50 space-y-5">
          {loading ? (
            <div className="py-16 text-center space-y-3">
              <div className="w-10 h-10 border-4 border-brand-light border-t-transparent rounded-full animate-spin mx-auto"></div>
              <p className="text-xs font-bold text-slate-500">
                Loading proctoring logs, questions, and candidate answers...
              </p>
            </div>
          ) : activeTab === 'logs' ? (
            /* ==================== TAB 1: LOGS (DEFAULT FIRST) ==================== */
            <div className="space-y-5">
              {/* Proctoring & Camera Integrity Summary */}
              <div
                className={`rounded-2xl p-5 border space-y-3 ${hasViolation
                    ? 'bg-red-50 border-red-300 text-red-950'
                    : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
                    <span>{hasViolation ? '🚨' : '📷'}</span>
                    <span>Proctoring &amp; Camera Integrity Summary (Consider While Grading)</span>
                  </h4>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${hasViolation ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white'
                      }`}
                  >
                    {pSum.camera_state_label || camState.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 text-center">
                    <p className="text-[9.5px] font-extrabold text-slate-500 uppercase">Camera On</p>
                    <p className="text-lg font-black text-emerald-700">
                      {Number(pSum.camera_on_incidents ?? 0)}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 text-center">
                    <p className="text-[9.5px] font-extrabold text-slate-500 uppercase">Camera Off</p>
                    <p
                      className={`text-lg font-black ${Number(pSum.camera_off_incidents ?? 0) > 0 ? 'text-red-700' : 'text-slate-700'
                        }`}
                    >
                      {Number(pSum.camera_off_incidents ?? 0)}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 text-center">
                    <p className="text-[9.5px] font-extrabold text-slate-500 uppercase">Blocked / Tape</p>
                    <p
                      className={`text-lg font-black ${Number(pSum.camera_blocked_incidents ?? 0) > 0
                          ? 'text-red-700'
                          : 'text-slate-700'
                        }`}
                    >
                      {Number(pSum.camera_blocked_incidents ?? 0)}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 text-center">
                    <p className="text-[9.5px] font-extrabold text-slate-500 uppercase">No Face</p>
                    <p
                      className={`text-lg font-black ${Number(pSum.face_not_visible_incidents ?? 0) > 0
                          ? 'text-amber-700'
                          : 'text-slate-700'
                        }`}
                    >
                      {Number(pSum.face_not_visible_incidents ?? 0)}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 text-center">
                    <p className="text-[9.5px] font-extrabold text-slate-500 uppercase">Cam Violations</p>
                    <p
                      className={`text-lg font-black ${Number(
                        pSum.total_camera_violations ??
                        fullAttempt?.camera_violation_count ??
                        0
                      ) > 0
                          ? 'text-red-700'
                          : 'text-emerald-700'
                        }`}
                    >
                      {Number(
                        pSum.total_camera_violations ??
                        fullAttempt?.camera_violation_count ??
                        0
                      )}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 text-center">
                    <p className="text-[9.5px] font-extrabold text-slate-500 uppercase">Tab Switches</p>
                    <p
                      className={`text-lg font-black ${Number(fullAttempt?.tab_switches_count || 0) > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                        }`}
                    >
                      {Number(fullAttempt?.tab_switches_count || 0)}
                    </p>
                  </div>
                </div>

                {pSum.grading_advisory && (
                  <p className="text-xs font-semibold leading-relaxed pt-2 border-t border-slate-200/80">
                    {pSum.grading_advisory}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-700">
                    <span>
                      🟢 Started: <strong className="font-mono">{formatEAT(fullAttempt?.started_at)}</strong>
                    </span>
                    <span>
                      🔴 Submitted:{' '}
                      <strong className="font-mono">
                        {fullAttempt?.completed_at ? formatEAT(fullAttempt.completed_at) : 'In Progress'}
                      </strong>
                    </span>
                    <span>
                      Mode:{' '}
                      <strong>{fullAttempt?.submission_type_display || fullAttempt?.submission_type || 'Manual'}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {onInspectSnapshots && (
                      <button
                        type="button"
                        onClick={() =>
                          onInspectSnapshots({
                            student: fullAttempt?.student,
                            name: fullAttempt?.student_name || fullAttempt?.student_username,
                            student_username: fullAttempt?.student_username,
                            ...(isExam
                              ? { exam: fullAttempt?.exam }
                              : { test: fullAttempt?.test }),
                            attempt_id: fullAttempt?.id,
                          })
                        }
                        className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-extrabold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                      >
                        <span>🖼️</span>
                        <span>Inspect Stored Snapshots ({Number(pSum.snapshots_count ?? 0)})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('answers')}
                      className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                    >
                      <span>✍️</span>
                      <span>Proceed to Grade Answers →</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Camera State Event Timeline */}
              {cameraEvents.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <span>📹</span>
                    <span>Camera &amp; Presence Timeline ({cameraEvents.length})</span>
                  </h4>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {cameraEvents.map((ev, idx) => (
                      <div key={idx} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded font-black text-[10px] uppercase ${ev.state === 'camera_on'
                                ? 'bg-emerald-100 text-emerald-800'
                                : ev.state === 'face_not_visible'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-red-100 text-red-800'
                              }`}
                          >
                            {String(ev.state || 'event').replace(/_/g, ' ')}
                          </span>
                          <span className="text-slate-700 font-medium">{ev.note || 'State change recorded'}</span>
                        </div>
                        <span className="text-[10.5px] font-mono text-slate-500">
                          {ev.timestamp ? formatEAT(ev.timestamp) : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Security & Proctoring Audit Logs */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <span>🛡️</span>
                    <span>Security &amp; Proctoring Audit Logs ({securityLogs.length})</span>
                  </h4>
                  {fullAttempt?.auto_submitted_reason && (
                    <span className="text-[10.5px] font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-lg">
                      Auto-Submit: {fullAttempt.auto_submitted_reason}
                    </span>
                  )}
                </div>
                {securityLogs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 font-semibold">
                    ✅ No suspicious security or proctoring warnings were logged during this attempt.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50/80 border-b border-slate-200 text-[10px] uppercase font-black text-slate-500">
                          <th className="px-4 py-2">Timestamp (EAT)</th>
                          <th className="px-3 py-2">Level</th>
                          <th className="px-3 py-2">Action</th>
                          <th className="px-3 py-2">IP Address</th>
                          <th className="px-4 py-2">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {securityLogs.map((log, i) => (
                          <tr key={log.id || i} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2 font-mono text-[10.5px] text-slate-600 whitespace-nowrap">
                              {log.timestamp_eat || formatEAT(log.timestamp)}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase ${log.level === 'ERROR'
                                    ? 'bg-red-100 text-red-800'
                                    : log.level === 'WARNING'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-blue-100 text-blue-800'
                                  }`}
                              >
                                {log.level || 'AUDIT'}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-bold text-slate-800 whitespace-nowrap">
                              {log.action}
                            </td>
                            <td className="px-3 py-2 font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                              {log.ip_address || '—'}
                            </td>
                            <td className="px-4 py-2 text-slate-600">{log.details}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* ==================== TAB 2: ANSWERS & LIVE POINT GRADING ==================== */
            <div className="space-y-5">
              {/* Live Sticky Score Calculation Banner */}
              <div className={`sticky top-0 z-10 bg-white/95 backdrop-blur-sm border-2 rounded-2xl p-4 shadow-sm space-y-2.5 ${liveScore.exceedsMax ? 'border-amber-400' : 'border-emerald-200'}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    {liveScore.objectiveMax > 0 && (
                      <div>
                        <span className="text-[10px] font-extrabold text-slate-500 uppercase block">
                          Objective (MCQ/TF)
                        </span>
                        <span className="font-black text-slate-800">
                          {formatPoints(liveScore.objectiveEarned)} / {formatPoints(liveScore.objectiveMax)} pts
                        </span>
                      </div>
                    )}
                    {liveScore.writtenMax > 0 && (
                      <div>
                        <span className="text-[10px] font-extrabold text-slate-500 uppercase block">
                          Written (Counted)
                        </span>
                        <span className="font-black text-brand-dark">
                          {formatPoints(liveScore.writtenEarned)} pts
                          {liveScore.excludedCount > 0 && (
                            <span className="ml-1 text-[10px] text-amber-700">({liveScore.excludedCount} excl.)</span>
                          )}
                        </span>
                      </div>
                    )}
                    <div className="pl-3 border-l-2 border-slate-200">
                      <span className="text-[10px] font-extrabold text-emerald-700 uppercase block">
                        Points Considered / Max
                      </span>
                      <span className="text-base font-black text-emerald-900">
                        {formatPoints(liveScore.totalEarned)} / {formatPoints(liveScore.effectiveMax)} pts{' '}
                        <span className="text-emerald-700">({liveScore.percentage}%)</span>
                      </span>
                    </div>
                    {isExam && liveScore.examWeight < 100 && (
                      <div className="pl-3 border-l-2 border-slate-200">
                        <span className="text-[10px] font-extrabold text-indigo-700 uppercase block">
                          Exam Contribution ({liveScore.examWeight}% wt)
                        </span>
                        <span className="text-sm font-black text-indigo-900">
                          {formatPoints(liveScore.weightedContribution)}% / {formatPoints(liveScore.examWeight)}%
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isExam && (
                      <button
                        type="button"
                        onClick={() => setShowScoringEditor((v) => !v)}
                        className="px-2.5 py-1 rounded-xl text-[10.5px] font-black bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 transition cursor-pointer"
                        title="Change Exam Max Score (e.g. 50, 60, 100), Exam/Coursework Weights, or Pass Mark without altering date/time"
                      >
                        ⚙️ {showScoringEditor ? 'Close Max Score' : 'Edit Max Score / Weight'}
                      </button>
                    )}
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-black uppercase border ${liveScore.willPass
                          ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                          : 'bg-red-100 text-red-900 border-red-300'
                        }`}
                    >
                      {liveScore.willPass
                        ? `✓ Will Pass (≥ ${formatPoints(liveScore.passMark)}${isExam && liveScore.configuredMax === null ? ' pts' : '%'})`
                        : `✕ Will Fail (< ${formatPoints(liveScore.passMark)}${isExam && liveScore.configuredMax === null ? ' pts' : '%'})`}
                    </span>
                  </div>
                </div>

                {/* Inline Exam Max Score / Weight / Pass Mark Editor (works on past/ended/approved exams!) */}
                {isExam && showScoringEditor && (
                  <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black text-[10.5px] uppercase text-indigo-950">
                        ⚙️ Manage Exam Max Score &amp; Final Grade Weight (Safe for Ended / Approved Exams — Preserves Date &amp; Time)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase mb-1">
                          Max Score (Out Of)
                        </label>
                        <input
                          type="number"
                          min="1"
                          step="0.5"
                          value={inlineMaxScore}
                          onChange={(e) => setInlineMaxScore(e.target.value)}
                          placeholder="e.g. 50, 60, 100"
                          className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg font-bold text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase mb-1">
                          Exam Weight % (CW: {Math.max(0, Math.round((100 - (parseFloat(inlineExamWeight) || 0)) * 100) / 100)}%)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          value={inlineExamWeight}
                          onChange={(e) => setInlineExamWeight(e.target.value)}
                          placeholder="60"
                          className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg font-bold text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase mb-1">
                          Pass Mark %
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={inlinePassMark}
                          onChange={(e) => setInlinePassMark(e.target.value)}
                          placeholder="50"
                          className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg font-bold text-xs text-slate-900"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveInlineExamScoring}
                        disabled={savingScoring}
                        className="px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white font-black text-xs rounded-lg shadow-xs cursor-pointer"
                      >
                        {savingScoring ? 'Saving...' : '✓ Apply to Exam'}
                      </button>
                    </div>
                  </div>
                )}

                {scoringNotice && (
                  <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] font-bold text-emerald-900 flex items-center justify-between">
                    <span>✅ {scoringNotice}</span>
                    <button type="button" onClick={() => setScoringNotice('')} className="text-emerald-700 font-black ml-2 cursor-pointer">✕</button>
                  </div>
                )}

                {/* Optional Written Questions Selection Helper (Section B / C — prevents >100% on past & new submissions) */}
                {(() => {
                  const nonObjQs = questions.filter((q) => {
                    const qt = String(q.question_type || 'mcq').toLowerCase();
                    return !(isExam ? qt === 'mcq' : ['mcq', 'tf'].includes(qt));
                  });
                  if (nonObjQs.length < 2) return null;
                  const attemptedCount = nonObjQs.filter((q) => isQuestionAttempted(q)).length;
                  const countedCount = nonObjQs.filter((q) => gradesMap[String(q.id)]?.include_in_total !== false).length;
                  const excludedCount = nonObjQs.length - countedCount;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
                      <span className="font-bold text-slate-700">
                        📋 Optional / Written Questions:{' '}
                        <strong className="text-slate-900">{attemptedCount}/{nonObjQs.length} attempted</strong> ·{' '}
                        <strong className="text-emerald-700">{countedCount} counted</strong> ·{' '}
                        <strong className="text-amber-700">{excludedCount} excluded</strong>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleSelectAllAttemptedOptional}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold rounded-lg border border-slate-200 text-[10px] cursor-pointer"
                          title="Count all attempted written questions and exclude blank ones"
                        >
                          ✓ Count Attempted Only
                        </button>
                        <button
                          type="button"
                          onClick={handleAutoFitOptionalWithinMax}
                          className="px-2.5 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-extrabold rounded-lg border border-emerald-300 text-[10px] cursor-pointer"
                          title="Automatically select highest-scoring attempted optional questions fitting within the Exam Max Score to prevent >100%"
                        >
                          ⭐ Auto-Pick Best Within Max Score
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {liveScore.exceedsMax && (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl text-[11px] font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      ⚠️ Counted points ({formatPoints(liveScore.totalEarned)} pts) exceed the exam maximum score ({formatPoints(liveScore.effectiveMax)} pts — {liveScore.percentage}%). Exclude extra optional questions below or click &quot;Auto-Pick Best Within Max Score&quot;.
                    </span>
                    <button
                      type="button"
                      onClick={handleAutoFitOptionalWithinMax}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-lg text-[10px] cursor-pointer whitespace-nowrap"
                    >
                      Fix Now
                    </button>
                  </div>
                )}
              </div>

              {questions.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500 font-bold">
                  No questions were found for this assessment.
                </div>
              ) : (
                <div className="space-y-4">
                  {questions.map((q, idx) => {
                    const qKey = String(q.id);
                    const maxPts = Number(q.points || 1.0);
                    const qType = String(q.question_type || 'mcq').toLowerCase();
                    const isObjective = isExam ? qType === 'mcq' : ['mcq', 'tf'].includes(qType);

                    const rawAns =
                      (fullAttempt?.answers || {})[qKey] ??
                      (fullAttempt?.answers || {})[Number(q.id)] ??
                      '';
                    const rawAnsText =
                      typeof rawAns === 'object' && rawAns !== null
                        ? rawAns.text || ''
                        : rawAns !== undefined && rawAns !== null
                          ? String(rawAns)
                          : '';
                    const cleanedWrittenAns = String(rawAnsText || '')
                      .split('\n')
                      .filter((line) => !line.trim().startsWith('|'))
                      .join('\n')
                      .trim();
                    const studentGraph =
                      typeof rawAns === 'object' && rawAns !== null
                        ? rawAns.graph_image
                        : fullAttempt?.answers?.[`${q.id}_graph`] || null;
                    const studentTable =
                      typeof rawAns === 'object' && rawAns !== null
                        ? rawAns.table_data || rawAns.table
                        : null;

                    const expectedKey = isExam ? q.correct_option : q.correct_answer;
                    const isAutoCorrect =
                      isObjective &&
                      rawAns !== '' &&
                      expectedKey &&
                      String(rawAnsText).trim().toUpperCase() ===
                      String(expectedKey).trim().toUpperCase();

                    const gradeEntry = gradesMap[qKey] || {
                      points_awarded: '0',
                      comment: '',
                      max_points: maxPts,
                      include_in_total: true,
                    };
                    const isIncludedInTotal = gradeEntry.include_in_total !== false;

                    const typeBadges = {
                      mcq: '🔘 MCQ',
                      tf: '⚖️ True / False',
                      short: '✏️ Short Answer',
                      structured: '✍️ Structured / Essay',
                      calculation: '🧮 Calculation',
                      tabular: '📊 Tabular / Schedule',
                      fill_blank: '🔤 Fill-in-Blank',
                    };

                    return (
                      <div
                        key={q.id}
                        className={`rounded-2xl p-5 shadow-xs border space-y-3.5 transition-all ${
                          !isIncludedInTotal
                            ? 'bg-slate-100/80 border-slate-300 opacity-75'
                            : isObjective
                              ? 'bg-white border-slate-200'
                              : 'bg-white border-emerald-200/80'
                        }`}
                      >
                        {/* Question Header */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {q.section && (
                                <span className="text-[10px] font-black text-white uppercase bg-slate-800 px-2 py-0.5 rounded-md">
                                  Section {q.section}
                                </span>
                              )}
                              <span className="text-[10px] font-black text-brand-dark uppercase bg-brand-light/10 px-2 py-0.5 rounded-md">
                                Q{q.question_number || idx + 1} • {typeBadges[qType] || '✍️ Question'}
                              </span>
                              {!isObjective && (
                                <>
                                  <span
                                    className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border ${
                                      isQuestionAttempted(q)
                                        ? 'bg-sky-50 text-sky-800 border-sky-200'
                                        : 'bg-slate-100 text-slate-500 border-slate-200'
                                    }`}
                                  >
                                    {isQuestionAttempted(q) ? '✓ Attempted' : '○ Unattempted'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleIncludeQuestion(q.id, maxPts)}
                                    className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-md border transition cursor-pointer ${
                                      isIncludedInTotal
                                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                                        : 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-400'
                                    }`}
                                    title="Choose whether this optional question counts toward the student's total score"
                                  >
                                    {isIncludedInTotal ? '✓ Counted in Total Score' : '⊘ Excluded (Optional Extra)'}
                                  </button>
                                </>
                              )}
                              {isObjective && (
                                <span
                                  className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border ${isAutoCorrect
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-red-50 text-red-700 border-red-200'
                                    }`}
                                >
                                  {isAutoCorrect
                                    ? `Autograded Correct (+${formatPoints(maxPts)} pts)`
                                    : 'Autograded Incorrect (0 pts)'}
                                </span>
                              )}
                            </div>
                            <h4 className="text-sm font-extrabold text-slate-900 whitespace-pre-wrap">
                              {q.text || q.question_text}
                            </h4>
                          </div>
                          <span className="text-xs font-black bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200 whitespace-nowrap">
                            Max: {formatPoints(maxPts)} pts
                          </span>
                        </div>

                        {/* Optional Formula / Question Diagram / Question Table */}
                        {q.formula_data && (
                          <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                            <span className="text-[9.5px] font-sans font-extrabold uppercase text-blue-800 block mb-0.5">
                              🧮 Formula / Given Data:
                            </span>
                            {q.formula_data}
                          </div>
                        )}
                        {q.image_data && (
                          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1">
                            <img
                              src={q.image_data}
                              alt={q.image_caption || 'Question diagram'}
                              className="max-h-44 mx-auto rounded-lg object-contain cursor-pointer"
                              onClick={() => openImage(q.image_data)}
                            />
                            {q.image_caption && (
                              <p className="text-[10.5px] font-bold text-slate-600 italic">
                                {q.image_caption}
                              </p>
                            )}
                          </div>
                        )}
                        {q.table_data &&
                          Array.isArray(q.table_data.headers) &&
                          q.table_data.headers.length > 0 && (
                            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                              {q.table_data.title && (
                                <div className="bg-amber-50 px-3 py-1.5 border-b border-amber-200 font-extrabold text-[11px] text-amber-950">
                                  📊 {q.table_data.title}
                                </div>
                              )}
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs border-collapse">
                                  <thead>
                                    <tr className="bg-slate-100 border-b border-slate-200">
                                      {q.table_data.headers.map((h, hi) => (
                                        <th
                                          key={hi}
                                          className="px-2.5 py-1.5 border-r border-slate-200 font-extrabold text-slate-800"
                                        >
                                          {h}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {(q.table_data.rows || []).map((row, ri) => (
                                      <tr key={ri}>
                                        {row.map((cell, ci) => (
                                          <td
                                            key={ci}
                                            className="px-2.5 py-1.5 border-r border-slate-100 text-slate-700"
                                          >
                                            {cell}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                        {/* Candidate Answer Display */}
                        {isObjective ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                              <span className="text-[10px] font-black uppercase text-slate-500 block mb-1">
                                Candidate Selected
                              </span>
                              <p className="font-black text-slate-900">
                                {rawAnsText
                                  ? `${rawAnsText}${qType === 'mcq' && q[`option_${rawAnsText.toLowerCase()}`]
                                    ? ` — ${q[`option_${rawAnsText.toLowerCase()}`]}`
                                    : ''
                                  }`
                                  : 'Not Answered'}
                              </p>
                            </div>
                            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                              <span className="text-[10px] font-black uppercase text-emerald-700 block mb-1">
                                Official Answer Key
                              </span>
                              <p className="font-black text-emerald-950">
                                {expectedKey
                                  ? `${expectedKey}${qType === 'mcq' &&
                                    q[`option_${String(expectedKey).toLowerCase()}`]
                                    ? ` — ${q[`option_${String(expectedKey).toLowerCase()}`]}`
                                    : ''
                                  }`
                                  : 'N/A'}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {(q.model_answer || q.correct_answer) && (
                              <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-xl text-xs">
                                <span className="text-[10px] font-black uppercase text-emerald-800 block mb-1">
                                  📘 Model Answer / Marking Guide
                                </span>
                                <p className="text-emerald-950 whitespace-pre-wrap font-medium">
                                  {q.model_answer || q.correct_answer}
                                </p>
                              </div>
                            )}

                            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5">
                              <span className="text-[10px] font-black uppercase text-slate-500 block">
                                Candidate Written Response
                              </span>
                              {cleanedWrittenAns ? (
                                <p className="text-slate-900 whitespace-pre-wrap leading-relaxed font-medium">
                                  {cleanedWrittenAns}
                                </p>
                              ) : (
                                <p className="text-slate-400 italic">
                                  {studentTable || studentGraph
                                    ? 'See candidate attached table / graph below.'
                                    : 'No written answer submitted.'}
                                </p>
                              )}
                            </div>

                            {studentGraph && (
                              <div className="p-3 bg-indigo-50/60 border border-indigo-200 rounded-xl space-y-1.5">
                                <span className="text-[10px] font-black uppercase text-indigo-900 block">
                                  📈 Candidate Plotted Graph / Diagram (Click to Enlarge)
                                </span>
                                <img
                                  src={studentGraph}
                                  alt="Candidate plotted graph"
                                  className="max-h-56 rounded-lg border border-indigo-200 bg-white cursor-pointer"
                                  onClick={() => openImage(studentGraph)}
                                />
                              </div>
                            )}

                            {studentTable &&
                              Array.isArray(studentTable.headers) &&
                              studentTable.headers.length > 0 ? (
                              <div className="p-3.5 bg-amber-50/70 border border-amber-300 rounded-xl space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10.5px] font-black text-amber-950 uppercase tracking-wide flex items-center gap-1.5">
                                    <span>📊</span>
                                    <span>
                                      {studentTable.title || 'Candidate Attached Table / Schedule'}
                                    </span>
                                  </span>
                                  <span className="text-[9.5px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded border border-amber-200">
                                    Attached by Candidate
                                  </span>
                                </div>
                                <div className="overflow-x-auto bg-white rounded-lg border border-amber-200">
                                  <table className="w-full text-left text-xs border-collapse">
                                    <thead>
                                      <tr className="bg-amber-100/80 border-b border-amber-200">
                                        {studentTable.headers.map((h, hi) => (
                                          <th
                                            key={hi}
                                            className="px-2.5 py-1.5 border-r border-amber-200 font-extrabold text-amber-950"
                                          >
                                            {h}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {(studentTable.rows || []).map((r, ri) => (
                                        <tr key={ri} className="hover:bg-amber-50/30">
                                          {r.map((c, ci) => (
                                            <td
                                              key={ci}
                                              className="px-2.5 py-1.5 border-r border-slate-100 text-slate-800 font-medium"
                                            >
                                              {c || '-'}
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            ) : !studentTable &&
                              typeof rawAnsText === 'string' &&
                              rawAnsText.includes('|') ? (
                              <div className="p-3.5 bg-amber-50/70 border border-amber-300 rounded-xl space-y-2">
                                <QuestionTableViewer
                                  rawText={rawAnsText}
                                  title="Candidate Attached Schedule / Table"
                                />
                              </div>
                            ) : null}
                          </div>
                        )}

                        {/* Points Input + Quick Buttons + Examiner Remark */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2.5 border-t border-slate-100">
                          <div>
                            <label className="block text-[10.5px] font-extrabold text-slate-700 uppercase mb-1">
                              Points Awarded (0 – {formatPoints(maxPts)})
                            </label>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="0"
                                max={maxPts}
                                step="any"
                                value={gradeEntry.points_awarded ?? ''}
                                onChange={(e) =>
                                  handlePointsChange(q.id, e.target.value, maxPts)
                                }
                                className="w-24 bg-slate-50 border border-slate-300 text-slate-900 font-black text-sm rounded-xl px-3 py-1.5 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                              />
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleQuickPoints(q.id, 0, maxPts)}
                                  className="px-2 py-1 text-[10px] font-black rounded-lg bg-slate-100 hover:bg-red-100 text-slate-700 hover:text-red-800 border border-slate-200 cursor-pointer"
                                  title="Award 0 points"
                                >
                                  0
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleQuickPoints(
                                      q.id,
                                      Math.round((maxPts / 2) * 100) / 100,
                                      maxPts
                                    )
                                  }
                                  className="px-2 py-1 text-[10px] font-black rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-900 border border-slate-200 cursor-pointer"
                                  title="Award half points"
                                >
                                  ½
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleQuickPoints(q.id, maxPts, maxPts)}
                                  className="px-2 py-1 text-[10px] font-black rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-900 border border-slate-200 cursor-pointer"
                                  title="Award full points"
                                >
                                  Full
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[10.5px] font-extrabold text-slate-700 uppercase mb-1">
                              Examiner Remark (Optional)
                            </label>
                            <input
                              type="text"
                              value={gradeEntry.comment || ''}
                              onChange={(e) =>
                                handleCommentChange(q.id, e.target.value, maxPts)
                              }
                              placeholder="Optional justification, rubric note, or proctoring penalty note..."
                              className="w-full bg-slate-50 border border-slate-200 text-slate-800 text-xs font-medium rounded-xl px-3 py-2 focus:ring-2 focus:ring-brand-light"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* General Examiner Feedback */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
                    <label className="block text-xs font-black text-slate-800 uppercase tracking-wide">
                      💬 Overall Examiner Feedback / Proctoring Consideration Notes
                    </label>
                    <textarea
                      rows={3}
                      value={overallFeedback}
                      onChange={(e) => setOverallFeedback(e.target.value)}
                      placeholder="Provide general remarks on performance, proctoring integrity considerations, or areas of improvement..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 font-medium focus:ring-2 focus:ring-brand-light"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Modal Footer */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-bold text-slate-600">
            {!loading && (
              <span>
                Final Score to Save:{' '}
                <strong className="text-slate-950">
                  {formatPoints(liveScore.totalEarned)} / {formatPoints(liveScore.effectiveMax)} pts ({liveScore.percentage}%)
                </strong>
                {isExam && liveScore.examWeight < 100 && (
                  <span className="text-indigo-700 ml-1">
                    · Contrib: {formatPoints(liveScore.weightedContribution)}%/{formatPoints(liveScore.examWeight)}%
                  </span>
                )}{' '}
                —{' '}
                <strong className={liveScore.willPass ? 'text-emerald-700' : 'text-red-700'}>
                  {liveScore.willPass ? 'PASSED' : 'FAILED'}
                </strong>{' '}
                <span className="text-slate-500">
                  (Pass Mark: {formatPoints(liveScore.passMark)}{isExam && liveScore.configuredMax === null ? ' pts' : '%'})
                </span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveGrades}
              disabled={saving || loading}
              className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-md transition cursor-pointer flex items-center gap-2"
            >
              <span>{saving ? '⏳' : '💾'}</span>
              <span>{saving ? 'Saving Final Grade...' : 'Save & Finalize Grade'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Local Lightbox fallback if parent didn't pass onLightboxImage */}
      {localLightbox && (
        <div
          className="fixed inset-0 bg-black/80 z-[60] flex items-center justify-center p-4"
          onClick={() => setLocalLightbox(null)}
        >
          <div className="max-w-4xl max-h-[90vh] relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLocalLightbox(null)}
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white text-slate-900 font-black shadow-lg cursor-pointer"
            >
              ✕
            </button>
            <img
              src={localLightbox}
              alt="Enlarged diagram"
              className="max-h-[85vh] rounded-xl bg-white p-2 object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
