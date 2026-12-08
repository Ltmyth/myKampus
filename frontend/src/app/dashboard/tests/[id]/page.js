'use client';

import { useState, useEffect, useRef, use } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { AssessmentRunnerSkeleton } from '@/components/PortalSkeletons';
import StudentGraphCanvas from '@/components/StudentGraphCanvas';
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

export default function TestRunnerPage({ params }) {
  const unwrappedParams = use(params);
  const testId = unwrappedParams.id;
  const { user } = useAuth();
  const router = useRouter();

  const [testObj, setTestObj] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [activeAttempt, setActiveAttempt] = useState(null);
  const [proctoringSetting, setProctoringSetting] = useState({ is_proctoring_enabled: true });
  const [mediaPermissionsGranted, setMediaPermissionsGranted] = useState(false);
  const [requestingMedia, setRequestingMedia] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [loading, setLoading] = useState(true);

  // Runner state
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [flagged, setFlagged] = useState({});
  const [tabSwitches, setTabSwitches] = useState(0);
  const [proctorWarning, setProctorWarning] = useState(null);
  const [timeLeftSeconds, setTimeLeftSeconds] = useState(0);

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

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showLateStartWarning, setShowLateStartWarning] = useState(false);
  const [securityNotice, setSecurityNotice] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');
  const [submitError, setSubmitError] = useState('');

  // Late submission tracking
  const [isLate, setIsLate] = useState(false);
  const [lateReason, setLateReason] = useState('');
  const [dueRemainingSeconds, setDueRemainingSeconds] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const autoSubmittedRef = useRef(false);
  const activeAttemptRef = useRef(null);
  const testObjRef = useRef(null);
  const tabSwitchesRef = useRef(0);
  const answersRef = useRef({});
  const proctoringSettingRef = useRef({ is_proctoring_enabled: true, auto_submit_on_tab_switch: true });

  // Webcam Proctoring Refs & States
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const analysisCanvasRef = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('unknown');
  const [cameraViolationNotice, setCameraViolationNotice] = useState('');
  const [cameraViolationCount, setCameraViolationCount] = useState(0);
  const cameraStatusRef = useRef('unknown');
  const consecutiveViolationRef = useRef({ blocked: 0, faceAway: 0, clear: 0 });
  const lastViolationLogTimeRef = useRef(0);

  // Student Interactive Table / Graph Helper State
  const [showStudentTablePad, setShowStudentTablePad] = useState(false);
  const [showGraphCanvas, setShowGraphCanvas] = useState(false);
  const [studentTableGrid, setStudentTableGrid] = useState({
    headers: ['Column 1', 'Column 2', 'Column 3'],
    rows: [['', '', ''], ['', '', '']]
  });
  const [lightboxImage, setLightboxImage] = useState(null);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    activeAttemptRef.current = activeAttempt;
  }, [activeAttempt]);

  useEffect(() => {
    testObjRef.current = testObj;
  }, [testObj]);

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
    const finalAttId = activeAttemptRef.current?.id || activeAttempt?.id;
    if (!finalAttId || autoSubmittedRef.current) return;
    const queued = [...pendingTelemetryRef.current, ...extraEvents];
    const currentAnswers = answersRef.current || {};
    if (Object.keys(currentAnswers).length === 0 && queued.length === 0) return;

    try {
      await api.post(`/test-attempts/${finalAttId}/save-progress/`, {
        answers: currentAnswers,
        tab_switches: tabSwitchesRef.current || tabSwitches,
        telemetry_events: queued,
      });
      pendingTelemetryRef.current = [];
      dirtyUnsavedRef.current = false;
    } catch (_) {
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
      try {
        if (testId && user?.id && answersRef.current) {
          localStorage.setItem(`ciu_test_draft_${testId}_${user.id}`, JSON.stringify({ answers: answersRef.current, flagged }));
        }
      } catch (_) { }
      pendingTelemetryRef.current.push({
        event_type: 'NETWORK_LOST',
        client_timestamp: new Date().toISOString(),
        answered_count: countAnswered(answersRef.current),
        details: 'Student browser lost network connectivity during active test; progress cached locally.',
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
  }, [testId, user?.id, activeAttempt?.id]);

  // Student Inactivity Monitor (Logs idle periods >= 120s and resumption accurately to backend)
  useEffect(() => {
    const INACTIVITY_THRESHOLD_MS = 120000;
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
          details: `Candidate resumed test activity after ${idleSecs}s of inactivity.`,
        }]);
      }
      lastActivityAtRef.current = nowMs;
    };

    const events = ['keydown', 'mousedown', 'pointerdown', 'scroll', 'input', 'change'];
    events.forEach((ev) => window.addEventListener(ev, markActive, { passive: true }));

    const idleCheckTimer = setInterval(() => {
      if (autoSubmittedRef.current || !(activeAttemptRef.current?.id || activeAttempt?.id)) return;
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
          details: `No student keyboard/mouse/scroll activity detected for ${idleSecs}s during active test.`,
        }]);
      } else if ((dirtyUnsavedRef.current || pendingTelemetryRef.current.length > 0) && navigator.onLine) {
        flushProgressAndTelemetry();
      }
    }, 15000);

    const handlePageHide = () => {
      try {
        if (testId && user?.id && answersRef.current && Object.keys(answersRef.current).length > 0) {
          localStorage.setItem(`ciu_test_draft_${testId}_${user.id}`, JSON.stringify({ answers: answersRef.current, flagged }));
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
  }, [testId, user?.id, activeAttempt?.id]);

  // LocalStorage Auto-Sync Backup on each answer update
  useEffect(() => {
    if (!testId || !user || !answers || Object.keys(answers).length === 0) return;
    dirtyUnsavedRef.current = true;
    try {
      const draftKey = `ciu_test_draft_${testId}_${user.id}`;
      localStorage.setItem(draftKey, JSON.stringify({ answers, flagged }));
    } catch (_) { }
  }, [answers, flagged, testId, user]);

  // Real-time debounced progress sync to backend database (non-blocking, with offline retry buffer)
  useEffect(() => {
    const finalAttId = activeAttemptRef.current?.id || activeAttempt?.id;
    if (!finalAttId || !answers || Object.keys(answers).length === 0) return;
    const saveTimer = setTimeout(() => {
      flushProgressAndTelemetry();
    }, 1800);
    return () => clearTimeout(saveTimer);
  }, [answers, activeAttempt?.id]);

  useEffect(() => {
    initTestRunner();
  }, [testId]);

  async function initTestRunner() {
    try {
      setLoading(true);
      // Fetch test details, questions, start attempt, proctoring, and official Kampala server time
      const [testData, qData, attemptData, procData, serverTime] = await Promise.all([
        api.get(`/tests/${testId}/`),
        api.get(`/tests/${testId}/questions/`),
        api.post(`/tests/${testId}/start_attempt/`),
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

      setTestObj(testData);
      setQuestions(qData || []);
      setActiveAttempt(attemptData);
      const existingCamViolations = attemptData?.proctoring_summary?.total_camera_violations ?? attemptData?.camera_violation_count ?? 0;
      setCameraViolationCount(Number(existingCamViolations) || 0);
      const safeProc = procData || { is_proctoring_enabled: true, auto_submit_on_tab_switch: true };
      setProctoringSetting(safeProc);
      proctoringSettingRef.current = safeProc;
      if (!safeProc.is_proctoring_enabled) {
        setMediaPermissionsGranted(true);
      }

      if (attemptData.completed_at) {
        router.push(`/dashboard/tests/${testId}/results?attemptId=${attemptData.id}`);
        return;
      }

      // Check for late start (> 1/3 of set duration)
      if (testData.scheduled_start) {
        const scheduledStartMs = new Date(testData.scheduled_start).getTime();
        const durationMs = (testData.duration_minutes || 30) * 60 * 1000;
        const oneThirdDurationMs = durationMs / 3;
        const nowEAT = Date.now() + (serverTime?.iso_timestamp ? (new Date(serverTime.iso_timestamp).getTime() - Date.now()) : 0);
        const delayFromStart = nowEAT - scheduledStartMs;
        if (delayFromStart > oneThirdDurationMs) {
          setShowLateStartWarning(true);
        }
      }

      // Restore answers by merging backend attempt answers and local draft backup
      let loadedAnswers = { ...(attemptData.answers || {}) };
      try {
        const draftKey = `ciu_test_draft_${testId}_${user.id}`;
        const savedDraft = localStorage.getItem(draftKey);
        if (savedDraft) {
          const parsed = JSON.parse(savedDraft);
          const draftAns = parsed.answers || parsed;
          if (draftAns && typeof draftAns === 'object') {
            loadedAnswers = { ...loadedAnswers, ...draftAns };
          }
          if (parsed.flagged) setFlagged(parsed.flagged);
        }
      } catch (e) { }
      setAnswers(loadedAnswers);

      // Immediately sync merged progress to backend so resumed test session is safely secured
      if (attemptData?.id && Object.keys(loadedAnswers).length > 0) {
        api.post(`/test-attempts/${attemptData.id}/save-progress/`, {
          answers: loadedAnswers,
          tab_switches: attemptData.tab_switches_count || 0
        }).catch(() => { });
      }

      // Calculate initial timer value (in seconds) synchronized with server time
      const now = Date.now() + (serverTime?.iso_timestamp ? (new Date(serverTime.iso_timestamp).getTime() - Date.now()) : 0);
      const startedAt = new Date(attemptData.started_at || attemptData.start_time || now).getTime();
      const allottedEndTime = startedAt + (testData.duration_minutes || 30) * 60 * 1000;
      const dueTimestamp = testData.due_date ? new Date(testData.due_date).getTime() : null;
      const effectiveEndTime = dueTimestamp ? Math.min(allottedEndTime, dueTimestamp) : allottedEndTime;
      const remainingSecs = Math.floor((effectiveEndTime - now) / 1000);

      const GRACE_PERIOD_SECONDS = 180; // 3 minutes

      if (remainingSecs <= -GRACE_PERIOD_SECONDS) {
        setTimeLeftSeconds(0);
        setInGracePeriod(false);
        handleAutoSubmit('Test Window Closed: Final Due Date & Grace Period Expired', null, 'system');
        return;
      } else if (remainingSecs <= 0) {
        setTimeLeftSeconds(0);
        setInGracePeriod(true);
        setGraceTimeLeft(Math.max(1, GRACE_PERIOD_SECONDS + remainingSecs));
      } else {
        setTimeLeftSeconds(remainingSecs);
        setInGracePeriod(false);
      }
    } catch (err) {
      setSecurityNotice(err.message || 'Unable to launch test session.');
    } finally {
      setLoading(false);
    }
  }

  // Helper to log explicit camera state / violation to backend & scorecard and sync authoritative count
  const logCameraStateEvent = (stateVal, isActiveBool, reasonText, snapshotDataUrl = '') => {
    const attId = activeAttemptRef.current?.id || activeAttempt?.id;
    api.post('/proctoring-monitor/log_camera_state/', {
      test_id: parseInt(testId),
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
    if (loading || !activeAttempt || !proctoringSetting.is_proctoring_enabled) return;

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
          'NO FACE DETECTED / CANDIDATE NOT VISIBLE: Your face is not clearly visible in the webcam frame (camera turned away or out of view). Please face your camera directly immediately! Attempting a test out of camera view is logged for lecturer grading consideration and may lead to penalty or disqualification.'
        );
      } else if (newState === 'camera_off') {
        setCameraViolationNotice(
          'PROCTORING VIOLATION — CAMERA OFF: Attempting this test without camera or microphone access is a proctoring violation logged on your scorecard and may lead to disqualification or significant loss of marks as a penalty.'
        );
      } else {
        setCameraViolationNotice('');
      }

      // Only log on actual state transitions (prevents artificial periodic inflation of counts)
      if (newState !== 'camera_on' && prevState !== newState) {
        const evidenceImg = newState === 'camera_off' ? '' : captureSnapshotDataUrl(videoRef.current, canvasRef.current, 0.5);
        logCameraStateEvent(newState, newState !== 'camera_off', reasonText, evidenceImg);
      } else if (newState === 'camera_on' && prevState !== 'camera_on' && prevState !== 'unknown') {
        logCameraStateEvent('camera_on', true, 'Candidate webcam active and face visibility restored.');
      }
    };

    async function startCamera() {
      if (mediaPermissionsGranted && cameraStatusRef.current === 'camera_off') {
        setCameraActive(false);
        captureInterval = setInterval(() => {
          api.post('/proctoring-monitor/stream_snapshot/', {
            image_data: '',
            test_id: parseInt(testId),
            attempt_id: activeAttemptRef.current?.id || activeAttempt?.id,
            tab_switches: tabSwitchesRef.current || tabSwitches,
            is_camera_active: false,
            is_mic_active: false,
            camera_state: 'camera_off',
            flag_reason: 'Camera/Mic Off Violation — Candidate continued test without camera access.'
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

        stream.getVideoTracks().forEach(track => {
          track.onended = () => {
            setCameraActive(false);
            handleVisibilityOrBlockedAlert('camera_off', 'Candidate camera stream was disconnected or turned off mid-test.');
          };
          track.onmute = () => {
            handleVisibilityOrBlockedAlert('camera_off', 'Candidate camera stream was muted or blocked at hardware/OS level.');
          };
        });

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
              test_id: parseInt(testId),
              attempt_id: activeAttemptRef.current?.id || activeAttempt?.id,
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
          handleVisibilityOrBlockedAlert('camera_off', 'Camera/microphone permission denied or unavailable during test.');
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
  }, [loading, activeAttempt, proctoringSetting.is_proctoring_enabled, testId, mediaPermissionsGranted]);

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
    if (loading || !activeAttempt) return;
    const checkWarnings = async () => {
      try {
        const res = await api.get('/proctoring-monitor/active_warnings/');
        if (res?.active_warnings && res.active_warnings.length > 0) {
          const latest = res.active_warnings[0];
          setProctorWarning(latest);
        }
      } catch (err) {
        // silent fail
      }
    };
    const warningInterval = setInterval(checkWarnings, 5000);
    return () => clearInterval(warningInterval);
  }, [loading, activeAttempt]);

  // 1. Regular Timer Countdown
  useEffect(() => {
    if (loading || !activeAttempt || inGracePeriod) return;

    if (timeLeftSeconds > 0) {
      const timerInterval = setInterval(() => {
        setTimeLeftSeconds((prev) => {
          if (prev <= 1) {
            clearInterval(timerInterval);
            // Transition into 3-minute network grace period!
            setInGracePeriod(true);
            setGraceTimeLeft(180);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timerInterval);
    } else if (timeLeftSeconds <= 0 && activeAttempt && !autoSubmittedRef.current && !inGracePeriod) {
      setInGracePeriod(true);
      setGraceTimeLeft(180);
    }
  }, [loading, activeAttempt, timeLeftSeconds, inGracePeriod]);

  // 2. 3-Minute Network Grace Period Countdown
  useEffect(() => {
    if (loading || !inGracePeriod || autoSubmittedRef.current) return;

    const graceTimer = setInterval(() => {
      setGraceTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(graceTimer);
          handleAutoSubmit('Test Duration Timeout (3-Minute Network Grace Period Expired): Auto-submitted with accurate student progress.', null, 'system');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(graceTimer);
  }, [loading, inGracePeriod]);

  // 3. Security Tab Switch & Focus Blur Monitoring with real-time audit logging
  useEffect(() => {
    if (loading || !activeAttempt) return;

    const handleVisibilityChange = () => {
      if (document.hidden && !autoSubmittedRef.current) {
        setTabSwitches((prevCount) => {
          const newCount = prevCount + 1;
          tabSwitchesRef.current = newCount;

          // Real-time security event logging to backend proctoring monitor
          if (activeAttemptRef.current?.id || testId) {
            api.post('/proctoring-monitor/log_tab_switch/', {
              test_id: parseInt(testId),
              attempt_id: activeAttemptRef.current?.id,
              tab_switches: newCount,
              title: testObjRef.current?.title || 'Test'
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
          if (newCount >= 3 && isAutoSubmitOn) {
            handleAutoSubmit('Security Lockdown: Exceeded maximum allowed tab switches (3/3).', null, 'security logs');
          } else {
            setSecurityNotice(`⚠️ Security Alert (${newCount} tab switch${newCount > 1 ? 'es' : ''} logged): Leaving test window is recorded in audit logs.`);
          }
          return newCount;
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [loading, activeAttempt, testId]);

  // 4. LocalStorage Auto-Sync Backup
  useEffect(() => {
    if (!testId || !user) return;
    const draftKey = `ciu_test_draft_${testId}_${user.id}`;
    localStorage.setItem(draftKey, JSON.stringify({ answers, flagged }));
  }, [answers, flagged, testId, user]);

  const handleSelectAnswer = (qId, optionVal) => {
    if (inGracePeriod) return; // Inputs locked during 3-minute grace period
    setAnswers((prev) => ({
      ...prev,
      [qId]: optionVal
    }));
  };

  const toggleFlagQuestion = (qId) => {
    setFlagged((prev) => ({
      ...prev,
      [qId]: !prev[qId]
    }));
  };

  const handleManualSubmit = async () => {
    setShowConfirmModal(false);
    await handleAutoSubmit(null, null, 'manual', true);
  };

  const handleAutoSubmit = async (reason = null, customLateReason = null, explicitSubmissionType = null, isManualClick = false) => {
    if (autoSubmittedRef.current) return;
    const finalAtt = activeAttemptRef.current || activeAttempt;
    if (!finalAtt || !finalAtt.id) return; // Strict guard: no attempt launched = no auto-submission
    autoSubmittedRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    setSubmitSuccess('');
    setSubmissionFailed(false);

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

    // Merge answers across all possible sources to guarantee complete student progress
    let mergedAnswers = {};
    try {
      const draftKey = `ciu_test_draft_${testId}_${user?.id}`;
      const draftStr = localStorage.getItem(draftKey);
      if (draftStr) {
        const parsed = JSON.parse(draftStr);
        const draftAns = parsed?.answers || parsed;
        if (draftAns && typeof draftAns === 'object') mergedAnswers = { ...draftAns };
      }
    } catch (_) { }
    if (answersRef.current && typeof answersRef.current === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answersRef.current };
    }
    if (answers && typeof answers === 'object') {
      mergedAnswers = { ...mergedAnswers, ...answers };
    }

    try {
      const draftKey = `ciu_test_draft_${testId}_${user?.id}`;
      localStorage.setItem(draftKey, JSON.stringify({ answers: mergedAnswers, flagged }));
    } catch (_) { }

    try {
      const nowIso = new Date().toISOString();
      await api.post(`/test-attempts/${finalAtt.id}/submit/`, {
        answers: mergedAnswers,
        tab_switches: tabSwitchesRef.current || tabSwitches,
        auto_submitted_reason: isManualClick ? null : reason,
        late_submission_reason: customLateReason || lateReason,
        submission_type: subType,
        is_manual_click: isManualClick,
        start_time: finalAtt?.started_at || finalAtt?.start_time || null,
        submission_time: nowIso
      });

      const draftKey = `ciu_test_draft_${testId}_${user.id}`;
      localStorage.removeItem(draftKey);

      setSubmitSuccess('✅ Test submitted successfully! Redirecting to your scorecard...');
      setTimeout(() => {
        router.push(`/dashboard/tests/${testId}/results?attemptId=${finalAtt.id}`);
      }, 700);
    } catch (err) {
      const msg = err.message || 'Test submission failed due to network interruption. Your answers are safely backed up locally. Click "Retry Submission" below.';
      setSubmitError(`⚠️ Submission Error: ${msg}`);
      setSecurityNotice(msg);
      setSubmissionFailed(true);
      autoSubmittedRef.current = false; // Allow retry!
      setSubmitting(false);
    }
  };

  const formatTime = (totalSecs) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  if (loading) {
    return <AssessmentRunnerSkeleton />;
  }

  if (securityNotice && !activeAttempt) {
    return (
      <div className="max-w-lg mx-auto py-20 animate-fade-in">
        <div className="bg-red-50 border-l-4 border-red-500 p-6 rounded-2xl shadow-sm space-y-4 text-center">
          <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mx-auto text-red-600 font-extrabold text-lg">
            🔒
          </div>
          <h3 className="font-bold text-red-900 text-lg">Assessment Security Lockout</h3>
          <p className="text-xs text-red-700 font-medium leading-relaxed">{securityNotice}</p>
          <button
            onClick={() => router.push('/dashboard/tests')}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl transition-all"
          >
            Return to Test Portal
          </button>
        </div>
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
      setMediaError('Camera & Microphone Access Denied: Live proctoring is enabled for this test. Continuing without camera/microphone access is a proctoring violation logged on your scorecard and may lead to disqualification or significant loss of marks. Click the camera/lock icon in your browser address bar to allow access, then retry.');
    } finally {
      setRequestingMedia(false);
    }
  };

  const handleContinueWithoutCamera = () => {
    cameraStatusRef.current = 'camera_off';
    setCameraStatus('camera_off');
    setCameraActive(false);
    setCameraViolationNotice(
      'PROCTORING VIOLATION — CAMERA & MICROPHONE OFF: Continuing this test without camera or microphone access is a formal proctoring violation. Your camera-off state is logged and attached to your scorecard for lecturers and administrators to consider while grading and may lead to disqualification or significant loss of marks as a penalty.'
    );
    setMediaPermissionsGranted(true);
    logCameraStateEvent(
      'camera_off',
      false,
      'Candidate explicitly chose to continue test without camera or microphone access (proctoring violation warning acknowledged).'
    );
  };

  const currentQuestion = questions[currentIndex];
  const rawCurrentAns = currentQuestion ? answers[currentQuestion.id] : null;
  let currentAnswerText = '';
  let currentAnswerGraph = null;
  let currentAnswerTable = null;

  if (typeof rawCurrentAns === 'string') {
    currentAnswerText = rawCurrentAns;
  } else if (rawCurrentAns && typeof rawCurrentAns === 'object') {
    currentAnswerText = rawCurrentAns.text || '';
    currentAnswerGraph = rawCurrentAns.graph_image || answers[`${currentQuestion?.id}_graph`] || null;
    currentAnswerTable = rawCurrentAns.table_data || null;
  }
  if (!currentAnswerGraph && currentQuestion && answers[`${currentQuestion.id}_graph`]) {
    currentAnswerGraph = answers[`${currentQuestion.id}_graph`];
  }

  const handleUpdateText = (newText) => {
    if (inGracePeriod || !currentQuestion) return;
    const updated = (currentAnswerGraph || currentAnswerTable) ? {
      text: newText,
      graph_image: currentAnswerGraph,
      table_data: currentAnswerTable
    } : newText;
    handleSelectAnswer(currentQuestion.id, updated);
  };

  const handleSaveGraph = (graphDataUrl) => {
    if (!currentQuestion) return;
    const updated = {
      text: currentAnswerText,
      graph_image: graphDataUrl,
      table_data: currentAnswerTable
    };
    handleSelectAnswer(currentQuestion.id, updated);
    setAnswers(prev => ({
      ...prev,
      [currentQuestion.id]: updated,
      [`${currentQuestion.id}_graph`]: graphDataUrl
    }));
    setShowGraphCanvas(false);
  };

  const handleRemoveGraph = () => {
    if (!currentQuestion) return;
    const updated = {
      text: currentAnswerText,
      graph_image: null,
      table_data: currentAnswerTable
    };
    handleSelectAnswer(currentQuestion.id, updated);
    setAnswers(prev => {
      const next = { ...prev };
      delete next[`${currentQuestion.id}_graph`];
      next[currentQuestion.id] = updated;
      return next;
    });
  };

  const handleAttachTable = () => {
    if (!currentQuestion) return;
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
    handleSelectAnswer(currentQuestion.id, updated);
    setAnswers(prev => ({
      ...prev,
      [currentQuestion.id]: updated
    }));
    setShowStudentTablePad(false);
  };

  const handleRemoveTable = () => {
    if (!currentQuestion) return;
    const updated = {
      text: currentAnswerText,
      graph_image: currentAnswerGraph,
      table_data: null
    };
    handleSelectAnswer(currentQuestion.id, updated);
    setAnswers(prev => ({
      ...prev,
      [currentQuestion.id]: updated
    }));
  };

  const answeredCount = questions.filter(q => isQuestionAttempted(q.id, answers)).length;
  const totalQuestions = questions.length || 0;
  const unattemptedCount = Math.max(0, totalQuestions - answeredCount);
  const progressPercent = totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0;

  return (
    <div className="space-y-6 animate-fade-in w-full relative pb-20">

      {/* Live Proctor Message / Warning Overlay */}
      {proctorWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fade-in">
          <div className={`w-full max-w-lg bg-white rounded-3xl shadow-2xl border-4 ${proctorWarning.action_type === 'terminate' ? 'border-red-600' : 'border-amber-500'
            } p-6 sm:p-8 space-y-5 animate-slide-up`}>
            <div className="flex items-center space-x-3">
              <span className="text-3xl">{proctorWarning.action_type === 'terminate' ? '🛑' : '⚠️'}</span>
              <div>
                <h3 className={`text-base font-black uppercase tracking-wide ${proctorWarning.action_type === 'terminate' ? 'text-red-700' : 'text-amber-800'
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
                Clarke International University assessment regulations require active continuous webcam and audio monitoring during this test. Please allow access to proceed.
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
                Attempting an exam or test without camera or microphone access, covering/blocking the camera lens (e.g. with tape or a privacy cover), or turning the camera away from your face is a <strong>formal proctoring violation</strong>. Your camera state is logged and attached to your official scorecard for lecturers and administrators to review while grading and <strong>may lead to disqualification or significant loss of marks as a penalty</strong>.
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

      {/* Live Proctoring Banner & Camera Feed Overlay */}
      {proctoringSetting.is_proctoring_enabled && (
        <div className="bg-red-950 text-white p-3 rounded-2xl border border-red-800 shadow-md flex items-center justify-between text-xs animate-pulse">
          <div className="flex items-center space-x-2">
            <span className="w-3 h-3 rounded-full bg-red-500 animate-ping"></span>
            <span className="font-bold">🔴 LIVE WEBCAM PROCTORING ACTIVE</span>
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
                {cameraViolationNotice || 'Attempting this test without visible webcam access is a formal proctoring violation logged on your scorecard for lecturers and administrators to consider while grading, and may lead to disqualification or significant loss of marks as a penalty.'}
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
                Regular Test Duration Ended · 3-Minute Network Grace Period Active
              </p>
              <p className="text-xs text-amber-800 font-medium">
                Questions are locked. Please submit your answers now. The system will automatically record and finalize all your answered progress in <span className="font-mono font-extrabold text-red-600 text-sm">{formatTime(graceTimeLeft)}</span>.
              </p>
            </div>
          </div>
          <button
            onClick={() => handleAutoSubmit(null, null, 'manual', true)}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-md transition-all shrink-0 cursor-pointer"
          >
            ⚡ Submit Test Now ({formatTime(graceTimeLeft)})
          </button>
        </div>
      )}

      {/* Submission Failure / Retry Banner */}
      {submissionFailed && (
        <div className="bg-red-50 border-2 border-red-500 text-red-950 p-4 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center space-x-3">
            <span className="text-2xl">⚠️</span>
            <div>
              <p className="font-bold text-xs text-red-900">{submitError}</p>
              <p className="text-[11px] text-red-700">All your answers are safely preserved in browser local storage. Click below to retry submission now.</p>
            </div>
          </div>
          <button
            onClick={() => handleAutoSubmit(null, null, 'manual', true)}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl shadow transition-all shrink-0 cursor-pointer"
          >
            🔄 Retry Submission Now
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
                You entered this test after more than one-third (1/3) of the scheduled duration had passed. Duration is strictly enforced to the dot and will auto-submit when the countdown expires.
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

      {/* Sticky Security Header Bar */}
      <div className="sticky top-0 z-30 bg-white border border-slate-200 p-4 rounded-2xl shadow-md flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-bold text-slate-850 text-base">{testObj?.title}</h2>
          <p className="text-xs text-slate-500 font-medium">Course: {testObj?.course_code} · Question {currentIndex + 1} of {totalQuestions}</p>
        </div>

        {/* Security Alerts & Timer */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden sm:flex items-center space-x-1.5 px-3 py-2 bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 rounded-xl text-xs font-mono font-bold shadow-sm">
            <span>🇺🇬 Kampala EAT:</span>
            <span>{serverTimeEAT || '00:00:00'}</span>
          </div>

          <div className={`px-3 py-1.5 rounded-xl flex items-center space-x-2 border ${inGracePeriod ? 'bg-amber-600 text-white border-amber-300 animate-pulse' : (isLate ? 'bg-amber-100 text-amber-900 border-amber-300 font-extrabold' : 'bg-red-50 text-red-700 border-red-100')}`}>
            <span className={`w-2 h-2 rounded-full ${inGracePeriod ? 'bg-white' : (isLate ? 'bg-amber-500' : 'bg-red-500')} animate-ping`}></span>
            <span className="font-mono font-bold text-sm">
              {inGracePeriod ? `Grace: ${formatTime(graceTimeLeft)}` : (isLate ? (dueRemainingSeconds !== null ? `Due: ${formatTime(dueRemainingSeconds)}` : 'OVERTIME') : formatTime(timeLeftSeconds))}
            </span>
          </div>

          <div className="text-right hidden sm:block">
            <span className="text-[10px] text-slate-400 font-bold block uppercase">Tab Switches</span>
            <span className={`text-xs font-extrabold ${tabSwitches > 0 ? 'text-red-600' : 'text-slate-700'}`}>
              {tabSwitches} / 3 Max
            </span>
          </div>

          <button
            onClick={() => setShowConfirmModal(true)}
            disabled={submitting}
            className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all"
          >
            {submitting ? 'Submitting...' : 'Finish & Submit Test'}
          </button>
        </div>
      </div>

      {/* Late Submission Notice Banner */}
      {isLate && (
        <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-2xl flex items-center space-x-3 text-amber-900 text-xs font-semibold shadow-sm animate-fade-in">
          <span className="text-2xl">⚠️</span>
          <div>
            <p className="font-extrabold text-amber-950 uppercase tracking-wide">Late Test Submission Window Active</p>
            <p className="text-[11px] text-amber-800 leading-relaxed">
              Standard test duration has ended. You may continue attempting and submit your responses before the final due date{testObj?.due_date ? ` (${new Date(testObj.due_date).toLocaleString()})` : ''}. A comment stating the reason for late submission is required upon submission.
            </p>
          </div>
        </div>
      )}

      {/* Progress Bar */}
      <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
        <div className="bg-brand-emerald h-1.5 transition-all duration-300" style={{ width: `${progressPercent}%` }}></div>
      </div>

      {/* Submission Success & Error Feedback Banners */}
      {submitSuccess && (
        <div className="p-4 bg-emerald-50 border-l-4 border-emerald-500 rounded-xl text-emerald-800 text-xs font-bold flex items-center justify-between shadow-sm animate-slide-up">
          <span>{submitSuccess}</span>
        </div>
      )}

      {submitError && (
        <div className="p-4 bg-red-50 border-l-4 border-red-500 rounded-xl text-red-800 text-xs font-bold flex items-center justify-between shadow-sm animate-slide-up">
          <span>{submitError}</span>
          <button onClick={() => setSubmitError('')} className="text-red-700 font-bold text-xs ml-2">Dismiss</button>
        </div>
      )}

      {/* Security Toast Notice */}
      {securityNotice && (
        <div className="p-3 bg-amber-50 border-l-4 border-amber-500 rounded text-amber-900 text-xs font-bold flex items-center justify-between">
          <span>{securityNotice}</span>
          <button onClick={() => setSecurityNotice('')} className="text-amber-700 font-bold text-xs ml-2">Dismiss</button>
        </div>
      )}

      {/* Main Runner Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* Left/Center: Active Question View */}
        <div className="lg:col-span-2 bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-6 min-h-[420px] flex flex-col justify-between">

          {currentQuestion ? (
            <div className="space-y-6">

              {/* Question Header & Flag Toggle */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="space-y-1">
                  <span className="text-[10px] font-extrabold text-brand-light uppercase tracking-wider bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
                    Question #{currentIndex + 1} ({currentQuestion.points} Point{currentQuestion.points > 1 ? 's' : ''})
                  </span>
                  <h3 className="font-bold text-slate-850 text-base leading-snug">{currentQuestion.question_text}</h3>
                </div>

                <button
                  onClick={() => toggleFlagQuestion(currentQuestion.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center space-x-1 shrink-0 ${flagged[currentQuestion.id] ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'}`}
                >
                  <span>{flagged[currentQuestion.id] ? '🚩 Flagged' : '🏳️ Flag for Review'}</span>
                </button>
              </div>

              {/* MCQ Options */}
              {currentQuestion.question_type === 'mcq' && (
                <div className="space-y-3">
                  {[
                    { key: 'A', val: currentQuestion.option_a },
                    { key: 'B', val: currentQuestion.option_b },
                    { key: 'C', val: currentQuestion.option_c },
                    { key: 'D', val: currentQuestion.option_d }
                  ].map((opt) => {
                    const isSelected = answers[currentQuestion.id] === opt.key;
                    return (
                      <button
                        key={opt.key}
                        disabled={inGracePeriod}
                        onClick={() => handleSelectAnswer(currentQuestion.id, opt.key)}
                        title={inGracePeriod ? 'Answers locked during 3-minute grace period' : ''}
                        className={`w-full p-4 rounded-xl border text-left text-xs font-medium transition-all flex items-center space-x-3 ${inGracePeriod ? 'cursor-not-allowed opacity-80 ' : ''}${isSelected ? 'bg-emerald-50 border-brand-emerald text-brand-dark shadow-sm ring-1 ring-brand-emerald' : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'}`}
                      >
                        <span className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs ${isSelected ? 'bg-brand-light text-white' : 'bg-slate-200 text-slate-600'}`}>
                          {opt.key}
                        </span>
                        <span className="flex-1 font-semibold">{opt.val}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* True / False Options */}
              {currentQuestion.question_type === 'tf' && (
                <div className="grid grid-cols-2 gap-4 pt-4">
                  {['True', 'False'].map((tfVal) => {
                    const isSelected = answers[currentQuestion.id] === tfVal;
                    return (
                      <button
                        key={tfVal}
                        disabled={inGracePeriod}
                        onClick={() => handleSelectAnswer(currentQuestion.id, tfVal)}
                        title={inGracePeriod ? 'Answers locked during 3-minute grace period' : ''}
                        className={`p-6 rounded-2xl border text-center font-bold text-sm transition-all ${inGracePeriod ? 'cursor-not-allowed opacity-80 ' : ''}${isSelected ? 'bg-emerald-50 border-brand-emerald text-brand-dark ring-2 ring-brand-emerald shadow-sm' : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'}`}
                      >
                        {tfVal}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Short / Written Answer Input with Graph & Table Tools */}
              {currentQuestion.question_type === 'short' && (
                <div className="pt-2 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <label className="block text-xs font-bold text-slate-700 uppercase">
                      Candidate Written Answer &amp; Explanations:
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={inGracePeriod}
                        onClick={() => setShowGraphCanvas(prev => !prev)}
                        className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border transition cursor-pointer ${showGraphCanvas
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                          : 'bg-indigo-100 hover:bg-indigo-200 text-indigo-950 border-indigo-300'
                          }`}
                      >
                        📈 {showGraphCanvas ? 'Close Graph Canvas' : (currentAnswerGraph ? 'Edit Plotted Graph' : 'Draw / Plot Graph')}
                      </button>

                      <button
                        type="button"
                        disabled={inGracePeriod}
                        onClick={() => {
                          if (!showStudentTablePad && currentAnswerTable && Array.isArray(currentAnswerTable.headers) && currentAnswerTable.headers.length > 0) {
                            setStudentTableGrid({
                              headers: [...currentAnswerTable.headers],
                              rows: (currentAnswerTable.rows || []).map(r => [...r])
                            });
                          }
                          setShowStudentTablePad(prev => !prev);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border cursor-pointer transition ${showStudentTablePad
                          ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                          : (currentAnswerTable ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-400 ring-1 ring-amber-400' : 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-300')
                          }`}
                      >
                        📊 {showStudentTablePad ? 'Close Table Builder' : (currentAnswerTable ? 'Edit Attached Table' : 'Build & Attach Table')}
                      </button>
                    </div>

                    <div className="text-[11px] font-bold text-slate-500 w-full flex items-center justify-between">
                      <span>{currentAnswerText.trim() ? `${currentAnswerText.trim().split(/\s+/).filter(Boolean).length} words` : 'Empty response'}</span>
                      <div className="flex items-center gap-1.5">
                        {currentAnswerGraph && (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black border border-emerald-300">
                            ✓ Graph Attached
                          </span>
                        )}
                        {currentAnswerTable && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-black border border-amber-300">
                            ✓ Table Attached
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <textarea
                    rows={4}
                    disabled={inGracePeriod}
                    value={currentAnswerText}
                    onChange={(e) => handleUpdateText(e.target.value)}
                    placeholder={inGracePeriod ? 'Locked during 3-minute grace period' : 'Type your answer, observations or solution steps here...'}
                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-brand-light disabled:opacity-80 disabled:cursor-not-allowed resize-y"
                  />

                  {/* Student Graph Canvas Drawing Tool */}
                  {showGraphCanvas && (
                    <StudentGraphCanvas
                      initialImage={currentAnswerGraph}
                      onSaveGraph={handleSaveGraph}
                      onCancel={() => setShowGraphCanvas(false)}
                      disabled={inGracePeriod}
                      title={`Draw & Plot Graph for Question #${currentIndex + 1}`}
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
                              This plot will be submitted and evaluated by your lecturer.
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
                        onClick={() => setLightboxImage({ src: currentAnswerGraph, caption: `Candidate Plotted Graph for Question #${currentIndex + 1}` })}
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
                                    className="w-full p-1 bg-amber-50/50 font-bold text-amber-950 border border-amber-200 rounded text-xs focus:ring-1 focus:ring-amber-500"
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
                                          const nextRows = prev.rows.map(r => [...r]);
                                          nextRows[ri][ci] = val;
                                          return { ...prev, rows: nextRows };
                                        });
                                      }}
                                      placeholder="Value..."
                                      className="w-full p-1 bg-slate-50 border border-slate-200 rounded text-xs focus:ring-1 focus:ring-amber-500"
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
                </div>
              )}

            </div>
          ) : (
            <p className="text-center text-slate-400 text-xs py-12">No questions available in this test paper.</p>
          )}

          {/* Navigation Controls */}
          <div className="flex items-center justify-between pt-6 border-t border-slate-100">
            <button
              onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
              disabled={currentIndex === 0}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl disabled:opacity-40 transition-all"
            >
              ← Previous Question
            </button>

            <span className="text-xs font-semibold text-slate-500">
              {currentIndex + 1} of {totalQuestions}
            </span>

            <button
              onClick={() => setCurrentIndex((prev) => Math.min(totalQuestions - 1, prev + 1))}
              disabled={currentIndex === totalQuestions - 1}
              className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white font-bold text-xs rounded-xl disabled:opacity-40 transition-all"
            >
              Next Question →
            </button>
          </div>

        </div>

        {/* Right Side: Question Drawer Navigator */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4 h-fit">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">Question Navigator</h3>

          <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isAnswered = isQuestionAttempted(q.id, answers);
              const isCurrent = idx === currentIndex;
              const isFlagged = Boolean(flagged[q.id]);

              let stateClass = 'bg-slate-100 text-slate-600 border-slate-200';
              if (isFlagged) {
                stateClass = 'bg-amber-100 text-amber-900 border-amber-300 font-extrabold';
              } else if (isAnswered) {
                stateClass = 'bg-emerald-100 text-emerald-800 border-emerald-300 font-bold';
              }

              return (
                <button
                  key={q.id}
                  onClick={() => setCurrentIndex(idx)}
                  className={`p-2.5 rounded-xl text-xs font-bold border transition-all relative ${stateClass} ${isCurrent ? 'ring-2 ring-brand-light ring-offset-1' : ''}`}
                >
                  {idx + 1}
                  {isFlagged && <span className="absolute -top-1 -right-1 text-[8px]">🚩</span>}
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-100 text-[11px] text-slate-500 space-y-1.5">
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-300"></span>
              <span>Answered ({answeredCount})</span>
            </div>
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded bg-amber-100 border border-amber-300"></span>
              <span>Flagged for Review ({Object.values(flagged).filter(Boolean).length})</span>
            </div>
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded bg-slate-100 border border-slate-200"></span>
              <span>Unanswered ({unattemptedCount})</span>
            </div>
          </div>
        </div>

      </div>

      {/* Confirmation Submit Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm animate-fade-in p-4">
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-2xl max-w-md w-full space-y-4">
            <h3 className="font-bold text-base text-slate-850">Confirm Test Submission</h3>
            <p className="text-xs text-slate-600">Are you sure you want to finish and submit your test?</p>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs space-y-1">
              <p>Total Questions: <span className="font-bold">{totalQuestions}</span></p>
              <p>Answered / Attempted: <span className="font-bold text-emerald-700">{answeredCount}</span></p>
              <p>Unanswered / Skipped: <span className="font-bold text-slate-500">{unattemptedCount}</span></p>
            </div>

            {/* Late Submission Comments */}
            {isLate && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5 text-xs text-left">
                <label className="block text-amber-900 font-bold uppercase text-[10.5px]">
                  Comments on Late Submission <span className="text-red-650">*</span>
                </label>
                <textarea
                  rows={2}
                  value={lateReason}
                  onChange={(e) => setLateReason(e.target.value)}
                  placeholder="Explain reason for late submission (e.g. network disconnect, power interruption)..."
                  className="w-full px-2.5 py-1.5 bg-white border border-amber-300 rounded-xl text-xs text-slate-800 resize-none font-medium focus:ring-1 focus:ring-amber-500"
                  required
                />
                {!lateReason.trim() && (
                  <p className="text-[10px] text-amber-700 italic">* Explanation comment is required prior to submitting late attempts.</p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end space-x-2 pt-2">
              <button
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200"
              >
                Continue Answering
              </button>
              <button
                onClick={handleManualSubmit}
                disabled={submitting || (isLate && !lateReason.trim())}
                className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white font-bold text-xs rounded-xl shadow-sm disabled:opacity-50 disabled:pointer-events-none"
              >
                {submitting ? 'Submitting...' : 'Confirm Submission'}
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
                I Understand & Acknowledge — Proceed to Test
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-4 shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <span className="text-xs font-bold text-slate-800">{lightboxImage.caption || 'Enlarged Image'}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="px-2.5 py-1 text-xs font-bold bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 cursor-pointer"
              >
                ✕ Close
              </button>
            </div>
            <div className="pt-2 flex items-center justify-center">
              <img
                src={lightboxImage.src}
                alt="Enlarged"
                className="max-h-[75vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
