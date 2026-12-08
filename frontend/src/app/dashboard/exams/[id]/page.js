'use client';

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { api } from '@/lib/api';
import { AssessmentRunnerSkeleton } from '@/components/PortalSkeletons';
import AlertBanner from '@/components/AlertBanner';
import ImageLightboxModal from '@/components/ImageLightboxModal';
import QuestionTableViewer from '@/components/QuestionTableViewer';
import StudentGraphCanvas from '@/components/StudentGraphCanvas';
import StudentCalculationPad from '@/components/StudentCalculationPad';
import { analyzeWebcamFrame, captureSnapshotDataUrl } from '@/lib/proctoringVision';

export function isQuestionAttempted(qId, allAnswers) {
  if (!allAnswers) return false;
  const ans = allAnswers[qId];
  if (ans === null || ans === undefined) {
    return Boolean(allAnswers[`${qId}_graph`]);
  }
  if (typeof ans === 'string') {
    return ans.trim().length > 0;
  }
  if (typeof ans === 'number') {
    return true;
  }
  if (typeof ans === 'object') {
    if (ans.text && typeof ans.text === 'string' && ans.text.trim().length > 0) return true;
    if (ans.graph_image) return true;
    if (allAnswers[`${qId}_graph`]) return true;
    if (ans.table_data && Array.isArray(ans.table_data.rows)) {
      return ans.table_data.rows.some(row =>
        Array.isArray(row) && row.some(cell => cell !== null && cell !== undefined && String(cell).trim().length > 0)
      );
    }
    return false;
  }
  return false;
}

export default function TakeExamPage() {
  const { id: examId } = useParams();
  const { user } = useAuth();
  const router = useRouter();
  const { success: showToastSuccess, error: showToastError, warning: showToastWarning } = useToast();

  const [exam, setExam] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [attempt, setAttempt] = useState(null);
  const [proctoringSetting, setProctoringSetting] = useState({ is_proctoring_enabled: true });
  const [mediaPermissionsGranted, setMediaPermissionsGranted] = useState(false);
  const [requestingMedia, setRequestingMedia] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [lightboxImage, setLightboxImage] = useState(null);

  // Wizard state
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState({}); // { question_id: 'A/B/C/D' }
  const [timeLeft, setTimeLeft] = useState(0); // seconds remaining

  // 3-Minute Network Grace Period State (Duration Expired)
  const [inGracePeriod, setInGracePeriod] = useState(false);
  const [graceTimeLeft, setGraceTimeLeft] = useState(180); // 3 minutes = 180 seconds

  // Ugandan Local Time & Clock Skew Tracking
  const [serverTimeEAT, setServerTimeEAT] = useState('');
  const [clockSkewMs, setClockSkewMs] = useState(0);
  const [showSkewWarning, setShowSkewWarning] = useState(false);

  // Network & Draft Resilience
  const [isOffline, setIsOffline] = useState(false);
  const [submissionFailed, setSubmissionFailed] = useState(false);

  // Security log warnings
  const [tabSwitches, setTabSwitches] = useState(0);
  const [proctorWarning, setProctorWarning] = useState(null);
  const [showSecurityWarning, setShowSecurityWarning] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [confirmCheckbox, setConfirmCheckbox] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [showLateStartWarning, setShowLateStartWarning] = useState(false);

  // Late submission tracking
  const [isLate, setIsLate] = useState(false);
  const [lateReason, setLateReason] = useState('');
  const [dueRemainingSeconds, setDueRemainingSeconds] = useState(null);

  const timerRef = useRef(null);
  const autoSubmittedRef = useRef(false);
  const attemptRef = useRef(null);
  const examRef = useRef(null);
  const tabSwitchesRef = useRef(0);
  const answersRef = useRef({});
  const proctoringSettingRef = useRef({ is_proctoring_enabled: true, auto_submit_on_tab_switch: true });

  // Webcam Proctoring Refs & States
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const analysisCanvasRef = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('unknown'); // 'camera_on' | 'camera_off' | 'camera_blocked' | 'face_not_visible'
  const [cameraViolationNotice, setCameraViolationNotice] = useState('');
  const [cameraViolationCount, setCameraViolationCount] = useState(0);
  const cameraStatusRef = useRef('unknown');
  const consecutiveViolationRef = useRef({ blocked: 0, faceAway: 0, clear: 0 });
  const lastViolationLogTimeRef = useRef(0);

  // Student Interactive Table / Calculation Helper State
  const [showStudentTablePad, setShowStudentTablePad] = useState(false);
  const [showGraphCanvas, setShowGraphCanvas] = useState(false);
  const [showCalcPad, setShowCalcPad] = useState(false);
  const [studentTableGrid, setStudentTableGrid] = useState({
    headers: ['Column 1', 'Column 2', 'Column 3'],
    rows: [['', '', ''], ['', '', '']]
  });

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);

  useEffect(() => {
    examRef.current = exam;
  }, [exam]);

  useEffect(() => {
    tabSwitchesRef.current = tabSwitches;
  }, [tabSwitches]);

  useEffect(() => {
    proctoringSettingRef.current = proctoringSetting;
  }, [proctoringSetting]);

  // Live Kampala EAT Clock Updater
  useEffect(() => {
    const updateEAT = () => {
      try {
        const d = new Date(Date.now() + clockSkewMs);
        setServerTimeEAT(d.toLocaleTimeString('en-GB', { timeZone: 'Africa/Kampala', hour12: false }));
      } catch (_) {
        setServerTimeEAT(new Date().toLocaleTimeString());
      }
    };
    updateEAT();
    const interval = setInterval(updateEAT, 1000);
    return () => clearInterval(interval);
  }, [clockSkewMs]);

  // Durable Offline/Online Connectivity, Retry Flush, & Inactivity Telemetry Refs
  const pendingTelemetryRef = useRef([]);
  const offlineStartedAtRef = useRef(null);
  const lastActivityAtRef = useRef(Date.now());
  const isInactiveRef = useRef(false);
  const inactivityStartedAtRef = useRef(null);
  const dirtyUnsavedRef = useRef(false);

  const countAnswered = (ansObj) => {
    if (!ansObj || typeof ansObj !== 'object') return 0;
    return Object.entries(ansObj).filter(([k, v]) => {
      if (k.endsWith('_graph')) return false;
      if (v === null || v === undefined || v === '') return false;
      if (typeof v === 'object') {
        return Boolean((v.text && String(v.text).trim()) || v.graph_image || (v.table_data && Array.isArray(v.table_data.headers) && v.table_data.headers.length > 0));
      }
      return String(v).trim() !== '';
    }).length;
  };

  const flushProgressAndTelemetry = async (extraEvents = []) => {
    const finalAttId = attemptRef.current?.id || attempt?.id;
    if (!finalAttId || autoSubmittedRef.current) return;
    const queued = [...pendingTelemetryRef.current, ...extraEvents];
    const currentAnswers = answersRef.current || {};
    if (Object.keys(currentAnswers).length === 0 && queued.length === 0) return;

    try {
      await api.post(`/attempts/${finalAttId}/save-progress/`, {
        answers: currentAnswers,
        tab_switches: tabSwitchesRef.current || tabSwitches,
        telemetry_events: queued,
      });
      pendingTelemetryRef.current = [];
      dirtyUnsavedRef.current = false;
    } catch (_) {
      // Keep events buffered in memory & localStorage so zero progress or logs are ever lost
      if (extraEvents.length > 0) {
        pendingTelemetryRef.current = [...pendingTelemetryRef.current, ...extraEvents].slice(-25);
      }
      dirtyUnsavedRef.current = true;
    }
  };

  // Offline / Online Connectivity Listener with Accurate Outage Logging & Automatic Sync Recovery
  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      const initiallyOffline = !navigator.onLine;
      setIsOffline(initiallyOffline);
      if (initiallyOffline) offlineStartedAtRef.current = Date.now();
    }
    const handleOffline = () => {
      setIsOffline(true);
      offlineStartedAtRef.current = Date.now();
      dirtyUnsavedRef.current = true;
      // Persist latest answers immediately to localStorage
      try {
        if (examId && user?.id && answersRef.current) {
          localStorage.setItem(`ciu_exam_draft_${examId}_${user.id}`, JSON.stringify(answersRef.current));
        }
      } catch (_) { }
      pendingTelemetryRef.current.push({
        event_type: 'NETWORK_LOST',
        client_timestamp: new Date().toISOString(),
        answered_count: countAnswered(answersRef.current),
        details: 'Student browser lost network connectivity during active examination; progress cached locally.',
      });
    };
    const handleOnline = () => {
      setIsOffline(false);
      const offlineSecs = offlineStartedAtRef.current
        ? Math.max(1, Math.round((Date.now() - offlineStartedAtRef.current) / 1000))
        : null;
      offlineStartedAtRef.current = null;
      const restoredEvent = {
        event_type: 'NETWORK_RESTORED',
        client_timestamp: new Date().toISOString(),
        offline_duration_seconds: offlineSecs,
        answered_count: countAnswered(answersRef.current),
        details: `Student network connectivity restored${offlineSecs ? ` after ${offlineSecs}s offline` : ''}; flushing locally cached answers to server.`,
      };
      flushProgressAndTelemetry([restoredEvent]);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [examId, user?.id, attempt?.id]);

  // Student Inactivity Monitor (Logs idle periods >= 120s and resumption accurately to backend)
  useEffect(() => {
    const INACTIVITY_THRESHOLD_MS = 120000; // 2 minutes
    const markActive = () => {
      const nowMs = Date.now();
      if (isInactiveRef.current) {
        const idleSecs = inactivityStartedAtRef.current
          ? Math.max(1, Math.round((nowMs - inactivityStartedAtRef.current) / 1000))
          : 120;
        isInactiveRef.current = false;
        inactivityStartedAtRef.current = null;
        flushProgressAndTelemetry([{
          event_type: 'ACTIVITY_RESUMED',
          client_timestamp: new Date(nowMs).toISOString(),
          idle_seconds: idleSecs,
          answered_count: countAnswered(answersRef.current),
          details: `Candidate resumed exam activity after ${idleSecs}s of inactivity.`,
        }]);
      }
      lastActivityAtRef.current = nowMs;
    };

    const events = ['keydown', 'mousedown', 'pointerdown', 'scroll', 'input', 'change'];
    events.forEach((ev) => window.addEventListener(ev, markActive, { passive: true }));

    const idleCheckTimer = setInterval(() => {
      if (autoSubmittedRef.current || !(attemptRef.current?.id || attempt?.id)) return;
      const nowMs = Date.now();
      const idleMs = nowMs - lastActivityAtRef.current;
      if (!isInactiveRef.current && idleMs >= INACTIVITY_THRESHOLD_MS) {
        isInactiveRef.current = true;
        inactivityStartedAtRef.current = lastActivityAtRef.current;
        const idleSecs = Math.round(idleMs / 1000);
        flushProgressAndTelemetry([{
          event_type: 'INACTIVITY_DETECTED',
          client_timestamp: new Date(nowMs).toISOString(),
          idle_seconds: idleSecs,
          answered_count: countAnswered(answersRef.current),
          details: `No student keyboard/mouse/scroll activity detected for ${idleSecs}s during active exam.`,
        }]);
      } else if ((dirtyUnsavedRef.current || pendingTelemetryRef.current.length > 0) && navigator.onLine) {
        // Periodic safety retry flush so zero unsaved answers or telemetry are ever dropped
        flushProgressAndTelemetry();
      }
    }, 15000);

    const handlePageHide = () => {
      try {
        if (examId && user?.id && answersRef.current && Object.keys(answersRef.current).length > 0) {
          localStorage.setItem(`ciu_exam_draft_${examId}_${user.id}`, JSON.stringify(answersRef.current));
        }
      } catch (_) { }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, markActive));
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      clearInterval(idleCheckTimer);
    };
  }, [examId, user?.id, attempt?.id]);

  // LocalStorage Auto-Sync Backup on each answer update
  useEffect(() => {
    if (!examId || !user || !answers || Object.keys(answers).length === 0) return;
    dirtyUnsavedRef.current = true;
    try {
      const draftKey = `ciu_exam_draft_${examId}_${user.id}`;
      localStorage.setItem(draftKey, JSON.stringify(answers));
    } catch (_) { }
  }, [answers, examId, user]);

  // Real-time debounced progress sync to backend database (non-blocking, with offline retry buffer)
  useEffect(() => {
    const finalAttId = attemptRef.current?.id || attempt?.id;
    if (!finalAttId || !answers || Object.keys(answers).length === 0) return;
    const saveTimer = setTimeout(() => {
      flushProgressAndTelemetry();
    }, 1800);
    return () => clearTimeout(saveTimer);
  }, [answers, attempt?.id]);

  useEffect(() => {
    if (examId) {
      loadExamAttempt();
    }

    // Security Tab tracking with real-time audit logging
    const handleVisibilityChange = () => {
      if (document.hidden && !autoSubmittedRef.current) {
        setTabSwitches(prev => {
          const updated = prev + 1;
          tabSwitchesRef.current = updated;
          setShowSecurityWarning(true);

          // Real-time security event logging to backend proctoring monitor
          if (attemptRef.current?.id || examId) {
            api.post('/proctoring-monitor/log_tab_switch/', {
              exam_id: parseInt(examId),
              attempt_id: attemptRef.current?.id,
              tab_switches: updated,
              title: examRef.current?.title || 'Examination'
            }).then(res => {
              if (res && typeof res.auto_submit_on_tab_switch === 'boolean') {
                proctoringSettingRef.current.auto_submit_on_tab_switch = res.auto_submit_on_tab_switch;
              }
            }).catch(err => {
              console.warn('Proctoring log tab switch error:', err);
            });
          }

          // Strict check: only auto-submit if the admin tab auto-submission switch is explicitly ON
          // Proctoring respects this switch; if switch is OFF, no auto-submission occurs even if proctoring is active.
          const isAutoSubmitOn = proctoringSettingRef.current?.auto_submit_on_tab_switch === true;
          if (updated >= 3 && isAutoSubmitOn) {
            autoSubmitExam(attemptRef.current?.id, null, updated, 'Security Lockdown: Exceeded maximum allowed tab switches (3/3).', 'security logs');
          }
          return updated;
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [examId]);

  // Helper to log explicit camera state / violation to backend & scorecard and sync authoritative count
  const logCameraStateEvent = (stateVal, isActiveBool, reasonText, snapshotDataUrl = '') => {
    const attId = attemptRef.current?.id || attempt?.id;
    api.post('/proctoring-monitor/log_camera_state/', {
      exam_id: parseInt(examId),
      attempt_id: attId,
      camera_state: stateVal,
      is_camera_active: isActiveBool,
      is_mic_active: isActiveBool,
      tab_switches: tabSwitchesRef.current || tabSwitches,
      details: reasonText,
      image_data: snapshotDataUrl,
    }).then(res => {
      if (typeof res?.camera_violation_count === 'number') {
        setCameraViolationCount(res.camera_violation_count);
      }
    }).catch(() => { });
  };

  // Live Webcam Stream Capture, Obstruction & Face-Visibility Monitor Effect
  useEffect(() => {
    if (loading || !attempt || !proctoringSetting.is_proctoring_enabled) return;

    let streamObj = null;
    let captureInterval = null;
    let visionInterval = null;
    let cancelled = false;

    const handleVisibilityOrBlockedAlert = (newState, reasonText) => {
      const prevState = cameraStatusRef.current;
      cameraStatusRef.current = newState;
      setCameraStatus(newState);

      if (newState === 'camera_blocked') {
        setCameraViolationNotice(
          'CAMERA OBSTRUCTION DETECTED: Your camera lens appears covered or blocked (e.g. masking tape, privacy shutter, or dark obstruction). Remove any obstruction immediately! This violation has been logged on your scorecard for your lecturer to consider while grading and may lead to loss of marks or disqualification.'
        );
      } else if (newState === 'face_not_visible') {
        setCameraViolationNotice(
          'NO FACE DETECTED / CANDIDATE NOT VISIBLE: Your face is not clearly visible in the webcam frame (camera turned away or out of view). Please face your camera directly immediately! Attempting an exam out of camera view is logged for lecturer grading consideration and may lead to penalty or disqualification.'
        );
      } else if (newState === 'camera_off') {
        setCameraViolationNotice(
          'PROCTORING VIOLATION — CAMERA OFF: Attempting this examination without camera or microphone access is a proctoring violation logged on your scorecard and may lead to disqualification or significant loss of marks as a penalty.'
        );
      } else {
        setCameraViolationNotice('');
      }

      // Only log on actual state transitions (prevents artificial periodic inflation of counts)
      if (newState !== 'camera_on' && prevState !== newState) {
        const evidenceImg = newState === 'camera_off' ? '' : captureSnapshotDataUrl(videoRef.current, canvasRef.current, 0.5);
        logCameraStateEvent(newState, newState !== 'camera_off', reasonText, evidenceImg);
        if (typeof showToastWarning === 'function') {
          showToastWarning(
            newState === 'camera_blocked'
              ? '⚠️ Camera Blocked/Covered Detected — Violation Logged!'
              : (newState === 'face_not_visible'
                ? '⚠️ No Face Detected — Please Face Your Camera!'
                : '⚠️ Camera Off — Proctoring Violation Logged!')
          );
        }
      } else if (newState === 'camera_on' && prevState !== 'camera_on' && prevState !== 'unknown') {
        logCameraStateEvent('camera_on', true, 'Candidate webcam active and face visibility restored.');
      }
    };

    async function startCamera() {
      // If user explicitly chose to continue without camera, run camera-off status heartbeat
      if (mediaPermissionsGranted && cameraStatusRef.current === 'camera_off') {
        setCameraActive(false);
        captureInterval = setInterval(() => {
          api.post('/proctoring-monitor/stream_snapshot/', {
            image_data: '',
            exam_id: parseInt(examId),
            attempt_id: attemptRef.current?.id || attempt?.id,
            tab_switches: tabSwitchesRef.current || tabSwitches,
            is_camera_active: false,
            is_mic_active: false,
            camera_state: 'camera_off',
            flag_reason: 'Camera/Mic Off Violation — Candidate continued examination without camera access.'
          }).then(res => {
            if (res?.active_warnings && res.active_warnings.length > 0) {
              setProctorWarning(res.active_warnings[0]);
            }
          }).catch(() => { });
        }, 15000);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: true }).catch(() =>
          navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } })
        );
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamObj = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraActive(true);
        if (cameraStatusRef.current !== 'camera_on') {
          cameraStatusRef.current = 'camera_on';
          setCameraStatus('camera_on');
          setCameraViolationNotice('');
          logCameraStateEvent('camera_on', true, 'Candidate webcam connected and monitoring active.');
        }

        // Listen for user revoking/stopping camera mid-exam
        stream.getVideoTracks().forEach(track => {
          track.onended = () => {
            setCameraActive(false);
            handleVisibilityOrBlockedAlert('camera_off', 'Candidate camera stream was disconnected or turned off mid-examination.');
          };
          track.onmute = () => {
            handleVisibilityOrBlockedAlert('camera_off', 'Candidate camera stream was muted or blocked at hardware/OS level.');
          };
        });

        // 3-second real-time camera obstruction & face-visibility analyzer
        visionInterval = setInterval(async () => {
          if (!videoRef.current || !analysisCanvasRef.current) return;
          const result = await analyzeWebcamFrame(videoRef.current, analysisCanvasRef.current);
          if (result.status === 'camera_off') {
            setCameraActive(false);
            handleVisibilityOrBlockedAlert('camera_off', result.reason);
          } else if (result.status === 'camera_blocked') {
            consecutiveViolationRef.current.blocked += 1;
            consecutiveViolationRef.current.faceAway = 0;
            consecutiveViolationRef.current.clear = 0;
            if (consecutiveViolationRef.current.blocked >= 3) {
              handleVisibilityOrBlockedAlert('camera_blocked', result.reason);
            }
          } else if (result.status === 'face_not_visible') {
            consecutiveViolationRef.current.faceAway += 1;
            consecutiveViolationRef.current.blocked = 0;
            consecutiveViolationRef.current.clear = 0;
            if (consecutiveViolationRef.current.faceAway >= 3) {
              handleVisibilityOrBlockedAlert('face_not_visible', result.reason);
            }
          } else {
            consecutiveViolationRef.current.blocked = 0;
            consecutiveViolationRef.current.faceAway = 0;
            consecutiveViolationRef.current.clear += 1;
            if (consecutiveViolationRef.current.clear >= 2 && cameraStatusRef.current !== 'camera_on') {
              handleVisibilityOrBlockedAlert('camera_on', result.reason);
            }
          }
        }, 3000);

        // 10-second live proctor snapshot stream
        captureInterval = setInterval(() => {
          if (videoRef.current && canvasRef.current) {
            const dataUrl = captureSnapshotDataUrl(videoRef.current, canvasRef.current, 0.5);
            const curState = cameraStatusRef.current || 'camera_on';
            const isCamLive = curState !== 'camera_off';
            const flagText = curState === 'camera_blocked'
              ? 'Camera Obstructed / Covered (Masking tape or privacy blocker detected)'
              : (curState === 'face_not_visible'
                ? 'Candidate Face Not Visible / Turned Away from Camera'
                : (curState === 'camera_off' ? 'Camera Off (Proctoring Violation)' : null));

            api.post('/proctoring-monitor/stream_snapshot/', {
              image_data: dataUrl,
              exam_id: parseInt(examId),
              attempt_id: attemptRef.current?.id || attempt?.id,
              tab_switches: tabSwitchesRef.current || tabSwitches,
              is_camera_active: isCamLive,
              is_mic_active: isCamLive,
              camera_state: curState,
              flag_reason: flagText
            }).then(res => {
              if (res?.active_warnings && res.active_warnings.length > 0) {
                const latest = res.active_warnings[0];
                setProctorWarning(latest);
              }
            }).catch(() => { });
          }
        }, 10000);
      } catch (err) {
        setCameraActive(false);
        if (mediaPermissionsGranted) {
          handleVisibilityOrBlockedAlert('camera_off', 'Camera/microphone permission denied or unavailable during examination.');
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (captureInterval) clearInterval(captureInterval);
      if (visionInterval) clearInterval(visionInterval);
      if (streamObj) {
        streamObj.getTracks().forEach(track => track.stop());
      }
    };
  }, [loading, attempt, proctoringSetting.is_proctoring_enabled, examId, mediaPermissionsGranted]);

  // Live Proctor Warning Real-Time Poller & Handler
  const handleAcknowledgeProctorWarning = async (warningId) => {
    try {
      await api.post('/proctoring-monitor/acknowledge_warning/', { message_id: warningId });
    } catch (e) {
      console.warn("Failed acknowledging warning:", e);
    }
    setProctorWarning(null);
  };

  useEffect(() => {
    if (loading || !attempt) return;
    const checkWarnings = async () => {
      try {
        const res = await api.get('/proctoring-monitor/active_warnings/');
        if (res?.active_warnings && res.active_warnings.length > 0) {
          const latest = res.active_warnings[0];
          setProctorWarning(latest);
        }
      } catch (err) {
        // silent
      }
    };
    checkWarnings();
    const interval = setInterval(checkWarnings, 5000);
    return () => clearInterval(interval);
  }, [loading, attempt]);

  // 1. Regular Timer countdown hook
  useEffect(() => {
    if (inGracePeriod || loading) return;

    if (timeLeft > 0) {
      timerRef.current = setInterval(() => {
        setTimeLeft(prev => {
          if (prev <= 1) {
            clearInterval(timerRef.current);
            // Transition into 3-minute network grace period!
            setInGracePeriod(true);
            setGraceTimeLeft(180);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else if (timeLeft <= 0 && attempt && !autoSubmittedRef.current && !loading && !inGracePeriod) {
      setInGracePeriod(true);
      setGraceTimeLeft(180);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timeLeft, attempt, loading, inGracePeriod]);

  // 2. 3-Minute Network Grace Period Countdown
  useEffect(() => {
    if (!inGracePeriod || autoSubmittedRef.current || loading) return;

    const graceTimer = setInterval(() => {
      setGraceTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(graceTimer);
          autoSubmitExam(null, null, tabSwitchesRef.current, 'Exam Duration Timeout (3-Minute Network Grace Period Expired): Auto-submitted with accurate student progress.', 'system');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(graceTimer);
  }, [inGracePeriod, loading]);

  async function loadExamAttempt() {
    try {
      setLoading(true);
      // Fetch exam details, start attempt, proctoring setting, and official Kampala server time
      const [examData, attemptData, qData, procData, serverTime] = await Promise.all([
        api.get(`/exams/${examId}/`),
        api.post(`/exams/${examId}/start_attempt/`),
        api.get(`/exams/${examId}/questions/`),
        api.get('/proctoring-settings/').catch(() => ({ is_proctoring_enabled: true })),
        api.get('/server-time/').catch(() => null)
      ]);

      if (serverTime?.iso_timestamp) {
        const sNow = new Date(serverTime.iso_timestamp).getTime();
        const cNow = Date.now();
        const diff = sNow - cNow;
        setClockSkewMs(diff);
        if (Math.abs(diff) > 120000) { // > 2 minutes drift
          setShowSkewWarning(true);
        }
      }

      setExam(examData);
      const safeProc = procData || { is_proctoring_enabled: true, auto_submit_on_tab_switch: true };
      setProctoringSetting(safeProc);
      proctoringSettingRef.current = safeProc;
      if (!safeProc.is_proctoring_enabled) {
        setMediaPermissionsGranted(true);
      }

      if (attemptData.completed_at) {
        router.push(`/dashboard/exams/${examId}/results`);
        return;
      }
      setAttempt(attemptData);
      setQuestions(qData || []);
      const existingCamViolations = attemptData?.proctoring_summary?.total_camera_violations ?? attemptData?.camera_violation_count ?? 0;
      setCameraViolationCount(Number(existingCamViolations) || 0);

      // Restore answers by merging backend attempt answers and local draft backup
      let loadedAnswers = { ...(attemptData.answers || {}) };
      try {
        const draftKey = `ciu_exam_draft_${examId}_${user?.id}`;
        const localDraft = localStorage.getItem(draftKey);
        if (localDraft) {
          const parsed = JSON.parse(localDraft);
          if (parsed && typeof parsed === 'object') {
            loadedAnswers = { ...loadedAnswers, ...parsed };
          }
        }
      } catch (_) { }
      setAnswers(loadedAnswers);

      // Immediately sync merged progress to backend so resumed session is immediately secure
      if (attemptData?.id && Object.keys(loadedAnswers).length > 0) {
        api.post(`/attempts/${attemptData.id}/save-progress/`, {
          answers: loadedAnswers,
          tab_switches: attemptData.tab_switches_count || 0
        }).catch(() => { });
      }

      // Check for late start (> 1/3 of set duration)
      if (examData.scheduled_start) {
        const scheduledStartMs = new Date(examData.scheduled_start).getTime();
        const durationMs = (examData.duration_minutes || 60) * 60 * 1000;
        const oneThirdDurationMs = durationMs / 3;
        const nowEAT = Date.now() + (serverTime?.iso_timestamp ? (new Date(serverTime.iso_timestamp).getTime() - Date.now()) : 0);
        const delayFromStart = nowEAT - scheduledStartMs;
        if (delayFromStart > oneThirdDurationMs) {
          setShowLateStartWarning(true);
        }
      }

      // Calculate time remaining based on duration, start time, and hard due_date cutoff
      const now = Date.now() + (serverTime?.iso_timestamp ? (new Date(serverTime.iso_timestamp).getTime() - Date.now()) : 0);
      const startTime = new Date(attemptData.started_at || attemptData.start_time || now).getTime();
      const allottedEndTime = startTime + (examData.duration_minutes || 60) * 60 * 1000;
      const dueTimestamp = examData.due_date ? new Date(examData.due_date).getTime() : null;
      const effectiveEndTime = dueTimestamp ? Math.min(allottedEndTime, dueTimestamp) : allottedEndTime;
      const remainingSeconds = Math.floor((effectiveEndTime - now) / 1000);

      const GRACE_PERIOD_SECONDS = 180; // 3 minutes

      if (remainingSeconds <= -GRACE_PERIOD_SECONDS) {
        setTimeLeft(0);
        setInGracePeriod(false);
        autoSubmitExam(attemptData.id, loadedAnswers, 0, 'Duration Timeout: Examination duration and 3-minute grace period expired.', 'system');
        return;
      } else if (remainingSeconds <= 0) {
        setTimeLeft(0);
        setInGracePeriod(true);
        setGraceTimeLeft(Math.max(1, GRACE_PERIOD_SECONDS + remainingSeconds));
      } else {
        setTimeLeft(remainingSeconds);
        setInGracePeriod(false);
      }

    } catch (err) {
      setErrorMsg(err.message || 'Failed to load exam paper.');
    } finally {
      setLoading(false);
    }
  }

  const selectOption = (qId, option) => {
    if (inGracePeriod) return; // Inputs locked during 3-minute grace period
    setAnswers(prev => ({
      ...prev,
      [qId]: option
    }));
  };

  const submitExam = () => {
    setShowSubmitModal(true);
    setConfirmCheckbox(false);
  };

  const autoSubmitExam = async (attId = null, currentAnswers = null, switches = null, reason = 'Duration Timeout: The allocated examination duration has expired.', explicitSubmissionType = null) => {
    if (autoSubmittedRef.current) return;
    const finalAttId = attId || attemptRef.current?.id || attempt?.id;
    if (!finalAttId) return; // Strict guard: no attempt launched = no auto-submission
    autoSubmittedRef.current = true;

    // Collect and merge all answers from local draft, refs, state, and arguments
    let mergedAnswers = {};
    try {
      const draftKey = `ciu_exam_draft_${examId}_${user?.id}`;
      const draftStr = localStorage.getItem(draftKey);
      if (draftStr) {
        const parsed = JSON.parse(draftStr);
        if (parsed && typeof parsed === 'object') mergedAnswers = { ...parsed };
      }
    } catch (_) { }
    if (answersRef.current && typeof answersRef.current === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answersRef.current };
    }
    if (answers && typeof answers === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answers };
    }
    if (currentAnswers && typeof currentAnswers === 'object') {
      mergedAnswers = { ...mergedAnswers, ...currentAnswers };
    }

    const finalSwitches = switches !== null ? switches : (tabSwitchesRef.current || tabSwitches);
    const finalType = explicitSubmissionType || (reason && (reason.toLowerCase().includes('security') || reason.toLowerCase().includes('tab switch') || reason.toLowerCase().includes('lockdown') || reason.toLowerCase().includes('blur')) ? 'security logs' : 'system');

    performSubmit(finalAttId, mergedAnswers, finalSwitches, reason, finalType, false);
  };

  const performSubmit = async (attId, answersPayload = null, switches = null, reason = null, explicitSubmissionType = null, isManualClick = false) => {
    // Merge answers across all possible sources to guarantee complete student progress
    let mergedAnswers = {};
    try {
      const draftKey = `ciu_exam_draft_${examId}_${user?.id}`;
      const draftStr = localStorage.getItem(draftKey);
      if (draftStr) {
        const parsed = JSON.parse(draftStr);
        if (parsed && typeof parsed === 'object') mergedAnswers = { ...parsed };
      }
    } catch (_) { }
    if (answersRef.current && typeof answersRef.current === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answersRef.current };
    }
    if (answers && typeof answers === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answers };
    }
    if (answersPayload && typeof answersPayload === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answersPayload };
    }

    try {
      const draftKey = `ciu_exam_draft_${examId}_${user?.id}`;
      localStorage.setItem(draftKey, JSON.stringify(mergedAnswers));
    } catch (_) { }

    try {
      setLoading(true);
      setErrorMsg('');
      setSubmissionFailed(false);
      setSuccessMsg('✅ Exam paper submitted successfully! Redirecting to results...');

      let subType = explicitSubmissionType;
      if (isManualClick) {
        subType = 'manual';
      } else if (!subType || subType === 'manual') {
        // Under no circumstances can an automated submit be labeled manual!
        if (reason && (reason.toLowerCase().includes('security') || reason.toLowerCase().includes('tab switch') || reason.toLowerCase().includes('lockdown') || reason.toLowerCase().includes('blur'))) {
          subType = 'security logs';
        } else {
          subType = 'system';
        }
      }

      const finalSwitches = switches !== null ? switches : (tabSwitchesRef.current || tabSwitches);
      const nowIso = new Date().toISOString();
      await api.post(`/attempts/${attId}/submit/`, {
        answers: mergedAnswers,
        tab_switches: finalSwitches,
        auto_submitted_reason: isManualClick ? null : reason,
        late_submission_reason: lateReason,
        submission_type: subType,
        is_manual_click: isManualClick,
        start_time: attempt?.started_at || attempt?.start_time || null,
        submission_time: nowIso
      });

      try {
        localStorage.removeItem(`ciu_exam_draft_${examId}_${user?.id}`);
      } catch (_) { }

      showToastSuccess('Exam paper submitted successfully! Redirecting to results...', 'Submission Complete');
      setTimeout(() => {
        router.push(`/dashboard/exams/${examId}/results?attemptId=${attId}`);
      }, 700);
    } catch (err) {
      console.error('Submit exam error:', err);
      setLoading(false);
      setSuccessMsg('');
      setSubmissionFailed(true);
      autoSubmittedRef.current = false; // Allow retry!
      const errTxt = err.message || '⚠️ Network interruption during submission. Your answers are safely backed up in local browser memory. Please check your connection and click "Retry Submission".';
      setErrorMsg(errTxt);
      showToastError(errTxt, 'Submission Error');
    }
  };

  const formatTime = (secs) => {
    const mins = Math.floor(secs / 60);
    const s = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  if (loading) {
    return <AssessmentRunnerSkeleton />;
  }

  if (errorMsg) {
    const isClearanceBlock = errorMsg.toLowerCase().includes('clearance') || errorMsg.toLowerCase().includes('tuition');
    return (
      <div className="max-w-xl mx-auto py-12 px-4 space-y-4">
        <AlertBanner
          type="critical"
          title={isClearanceBlock ? "Tuition Clearance Requirement" : "Examination Access Blocked"}
          message={errorMsg}
          action={
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                onClick={() => router.push('/dashboard/exams')}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                ← Return to Examinations
              </button>
              {isClearanceBlock && (
                <button
                  onClick={() => router.push('/dashboard/reports')}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  View Clearance Ledger
                </button>
              )}
            </div>
          }
        />
      </div>
    );
  }

  const handleRequestMediaPermissions = async () => {
    setRequestingMedia(true);
    setMediaError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: true });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      cameraStatusRef.current = 'camera_on';
      setCameraStatus('camera_on');
      setCameraViolationNotice('');
      setCameraActive(true);
      setMediaPermissionsGranted(true);
      logCameraStateEvent('camera_on', true, 'Candidate granted camera and microphone access.');
    } catch (err) {
      console.warn('Camera/microphone access denied or unavailable:', err);
      setMediaError('Camera & Microphone Access Denied: Live proctoring is enabled for this final examination. Continuing without camera/microphone access is a proctoring violation that is logged on your scorecard and may lead to disqualification or significant loss of marks. Click the camera/lock icon in your browser address bar to allow access, then retry.');
    } finally {
      setRequestingMedia(false);
    }
  };

  const handleContinueWithoutCamera = () => {
    cameraStatusRef.current = 'camera_off';
    setCameraStatus('camera_off');
    setCameraActive(false);
    setCameraViolationNotice(
      'PROCTORING VIOLATION — CAMERA & MICROPHONE OFF: Continuing this examination without camera or microphone access is a formal proctoring violation. Your camera-off state is logged and attached to your scorecard for lecturers and administrators to consider while grading and may lead to disqualification or significant loss of marks as a penalty.'
    );
    setMediaPermissionsGranted(true);
    logCameraStateEvent(
      'camera_off',
      false,
      'Candidate explicitly chose to continue examination without camera or microphone access (proctoring violation warning acknowledged).'
    );
  };

  if (questions.length === 0) {
    return (
      <div className="p-6 bg-white rounded-xl border border-slate-100 text-center text-slate-500 text-sm font-medium">
        This exam paper has no questions yet. Please inform the lecturer.
      </div>
    );
  }

  const currentQ = questions[currentIdx];
  const isLast = currentIdx === questions.length - 1;
  const attemptedCount = questions.filter(q => isQuestionAttempted(q.id, answers)).length;
  const unattemptedCount = Math.max(0, questions.length - attemptedCount);

  return (
    <div className="space-y-6 max-w-5xl mx-auto animate-fade-in relative">

      {/* Pre-Launch Proctoring & Media Permissions Modal */}
      {proctoringSetting.is_proctoring_enabled && !mediaPermissionsGranted && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 space-y-5 shadow-2xl border border-slate-200 animate-slide-up text-center">
            <div className="w-16 h-16 bg-red-100 rounded-2xl flex items-center justify-center mx-auto text-red-600 text-3xl font-black shadow-inner">
              📷
            </div>
            <div className="space-y-2">
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-100 text-red-800 border border-red-200">
                Live Proctoring Required
              </span>
              <h3 className="text-lg font-black text-slate-900">
                Grant Camera &amp; Microphone Access
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Clarke International University examination regulations require active continuous webcam and audio monitoring during this final examination. Please allow access to proceed.
              </p>
            </div>

            {mediaError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-left text-xs text-red-800 font-medium">
                {mediaError}
              </div>
            )}

            <div className="p-3.5 bg-red-50 border-2 border-red-300 rounded-2xl text-left text-xs text-red-900 space-y-1">
              <p className="font-black uppercase tracking-wide text-[11px] text-red-800 flex items-center gap-1.5">
                <span>🚨</span>
                <span>Important Proctoring Penalty &amp; Disqualification Warning</span>
              </p>
              <p className="leading-relaxed font-medium">
                Attempting an examination or test without camera or microphone access, covering/blocking the camera lens (e.g. with tape or a privacy cover), or turning the camera away from your face is a <strong>formal proctoring violation</strong>. Your camera state is logged and attached to your official scorecard for lecturers and administrators to review while grading and <strong>may lead to disqualification or significant loss of marks as a penalty</strong>.
              </p>
            </div>

            <div className="pt-2 space-y-3">
              <button
                type="button"
                onClick={handleRequestMediaPermissions}
                disabled={requestingMedia}
                className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-xs uppercase tracking-wider rounded-xl shadow-md transition cursor-pointer disabled:opacity-50"
              >
                {requestingMedia ? 'Verifying Devices...' : '📷 🎙️ Allow Camera & Microphone Access (Recommended)'}
              </button>
              <button
                type="button"
                onClick={handleContinueWithoutCamera}
                className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs uppercase tracking-wider rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <span>⚠️ Continue Without Camera/Mic (Logged Violation — Risk of Penalty/Disqualification)</span>
              </button>
              <p className="text-[10px] text-slate-500">
                Your session will not auto-submit due to camera state; however, every camera-off, obstruction, or face-away event is permanently attached to your scorecard for grading review.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Live Proctoring Banner */}
      {proctoringSetting.is_proctoring_enabled && (
        <div className="bg-red-950 text-white p-3 rounded-2xl border border-red-800 shadow-md flex items-center justify-between text-xs animate-pulse">
          <div className="flex items-center space-x-2">
            <span className="w-3 h-3 rounded-full bg-red-500 animate-ping"></span>
            <span className="font-bold">🔴 LIVE AI & WEBCAM PROCTORING ACTIVE</span>
            <span className="hidden md:inline text-red-300">| Monitored by Lecturers, Faculty Secretaries &amp; System Admins</span>
          </div>
          <span className={`px-2.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
            cameraStatus === 'camera_blocked' || cameraStatus === 'face_not_visible' || !cameraActive
              ? 'bg-red-600 text-white border-red-400'
              : 'bg-emerald-900 text-emerald-200 border-emerald-700'
          }`}>
            {cameraStatus === 'camera_blocked'
              ? '🚫 Camera Blocked (Violation)'
              : cameraStatus === 'face_not_visible'
                ? '👤 Face Not Visible (Violation)'
                : cameraActive
                  ? 'Camera Connected 🟢'
                  : '⚠️ Camera Off (Violation Logged)'}
          </span>
        </div>
      )}

      {/* Active Camera Off / Camera Blocked / Face-Not-Visible Proctoring Violation Warning Banner */}
      {proctoringSetting.is_proctoring_enabled && (!cameraActive || cameraStatus === 'camera_blocked' || cameraStatus === 'face_not_visible') && (
        <div className="bg-red-50 border-2 border-red-500 text-red-950 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-md animate-fade-in font-medium">
          <div className="flex items-start space-x-2.5">
            <span className="text-2xl shrink-0">
              {cameraStatus === 'camera_blocked' ? '🚫' : cameraStatus === 'face_not_visible' ? '👤' : '🚨'}
            </span>
            <div className="space-y-1">
              <p className="font-black uppercase tracking-wide text-red-800 text-[11px]">
                {cameraStatus === 'camera_blocked'
                  ? 'PROCTORING VIOLATION: CAMERA OBSTRUCTED / COVERED DETECTED'
                  : cameraStatus === 'face_not_visible'
                    ? 'PROCTORING VIOLATION: CANDIDATE FACE NOT VISIBLE IN CAMERA'
                    : 'PROCTORING VIOLATION: ATTEMPTING WITHOUT CAMERA / MICROPHONE ACCESS'}
              </p>
              <p className="leading-relaxed">
                {cameraViolationNotice || 'Attempting this examination without visible webcam access is a formal proctoring violation logged on your scorecard for lecturers and administrators to consider while grading, and may lead to disqualification or significant loss of marks as a penalty.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!cameraActive && (
              <button
                type="button"
                onClick={handleRequestMediaPermissions}
                disabled={requestingMedia}
                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[10px] font-black uppercase shadow-xs cursor-pointer"
              >
                📷 Enable Camera
              </button>
            )}
            <span className="px-2.5 py-1 bg-red-200 border border-red-400 text-red-950 rounded-lg text-[10px] font-black uppercase">
              Logged ({cameraViolationCount})
            </span>
          </div>
        </div>
      )}

      {/* Floating Proctor Webcam Box */}
      {proctoringSetting.is_proctoring_enabled && (
        <div className={`fixed bottom-4 right-4 z-40 w-40 h-28 bg-slate-900 border-2 rounded-2xl overflow-hidden shadow-2xl flex items-center justify-center ${
          cameraStatus === 'camera_blocked' || cameraStatus === 'face_not_visible' || !cameraActive
            ? 'border-red-500 ring-4 ring-red-500/30'
            : 'border-emerald-500'
        }`}>
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          <canvas ref={analysisCanvasRef} className="hidden" />
          <div className="absolute top-1 left-1 px-1.5 py-0.5 bg-black/80 text-white text-[9px] font-bold rounded flex items-center space-x-1">
            <span className="w-1.5 h-1.5 bg-red-500 rounded-full animate-ping"></span>
            <span>PROCTOR</span>
          </div>
        </div>
      )}

      {/* Offline Connectivity Warning */}
      {isOffline && (
        <div className="bg-red-600 text-white p-3.5 rounded-2xl flex items-center justify-between text-xs font-bold animate-pulse shadow-md">
          <div className="flex items-center space-x-2">
            <span className="text-base">📡</span>
            <span>OFFLINE WARNING: Internet connection lost. All your answers are safely cached locally in your browser. Do not reload or close this tab. Reconnect to submit.</span>
          </div>
          <span className="bg-black/30 px-2 py-0.5 rounded text-[10px]">Saved to Local Draft</span>
        </div>
      )}

      {/* Clock Skew Warning */}
      {showSkewWarning && (
        <div className="bg-amber-500 text-slate-950 p-3 rounded-2xl flex items-center justify-between text-xs font-bold shadow-md animate-fade-in">
          <div className="flex items-center space-x-2">
            <span className="text-base">⏰</span>
            <span>
              DEVICE CLOCK DRIFT: Your computer clock differs from Ugandan Official Time (Kampala EAT UTC+3) by ~{Math.round(Math.abs(clockSkewMs) / 60000)} min. Assessment timing is locked to official university server time.
            </span>
          </div>
          <button onClick={() => setShowSkewWarning(false)} className="px-2 py-0.5 bg-black/20 hover:bg-black/30 rounded text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* 3-Minute Network Grace Period Active Banner */}
      {inGracePeriod && (
        <div className="bg-amber-50 border-2 border-amber-500 text-amber-950 p-4 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg animate-pulse">
          <div className="flex items-center space-x-3">
            <span className="text-3xl">⏳</span>
            <div>
              <p className="font-extrabold text-sm uppercase text-amber-950">
                Regular Examination Duration Ended · 3-Minute Network Grace Period Active
              </p>
              <p className="text-xs text-amber-800 font-medium">
                Questions are locked. Please submit your answers now. The system will automatically record and finalize all your answered progress in <span className="font-mono font-extrabold text-red-600 text-sm">{formatTime(graceTimeLeft)}</span>.
              </p>
            </div>
          </div>
          <button
            onClick={() => performSubmit(attempt?.id, answers, tabSwitches, null, 'manual', true)}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-md transition-all shrink-0 cursor-pointer"
          >
            ⚡ Submit Paper Now ({formatTime(graceTimeLeft)})
          </button>
        </div>
      )}

      {/* Submission Failure / Retry Banner */}
      {submissionFailed && (
        <div className="bg-red-50 border-2 border-red-500 text-red-950 p-4 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center space-x-3">
            <span className="text-2xl">⚠️</span>
            <div>
              <p className="font-bold text-xs text-red-900">{errorMsg}</p>
              <p className="text-[11px] text-red-700">All your answers are safely preserved in browser local storage. Click below to retry submission now.</p>
            </div>
          </div>
          <button
            onClick={() => performSubmit(attempt?.id, answers, tabSwitches, null, 'manual', true)}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl shadow transition-all shrink-0 cursor-pointer"
          >
            🔄 Retry Submission Now
          </button>
        </div>
      )}

      {/* Live Proctor Message / Warning Overlay */}
      {proctorWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fade-in">
          <div className={`w-full max-w-lg bg-white rounded-3xl shadow-2xl border-4 ${
            proctorWarning.action_type === 'terminate' ? 'border-red-600' : 'border-amber-500'
          } p-6 sm:p-8 space-y-5 animate-slide-up`}>
            <div className="flex items-center space-x-3">
              <span className="text-3xl">{proctorWarning.action_type === 'terminate' ? '🛑' : '⚠️'}</span>
              <div>
                <h3 className={`text-base font-black uppercase tracking-wide ${
                  proctorWarning.action_type === 'terminate' ? 'text-red-700' : 'text-amber-800'
                }`}>
                  {proctorWarning.action_type === 'terminate' ? 'Session Terminated by Proctor' : 'Live Proctor Message / Warning'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  Issued by: <span className="font-semibold text-slate-700">{proctorWarning.issued_by_username || 'Proctor Monitor'}</span>
                </p>
              </div>
            </div>

            <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-slate-800 text-sm font-medium leading-relaxed whitespace-pre-wrap">
              {proctorWarning.message}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => handleAcknowledgeProctorWarning(proctorWarning.id)}
                className="px-5 py-2.5 bg-brand-light text-white font-bold text-xs rounded-xl shadow hover:bg-brand-medium transition-all cursor-pointer"
              >
                I Understand & Acknowledge
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Security Warning Modal banner */}
      {showSecurityWarning && (
        <div className="p-4 bg-red-100 border-l-4 border-red-600 rounded-xl text-red-800 text-xs font-semibold flex items-center justify-between animate-pulse">
          <div className="flex items-center space-x-2">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-red-700 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>
              SECURITY WARNING: Tab switching or page blur detected! Tab changes recorded: <strong className="text-sm">{tabSwitches}</strong>
              {proctoringSetting?.auto_submit_on_tab_switch !== false
                ? ' / 3. Switching tabs 3 times will trigger automatic exam submission.'
                : '. Tab switches are strictly audited in real-time proctoring security logs.'}
            </span>
          </div>
          <button onClick={() => setShowSecurityWarning(false)} className="text-red-700 hover:text-red-950 font-bold px-2 py-1 hover:bg-red-200 rounded">
            Acknowledge
          </button>
        </div>
      )}

      {/* Late Start Warning Alert (1/3 duration exceeded) */}
      {showLateStartWarning && (
        <div className="p-4 bg-amber-50 border-2 border-amber-400 rounded-2xl flex items-center justify-between text-amber-900 text-xs shadow-sm animate-fade-in">
          <div className="flex items-center space-x-3">
            <span className="text-2xl">⚠️</span>
            <div>
              <p className="font-extrabold text-amber-950 uppercase tracking-wide">Late Assessment Entry Warning</p>
              <p className="text-[11px] text-amber-800 leading-relaxed font-medium">
                You entered this examination after more than one-third (1/3) of the scheduled duration had passed. Duration is strictly enforced to the dot and will auto-submit when the countdown expires.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowLateStartWarning(false)}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-xs transition-all shrink-0 ml-3 cursor-pointer"
          >
            Acknowledge
          </button>
        </div>
      )}

      {/* Top Banner: Timer and title */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-bold bg-brand-light/10 text-brand-light border border-brand-light/10 px-2 py-0.5 rounded uppercase">
            Active Exam Assessment
          </span>
          <h2 className="text-lg font-bold text-slate-800 mt-1">{exam.title} ({exam.course_code})</h2>
          <p className="text-xs text-slate-500 font-medium">Logged Student: <span className="font-semibold text-slate-700">{user.username}</span></p>
        </div>

        {/* Kampala EAT Clock & Timer Box */}
        <div className="flex flex-wrap items-center gap-3 self-start md:self-center">
          <div className="hidden sm:flex items-center space-x-1.5 px-3 py-2.5 bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 rounded-xl text-xs font-mono font-bold shadow-sm">
            <span>🇺🇬 Kampala EAT:</span>
            <span>{serverTimeEAT || '00:00:00'}</span>
          </div>

          <div className={`flex items-center space-x-3 px-5 py-3 rounded-xl shadow-md border ${inGracePeriod ? 'bg-amber-600 text-white border-amber-300 animate-pulse' : (isLate ? 'bg-amber-950 text-white border-amber-600/40' : 'bg-brand-dark text-white border-white/5')}`}>
            <svg xmlns="http://www.w3.org/2000/svg" className={`w-5 h-5 ${inGracePeriod ? 'text-white animate-spin' : (isLate ? 'text-amber-400 animate-bounce' : 'text-brand-emerald animate-pulse-slow')}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <span className="text-[9px] text-white/70 block font-bold uppercase tracking-wider">
                {inGracePeriod ? '⏳ Grace Period' : (isLate ? '⚠️ Overtime (Late Window)' : 'Time Remaining')}
              </span>
              <span className={`font-mono text-lg font-extrabold tracking-wider ${inGracePeriod ? 'text-white' : (isLate ? 'text-amber-300' : '')}`}>
                {inGracePeriod ? formatTime(graceTimeLeft) : (isLate ? (dueRemainingSeconds !== null ? `Due: ${formatTime(dueRemainingSeconds)}` : 'OVERTIME') : formatTime(timeLeft))}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Late Submission Notice Banner */}
      {isLate && (
        <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-2xl flex items-center space-x-3 text-amber-900 text-xs font-semibold shadow-sm animate-fade-in">
          <span className="text-2xl">⚠️</span>
          <div>
            <p className="font-extrabold text-amber-950 uppercase tracking-wide">Late Submission Mode Active</p>
            <p className="text-[11px] text-amber-800 leading-relaxed">
              The standard duration or scheduled stop time has expired. You may still complete and submit your paper before the hard due date{exam?.due_date ? ` (${new Date(exam.due_date).toLocaleString()})` : ''}. A comment explaining the reason for late submission is required.
            </p>
          </div>
        </div>
      )}

      {/* Candidate General Instructions Banner */}
      {exam?.instructions && (
        <div className="bg-slate-900 text-white rounded-2xl p-4 border border-slate-800 shadow-sm space-y-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">
            📋 Official Examination Instructions to Candidates
          </span>
          <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
            {exam.instructions}
          </p>
        </div>
      )}

      {/* Section Header Banner (Section A / B / C) */}
      {(() => {
        const curSecCode = (currentQ.section || 'A').toUpperCase();
        const secCfg = Array.isArray(exam?.sections_config)
          ? exam.sections_config.find(s => (s.code || '').toUpperCase() === curSecCode)
          : null;
        return (
          <div className="bg-emerald-950 text-white px-5 py-3 rounded-2xl border border-emerald-800 flex flex-wrap items-center justify-between gap-2 shadow-xs">
            <div>
              <span className="text-xs font-black uppercase tracking-wider text-emerald-300">
                {secCfg?.title || `SECTION ${curSecCode}`}
              </span>
              {secCfg?.instructions && (
                <p className="text-[11px] text-slate-200 mt-0.5">{secCfg.instructions}</p>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {['A', 'B', 'C', 'D'].map(secCode => {
                const firstIdx = questions.findIndex(q => (q.section || 'A').toUpperCase() === secCode);
                if (firstIdx === -1) return null;
                const isActiveSec = curSecCode === secCode;
                return (
                  <button
                    key={secCode}
                    type="button"
                    onClick={() => setCurrentIdx(firstIdx)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase transition cursor-pointer ${isActiveSec
                        ? 'bg-emerald-500 text-slate-950 shadow-xs'
                        : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                  >
                    Sec {secCode}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Main wizard grid */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">

        {/* Left Side: Active Question Panel */}
        <div className="lg:col-span-3 space-y-6">
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-100 min-h-[300px] flex flex-col justify-between">

            {/* Question Text & Rich Attachments */}
            <div className="space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-slate-400 font-semibold border-b border-slate-100 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[10px] font-black uppercase">
                    Section {currentQ.section || 'A'}
                  </span>
                  <span>
                    Question {currentQ.question_number || currentIdx + 1} ({currentIdx + 1} of {questions.length})
                  </span>
                  {(() => {
                    const qType = currentQ.question_type || 'mcq';
                    const badgeMap = {
                      mcq: { label: '🔘 Multiple Choice (MCQ)', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
                      structured: { label: '✍️ Structured / Essay', cls: 'bg-purple-100 text-purple-900 border-purple-200' },
                      calculation: { label: '🧮 Calculation & Formula', cls: 'bg-blue-100 text-blue-900 border-blue-200' },
                      tabular: { label: '📊 Tabular / Schedule', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
                      fill_blank: { label: '🔤 Fill-in-Blank / Matching', cls: 'bg-teal-100 text-teal-900 border-teal-200' }
                    };
                    const b = badgeMap[qType] || badgeMap.structured;
                    return (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${b.cls}`}>
                        {b.label}
                      </span>
                    );
                  })()}
                </div>
                <span className="font-bold text-slate-700">Value: {currentQ.points ?? 1} {Number(currentQ.points ?? 1) === 1 ? 'Mark' : 'Marks'}</span>
              </div>

              <h3 className="text-base font-bold text-slate-880 leading-relaxed whitespace-pre-wrap">
                {currentQ.question_text}
              </h3>

              {/* Formula / Given Parameters Reference Box */}
              {currentQ.formula_data && (
                <div className="p-3.5 bg-blue-50/90 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                  <span className="text-[10px] font-sans font-extrabold uppercase text-blue-800 block mb-1">
                    🧮 Formula / Given Parameters &amp; Constants:
                  </span>
                  {currentQ.formula_data}
                </div>
              )}

              {/* Uploaded Question Diagram / Image with Lightbox Zoom */}
              {currentQ.image_data && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-center space-y-2 group">
                  <div
                    className="relative inline-block cursor-pointer"
                    onClick={() => setLightboxImage({ src: currentQ.image_data, caption: currentQ.image_caption || 'Question diagram' })}
                    title="Click to expand diagram in high-resolution lightbox"
                  >
                    <img
                      src={currentQ.image_data}
                      alt={currentQ.image_caption || 'Question diagram'}
                      className="max-h-80 mx-auto rounded-xl object-contain border border-slate-200 bg-white p-1 hover:brightness-95 transition"
                    />
                    <div className="absolute bottom-2 right-2 px-2.5 py-1 bg-black/75 hover:bg-black/90 text-white text-[10px] font-extrabold rounded-lg backdrop-blur-xs flex items-center gap-1 shadow-md">
                      🔍 Click to Enlarge Diagram
                    </div>
                  </div>
                  {currentQ.image_caption && (
                    <p className="text-xs font-bold text-slate-600 italic">{currentQ.image_caption}</p>
                  )}
                </div>
              )}

              {/* Question Tabular Data / Schedule (Structured or Markdown) */}
              <QuestionTableViewer
                tableData={currentQ.table_data}
                rawText={currentQ.question_text}
                title={currentQ.table_data?.title || (currentQ.question_type === 'tabular' ? 'Question Tabular Schedule' : null)}
              />

              {/* Sub-parts Breakdown (a, b, c...) */}
              {Array.isArray(currentQ.sub_parts) && currentQ.sub_parts.length > 0 && (
                <div className="space-y-2 pl-3.5 border-l-2 border-purple-400">
                  <span className="text-[10px] font-black uppercase tracking-wider text-purple-800 block">
                    Question Sub-Parts Breakdown:
                  </span>
                  {currentQ.sub_parts.map((sp, spIdx) => (
                    <div key={spIdx} className="flex items-start justify-between gap-3 bg-purple-50/40 p-2.5 rounded-xl border border-purple-200/80 text-xs">
                      <div>
                        <strong className="text-purple-950 mr-1.5">{sp.label || `(${String.fromCharCode(97 + spIdx)})`}</strong>
                        <span className="text-slate-800 font-medium">{sp.text}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-extrabold text-[10px] shrink-0">
                        {sp.marks} {Number(sp.marks) === 1 ? 'mark' : 'marks'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {currentQ.guidelines && (
                <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-xl text-purple-950 text-xs">
                  <span className="font-extrabold uppercase text-[10px] block text-purple-800 tracking-wider">Answer Guidelines &amp; Instructions:</span>
                  <p className="mt-0.5 text-[11px] leading-relaxed">{currentQ.guidelines}</p>
                </div>
              )}

              {/* Answers Input: Written / Calculation / Tabular vs MCQ options */}
              {currentQ.question_type !== 'mcq' ? (() => {
                const rawAns = answers[currentQ.id];
                const currentAnswerText = (typeof rawAns === 'object' && rawAns !== null)
                  ? (rawAns.text ?? '')
                  : (typeof rawAns === 'string' ? rawAns : '');
                const currentAnswerGraph = (typeof rawAns === 'object' && rawAns !== null)
                  ? (rawAns.graph_image ?? null)
                  : (answers[`${currentQ.id}_graph`] ?? null);
                const currentAnswerTable = (typeof rawAns === 'object' && rawAns !== null)
                  ? (rawAns.table_data ?? null)
                  : null;

                const handleUpdateText = (val) => {
                  selectOption(currentQ.id, {
                    text: val,
                    graph_image: currentAnswerGraph,
                    table_data: currentAnswerTable
                  });
                };

                const handleSaveGraph = (graphDataUrl) => {
                  const updated = {
                    text: currentAnswerText,
                    graph_image: graphDataUrl,
                    table_data: currentAnswerTable
                  };
                  selectOption(currentQ.id, updated);
                  setAnswers(prev => ({
                    ...prev,
                    [currentQ.id]: updated,
                    [`${currentQ.id}_graph`]: graphDataUrl
                  }));
                  setShowGraphCanvas(false);
                  showToastSuccess('Graph drawing attached to question response!');
                };

                const handleRemoveGraph = () => {
                  const updated = {
                    text: currentAnswerText,
                    table_data: currentAnswerTable
                  };
                  selectOption(currentQ.id, updated);
                  setAnswers(prev => {
                    const next = { ...prev };
                    delete next[`${currentQ.id}_graph`];
                    next[currentQ.id] = updated;
                    return next;
                  });
                  showToastSuccess('Graph removed from response.');
                };

                const handleAttachTable = () => {
                  // Keep candidate written answer clean without markdown pipe lines in the text field
                  const cleanText = (currentAnswerText || '')
                    .split('\n')
                    .filter(line => !line.trim().startsWith('|'))
                    .join('\n')
                    .trim();

                  const updated = {
                    text: cleanText,
                    graph_image: currentAnswerGraph,
                    table_data: {
                      headers: [...studentTableGrid.headers],
                      rows: studentTableGrid.rows.map(r => [...r])
                    }
                  };
                  selectOption(currentQ.id, updated);
                  setAnswers(prev => ({
                    ...prev,
                    [currentQ.id]: updated
                  }));
                  setShowStudentTablePad(false);
                  showToastSuccess('Table successfully attached to your answer!');
                };

                const handleRemoveTable = () => {
                  const updated = {
                    text: currentAnswerText,
                    graph_image: currentAnswerGraph,
                    table_data: null
                  };
                  selectOption(currentQ.id, updated);
                  setAnswers(prev => ({
                    ...prev,
                    [currentQ.id]: updated
                  }));
                  showToastSuccess('Attached table removed from response.');
                };

                const handleInsertSteps = (stepsText) => {
                  const updated = currentAnswerText ? `${currentAnswerText}\n${stepsText}` : stepsText;
                  handleUpdateText(updated);
                  showToastSuccess('Calculation steps inserted into response!');
                };

                const isCalculationEnabled = Boolean(
                  currentQ.question_type === 'calculation' ||
                  currentQ.allow_student_calculation ||
                  currentQ.formula_data
                );

                const isGraphEnabled = Boolean(
                  currentQ.allow_student_graph ||
                  currentQ.question_type === 'calculation' ||
                  currentQ.question_type === 'structured' ||
                  ['plot', 'graph', 'scatter', 'curve', 'normal', 'draw'].some(k => (currentQ.question_text || '').toLowerCase().includes(k))
                );

                return (
                  <div className="space-y-3 pt-2">
                    {/* Helper Toolbar: Sub-parts, Calculations, Graph Canvas, Table Builder */}
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {Array.isArray(currentQ.sub_parts) && currentQ.sub_parts.length > 0 && (
                          <button
                            type="button"
                            disabled={inGracePeriod}
                            onClick={() => {
                              const template = currentQ.sub_parts
                                .map((sp, idx) => `${sp.label || `(${String.fromCharCode(97 + idx)})`} `)
                                .join('\n\n');
                              handleUpdateText(currentAnswerText ? `${currentAnswerText}\n\n${template}` : template);
                            }}
                            className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-900 rounded-lg text-[10.5px] font-extrabold border border-purple-300 cursor-pointer"
                          >
                            ➕ Sub-Parts (a, b, c)
                          </button>
                        )}

                        {isCalculationEnabled && (
                          <button
                            type="button"
                            disabled={inGracePeriod}
                            onClick={() => setShowCalcPad(prev => !prev)}
                            className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border transition cursor-pointer ${
                              showCalcPad
                                ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                                : 'bg-blue-100 hover:bg-blue-200 text-blue-950 border-blue-300'
                            }`}
                          >
                            🧮 {showCalcPad ? 'Hide Auto-Calc Pad' : 'Open Auto-Calculation Pad'}
                          </button>
                        )}

                        {isGraphEnabled && (
                          <button
                            type="button"
                            disabled={inGracePeriod}
                            onClick={() => setShowGraphCanvas(prev => !prev)}
                            className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border transition cursor-pointer ${
                              showGraphCanvas
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                                : 'bg-indigo-100 hover:bg-indigo-200 text-indigo-950 border-indigo-300'
                            }`}
                          >
                            📈 {showGraphCanvas ? 'Close Graph Canvas' : (currentAnswerGraph ? 'Edit Plotted Graph' : 'Draw / Plot Graph')}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={inGracePeriod}
                          onClick={() => {
                            if (!showStudentTablePad && currentAnswerTable && Array.isArray(currentAnswerTable.headers) && currentAnswerTable.headers.length > 0) {
                              setStudentTableGrid({
                                headers: [...currentAnswerTable.headers],
                                rows: (currentAnswerTable.rows || []).map(r => [...r])
                              });
                            } else if (!showStudentTablePad && currentQ.table_data && Array.isArray(currentQ.table_data.headers) && currentQ.table_data.headers.length > 0) {
                              setStudentTableGrid({
                                headers: [...currentQ.table_data.headers],
                                rows: (currentQ.table_data.rows || []).map(r => [...r])
                              });
                            }
                            setShowStudentTablePad(prev => !prev);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border cursor-pointer transition ${
                            showStudentTablePad
                              ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                              : (currentAnswerTable ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-400 ring-1 ring-amber-400' : 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-300')
                          }`}
                        >
                          📊 {showStudentTablePad ? 'Close Table Builder' : (currentAnswerTable ? 'Edit Attached Table' : 'Build & Attach Table')}
                        </button>
                      </div>

                      <span className="text-[11px] font-bold text-slate-500">
                        {currentAnswerText.trim() ? `${currentAnswerText.trim().split(/\s+/).filter(Boolean).length} words` : 'Empty response'}
                        {currentAnswerGraph && (
                          <span className="ml-1.5 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black border border-emerald-300">
                            ✓ Graph Attached
                          </span>
                        )}
                        {currentAnswerTable && (
                          <span className="ml-1.5 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-black border border-amber-300">
                            ✓ Table Attached
                          </span>
                        )}
                      </span>
                    </div>

                    {/* Auto-Calculation Pad Component */}
                    {showCalcPad && (
                      <StudentCalculationPad
                        onInsertSteps={handleInsertSteps}
                        disabled={inGracePeriod}
                      />
                    )}

                    {/* Student Graph Canvas Drawing Tool */}
                    {showGraphCanvas && (
                      <StudentGraphCanvas
                        initialImage={currentAnswerGraph}
                        onSaveGraph={handleSaveGraph}
                        onCancel={() => setShowGraphCanvas(false)}
                        disabled={inGracePeriod}
                        title={`Draw & Plot Graph for Question ${currentQ.question_number || currentIdx + 1}`}
                      />
                    )}

                    {/* Attached Graph Preview Card */}
                    {!showGraphCanvas && currentAnswerGraph && (
                      <div className="p-3.5 bg-gradient-to-r from-sky-50 to-blue-50/50 border border-sky-300 rounded-2xl space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <span className="text-lg">📈</span>
                            <div>
                              <span className="text-xs font-black text-sky-950 uppercase tracking-wide">
                                Candidate Attached Graph / Curve
                              </span>
                              <span className="text-[10.5px] text-sky-700 block">
                                This plot will be submitted to CIU exam storage and evaluated by examiners.
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={inGracePeriod}
                              onClick={() => setShowGraphCanvas(true)}
                              className="px-2.5 py-1 bg-white hover:bg-sky-100 text-sky-900 border border-sky-300 rounded-lg text-[10.5px] font-bold cursor-pointer"
                            >
                              ✏️ Edit Graph
                            </button>
                            <button
                              type="button"
                              disabled={inGracePeriod}
                              onClick={handleRemoveGraph}
                              className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-[10.5px] font-bold cursor-pointer"
                            >
                              🗑️ Remove
                            </button>
                          </div>
                        </div>
                        <div
                          className="text-center group relative cursor-pointer inline-block"
                          onClick={() => setLightboxImage({ src: currentAnswerGraph, caption: `Candidate Plotted Graph for Question ${currentQ.question_number || currentIdx + 1}` })}
                        >
                          <img
                            src={currentAnswerGraph}
                            alt="Candidate Plotted Graph"
                            className="max-h-56 mx-auto rounded-xl border border-sky-200 bg-white p-1 hover:brightness-95 transition shadow-sm"
                          />
                          <div className="absolute bottom-2 right-2 px-2 py-0.5 bg-black/75 text-white text-[9px] font-bold rounded flex items-center gap-1">
                            🔍 Click to Enlarge
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Attached Table Preview Card */}
                    {!showStudentTablePad && currentAnswerTable && Array.isArray(currentAnswerTable.headers) && currentAnswerTable.headers.length > 0 && (
                      <div className="p-3.5 bg-gradient-to-r from-amber-50 to-orange-50/50 border border-amber-300 rounded-2xl space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <span className="text-lg">📊</span>
                            <div>
                              <span className="text-xs font-black text-amber-950 uppercase tracking-wide">
                                Candidate Attached Table / Schedule
                              </span>
                              <span className="text-[10.5px] text-amber-700 block">
                                This structured table has been attached to your answer submission.
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={inGracePeriod}
                              onClick={() => {
                                setStudentTableGrid({
                                  headers: [...currentAnswerTable.headers],
                                  rows: (currentAnswerTable.rows || []).map(r => [...r])
                                });
                                setShowStudentTablePad(true);
                              }}
                              className="px-2.5 py-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-[10.5px] font-bold cursor-pointer"
                            >
                              ✏️ Edit Table
                            </button>
                            <button
                              type="button"
                              disabled={inGracePeriod}
                              onClick={handleRemoveTable}
                              className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-[10.5px] font-bold cursor-pointer"
                            >
                              🗑️ Remove Table
                            </button>
                          </div>
                        </div>
                        <div className="overflow-x-auto bg-white rounded-xl border border-amber-200 p-1">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-amber-100/80 border-b border-amber-200">
                                {currentAnswerTable.headers.map((h, hi) => (
                                  <th key={hi} className="p-2 border-r border-amber-200 font-bold text-amber-950">{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(currentAnswerTable.rows || []).map((row, ri) => (
                                <tr key={ri} className="border-b border-slate-100 hover:bg-amber-50/30">
                                  {row.map((cell, ci) => (
                                    <td key={ci} className="p-2 border-r border-slate-100 text-slate-800 font-medium">{cell || '-'}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Interactive Student Table Builder Pad */}
                    {showStudentTablePad && (
                      <div className="p-3.5 bg-amber-50/70 border border-amber-300 rounded-2xl space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold text-amber-950 uppercase">
                            📊 Interactive Student Schedule / Table Builder
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setStudentTableGrid(prev => ({
                                  headers: [...prev.headers, `Col ${prev.headers.length + 1}`],
                                  rows: prev.rows.map(r => [...r, ''])
                                }));
                              }}
                              className="px-2 py-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold cursor-pointer"
                            >
                              + Column
                            </button>
                            {studentTableGrid.headers.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStudentTableGrid(prev => ({
                                    headers: prev.headers.slice(0, -1),
                                    rows: prev.rows.map(r => r.slice(0, -1))
                                  }));
                                }}
                                className="px-2 py-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold cursor-pointer"
                              >
                                - Column
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setStudentTableGrid(prev => ({
                                  ...prev,
                                  rows: [...prev.rows, Array(prev.headers.length).fill('')]
                                }));
                              }}
                              className="px-2 py-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold cursor-pointer"
                            >
                              + Row
                            </button>
                            {studentTableGrid.rows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStudentTableGrid(prev => ({
                                    ...prev,
                                    rows: prev.rows.slice(0, -1)
                                  }));
                                }}
                                className="px-2 py-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold cursor-pointer"
                              >
                                - Row
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleAttachTable}
                              className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10.5px] font-extrabold shadow-xs cursor-pointer flex items-center gap-1"
                            >
                              <span>✓</span>
                              <span>Attach Table to Answer</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowStudentTablePad(false)}
                              className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded text-[10px] font-bold cursor-pointer"
                            >
                              Close
                            </button>
                          </div>
                        </div>

                        <div className="overflow-x-auto bg-white rounded-xl border border-amber-200">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-amber-100/70 border-b border-amber-200">
                                {studentTableGrid.headers.map((h, hi) => (
                                  <th key={hi} className="p-1.5 border-r border-amber-200">
                                    <input
                                      type="text"
                                      value={h}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setStudentTableGrid(prev => {
                                          const nextH = [...prev.headers];
                                          nextH[hi] = val;
                                          return { ...prev, headers: nextH };
                                        });
                                      }}
                                      className="w-full px-2 py-1 bg-white border border-amber-300 rounded font-extrabold text-slate-800 text-xs"
                                    />
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {studentTableGrid.rows.map((row, ri) => (
                                <tr key={ri} className="border-b border-slate-100">
                                  {row.map((cell, ci) => (
                                    <td key={ci} className="p-1.5 border-r border-slate-100">
                                      <input
                                        type="text"
                                        value={cell}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setStudentTableGrid(prev => {
                                            const nextR = prev.rows.map(r => [...r]);
                                            nextR[ri][ci] = val;
                                            return { ...prev, rows: nextR };
                                          });
                                        }}
                                        placeholder="Value..."
                                        className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded text-slate-800 text-xs"
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <textarea
                      disabled={inGracePeriod}
                      value={currentAnswerText}
                      onChange={(e) => handleUpdateText(e.target.value)}
                      placeholder={
                        currentQ.question_type === 'calculation'
                          ? 'Show all your step-by-step mathematical workings, formulas used, substitutions, and final answer with units...'
                          : currentQ.question_type === 'tabular'
                            ? 'Complete your tabular schedule or type your structured explanation below...'
                            : 'Type your comprehensive structured answer here as required by the lecturer...'
                      }
                      rows={9}
                      className="w-full px-4 py-3 bg-white border border-slate-300 rounded-2xl text-xs sm:text-sm font-mono sm:font-sans font-normal text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-light focus:border-transparent leading-relaxed resize-y placeholder:text-slate-400 custom-scrollbar"
                    />
                    <p className="text-[10px] text-slate-400 italic">Your response and graph drawings are continuously autosaved to CIU exam cloud storage.</p>
                  </div>
                );
              })() : (
                <div className="space-y-3 pt-2">
                  {[
                    { label: 'A', text: currentQ.option_a },
                    { label: 'B', text: currentQ.option_b },
                    { label: 'C', text: currentQ.option_c },
                    { label: 'D', text: currentQ.option_d },
                  ].map((opt) => {
                    const isSelected = answers[currentQ.id] === opt.label;
                    return (
                      <button
                        key={opt.label}
                        disabled={inGracePeriod}
                        onClick={() => selectOption(currentQ.id, opt.label)}
                        title={inGracePeriod ? 'Answers are locked during 3-minute grace period' : ''}
                        className={`w-full text-left px-5 py-3.5 rounded-xl border text-xs font-semibold transition-all flex items-center space-x-3 active:scale-[0.99] ${inGracePeriod ? 'cursor-not-allowed opacity-80 ' : ''}${isSelected ? 'bg-brand-light/5 border-brand-light text-brand-dark shadow-sm' : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'}`}
                      >
                        <span className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs border ${isSelected ? 'bg-brand-light text-white border-brand-light' : 'bg-white border-slate-300 text-slate-500'}`}>
                          {opt.label}
                        </span>
                        <span>{opt.text}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Navigation buttons */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-6 mt-6">
              <button
                onClick={() => setCurrentIdx(prev => Math.max(0, prev - 1))}
                disabled={currentIdx === 0}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-650 text-xs font-semibold rounded-lg transition-all disabled:opacity-30 disabled:pointer-events-none"
              >
                Previous
              </button>

              {isLast ? (
                <button
                  onClick={submitExam}
                  className="px-5 py-2 bg-brand-emerald text-brand-dark font-extrabold text-xs rounded-lg shadow hover:bg-brand-emerald/90 transition-all"
                >
                  Submit Assessment
                </button>
              ) : (
                <button
                  onClick={() => setCurrentIdx(prev => Math.min(questions.length - 1, prev + 1))}
                  className="px-5 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-semibold rounded-lg shadow transition-all"
                >
                  Next Question
                </button>
              )}
            </div>

          </div>
        </div>

        {/* Right Side: Questions Navigator Map */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-100 space-y-4">
            <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Assessment Map</h3>

            {/* Answered indicator block */}
            <div className="grid grid-cols-2 gap-2 text-[10px] border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-1.5 font-medium text-slate-500">
                <span className="w-2.5 h-2.5 bg-brand-light rounded-full"></span>
                <span>Answered</span>
              </div>
              <div className="flex items-center space-x-1.5 font-medium text-slate-500">
                <span className="w-2.5 h-2.5 bg-slate-200 rounded-full"></span>
                <span>Unanswered</span>
              </div>
            </div>

            {/* Jump circles grouped by Section */}
            <div className="space-y-3">
              {['A', 'B', 'C', 'D'].map(secCode => {
                const secItems = questions
                  .map((q, idx) => ({ q, idx }))
                  .filter(item => (item.q.section || 'A').toUpperCase() === secCode);
                if (secItems.length === 0) return null;
                return (
                  <div key={secCode} className="space-y-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
                      Section {secCode} ({secItems.length})
                    </span>
                    <div className="grid grid-cols-4 gap-2">
                      {secItems.map(({ q, idx }) => {
                        const isCurrent = idx === currentIdx;
                        const isAnswered = isQuestionAttempted(q.id, answers);
                        return (
                          <button
                            key={q.id}
                            onClick={() => setCurrentIdx(idx)}
                            title={`Section ${secCode} - Q${q.question_number || idx + 1}`}
                            className={`h-9 w-9 rounded-xl flex items-center justify-center font-bold text-xs transition-all border ${isCurrent ? 'ring-2 ring-brand-light border-brand-light' : ''} ${isAnswered ? 'bg-brand-light text-white border-brand-light' : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'}`}
                          >
                            {q.question_number || idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Quick stats details */}
            <div className="pt-2 border-t border-slate-100 flex justify-between text-[11px] font-medium text-slate-500">
              <span>Answered: <strong className="text-slate-700">{attemptedCount}</strong></span>
              <span>Unattempted: <strong className="text-slate-700">{unattemptedCount}</strong></span>
            </div>

            <button
              onClick={submitExam}
              className="w-full py-2.5 bg-red-650 hover:bg-red-700 text-white font-bold text-xs rounded-xl shadow transition-all active:scale-[0.98]"
            >
              Force Submit
            </button>
          </div>
        </div>

      </div>

      {/* Submit Confirmation Modal */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl border border-slate-100 space-y-6 relative animate-scale-up">
            <button
              onClick={() => setShowSubmitModal(false)}
              className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-650 rounded-lg"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>

            <div className="text-center space-y-2">
              <div className="mx-auto flex items-center justify-center w-12 h-12 rounded-full bg-brand-light/10 text-brand-light">
                <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h3 className="text-lg font-bold text-slate-800">Confirm Submission</h3>
              <p className="text-xs text-slate-500 font-medium">Please review your answer coverage before submitting for autograding.</p>
            </div>

            {/* Answer coverage breakdown */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-150 space-y-2.5 text-xs font-semibold text-slate-600">
              <div className="flex justify-between">
                <span>Total Assessment Questions:</span>
                <span className="text-slate-800 font-bold">{questions.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Attempted:</span>
                <span className="text-brand-medium font-bold">{attemptedCount}</span>
              </div>
              <div className="flex justify-between">
                <span>Unattempted / Skipped:</span>
                <span className={unattemptedCount > 0 ? 'text-red-650 font-bold' : 'text-slate-850 font-bold'}>
                  {unattemptedCount}
                </span>
              </div>

              {unattemptedCount > 0 && (
                <div className="mt-3 p-3 bg-red-50 border-l-4 border-red-500 rounded text-red-700 text-[11px] font-semibold leading-relaxed">
                  ⚠️ Caution: You have left {unattemptedCount} question(s) unattempted. Submit anyway?
                </div>
              )}
            </div>

            {/* Late Submission Comments */}
            {isLate && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl space-y-1.5 text-xs text-left">
                <label className="block text-amber-900 font-bold uppercase text-[10.5px]">
                  Comments on Late Submission <span className="text-red-650">*</span>
                </label>
                <textarea
                  rows={2}
                  value={lateReason}
                  onChange={(e) => setLateReason(e.target.value)}
                  placeholder="Provide brief explanation for late submission (e.g. system connectivity interruption, power outage)..."
                  className="w-full px-2.5 py-1.5 bg-white border border-amber-300 rounded-xl text-xs text-slate-800 resize-none font-medium focus:ring-1 focus:ring-amber-500"
                  required
                />
                {!lateReason.trim() && (
                  <p className="text-[10px] text-amber-700 italic">* Explanation comment is required prior to submitting late attempts.</p>
                )}
              </div>
            )}

            {/* Confirmation checkbox */}
            <label className="flex items-start space-x-2.5 text-slate-650 cursor-pointer select-none text-[11px] font-semibold leading-relaxed">
              <input
                type="checkbox"
                checked={confirmCheckbox}
                onChange={(e) => setConfirmCheckbox(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-brand-light focus:ring-brand-light"
              />
              <span>I confirm that I have verified my answers and wish to finalize and submit my exam. I understand this action cannot be undone.</span>
            </label>

            <div className="flex space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all"
              >
                Back to Exam
              </button>
              <button
                type="button"
                disabled={!confirmCheckbox || (isLate && !lateReason.trim())}
                onClick={() => {
                  setShowSubmitModal(false);
                  performSubmit(attempt.id, answers, tabSwitches, null, 'manual', true);
                }}
                className="flex-1 py-2.5 bg-brand-emerald disabled:opacity-50 disabled:pointer-events-none text-brand-dark text-xs font-extrabold rounded-xl transition-all shadow hover:bg-brand-emerald/90"
              >
                Confirm & Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Late Start Warning Modal (1/3 of set duration) */}
      {showLateStartWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm animate-fade-in p-4">
          <div className="bg-white rounded-2xl p-6 border-2 border-amber-400 shadow-2xl max-w-md w-full space-y-4">
            <div className="flex items-center space-x-3 text-amber-600">
              <span className="text-3xl">⚠️</span>
              <div>
                <h3 className="font-extrabold text-base text-slate-900">Late Assessment Entry Warning</h3>
                <span className="text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                  Entry past 1/3 of duration
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              You are starting this assessment after more than <strong>one-third (1/3)</strong> of the scheduled duration has passed.
            </p>

            <div className="bg-amber-50/70 p-3.5 rounded-xl border border-amber-200 text-xs text-amber-900 space-y-1.5 font-medium">
              <p>⏱️ <strong>Strict Duration Policy:</strong> The assessment timer is enforced strictly to the dot.</p>
              <p>⚡ <strong>Automatic Submission:</strong> All answered and in-progress questions will be automatically finalized and submitted as soon as the countdown timer reaches zero (00:00:00).</p>
            </div>

            <div className="flex items-center justify-end pt-2">
              <button
                onClick={() => setShowLateStartWarning(false)}
                className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer"
              >
                I Understand & Acknowledge — Proceed to Exam
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Diagram Lightbox Preview Modal */}
      <ImageLightboxModal
        isOpen={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        src={lightboxImage?.src}
        caption={lightboxImage?.caption}
      />

    </div>
  );
}
