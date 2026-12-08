'use client';

import { useState, useEffect, useCallback } from 'react';
import { api, downloadProtectedFile, formatUgandanTime } from '@/lib/api';

function getCameraStateBadge(snap) {
  const st = (snap?.camera_state || (snap?.is_camera_active ? 'camera_on' : 'camera_off')).toLowerCase();
  if (st === 'camera_blocked') {
    return { label: '🚫 Camera Blocked', cls: 'bg-red-600 text-white border-red-700' };
  }
  if (st === 'face_not_visible') {
    return { label: '👤 No Face Detected', cls: 'bg-amber-600 text-white border-amber-700' };
  }
  if (st === 'camera_off' || snap?.is_camera_active === false) {
    return { label: '📷 Camera Off', cls: 'bg-red-600 text-white border-red-700' };
  }
  if (st === 'mic_off') {
    return { label: '🎙️ Mic Off', cls: 'bg-amber-600 text-white border-amber-700' };
  }
  return { label: '✓ Camera On', cls: 'bg-emerald-600 text-white border-emerald-700' };
}

function getPruneBadge(snap) {
  if (!snap?.effective_prune_at) {
    return { label: '📌 Pinned (No Auto-Prune)', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200' };
  }
  if (snap.is_due_for_prune || snap.days_until_prune === 0) {
    return { label: '⏳ Due for Auto-Prune', cls: 'bg-red-100 text-red-800 border-red-300' };
  }
  if (typeof snap.days_until_prune === 'number' && snap.days_until_prune <= 7) {
    return { label: `🗓️ Prunes in ${snap.days_until_prune}d`, cls: 'bg-amber-100 text-amber-900 border-amber-300' };
  }
  return {
    label: typeof snap.days_until_prune === 'number' ? `🗓️ Prunes in ${snap.days_until_prune}d` : '🗓️ Scheduled Prune',
    cls: 'bg-blue-50 text-blue-800 border-blue-200'
  };
}

export function SnapshotDetailModal({
  snapshot,
  snapshotsList = [],
  onClose,
  onSelectSnapshot,
  canManagePrune = false,
  onSnapshotUpdated,
  onSnapshotDeleted,
}) {
  const [detail, setDetail] = useState(snapshot);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [pruneDateInput, setPruneDateInput] = useState('');
  const [savingPrune, setSavingPrune] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!snapshot?.id) return;
    setDetail(snapshot);
    setFeedback('');
    setErrorMsg('');
    if (snapshot.effective_prune_at) {
      setPruneDateInput(String(snapshot.effective_prune_at).slice(0, 10));
    } else {
      setPruneDateInput('');
    }

    let active = true;
    setLoadingDetail(true);
    api.get(`/proctoring-monitor/${snapshot.id}/`)
      .then((res) => {
        if (!active || !res) return;
        setDetail(res);
        if (res.effective_prune_at) {
          setPruneDateInput(String(res.effective_prune_at).slice(0, 10));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => { active = false; };
  }, [snapshot?.id]);

  const currentIdx = snapshotsList.findIndex((s) => s.id === snapshot?.id);
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx >= 0 && currentIdx < snapshotsList.length - 1;

  useEffect(() => {
    if (!snapshot) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'ArrowLeft' && hasPrev && onSelectSnapshot) onSelectSnapshot(snapshotsList[currentIdx - 1]);
      if (e.key === 'ArrowRight' && hasNext && onSelectSnapshot) onSelectSnapshot(snapshotsList[currentIdx + 1]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snapshot, hasPrev, hasNext, currentIdx, snapshotsList, onClose, onSelectSnapshot]);

  if (!snapshot || !detail) return null;

  const camBadge = getCameraStateBadge(detail);
  const pruneBadge = getPruneBadge(detail);

  const handleSavePruneDate = async (pinMode = false) => {
    setSavingPrune(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const payload = pinMode ? { pin: true } : { prune_at: pruneDateInput || null };
      const updated = await api.post(`/proctoring-monitor/${detail.id}/update_prune_date/`, payload);
      setDetail(updated);
      setPruneDateInput(updated?.effective_prune_at ? String(updated.effective_prune_at).slice(0, 10) : '');
      setFeedback(pinMode ? 'Snapshot pinned (protected from automatic pruning).' : 'Prune date updated successfully.');
      onSnapshotUpdated?.(updated);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update snapshot prune date.');
    } finally {
      setSavingPrune(false);
    }
  };

  const handleDeleteSnapshot = async () => {
    setDeleting(true);
    setErrorMsg('');
    try {
      await api.post('/proctoring-monitor/delete_snapshots/', { snapshot_ids: [detail.id] });
      onSnapshotDeleted?.(detail.id);
      onClose?.();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to delete snapshot.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-5 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-brand-dark text-white flex items-center justify-center text-base font-black shrink-0">
              🖼️
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-extrabold text-slate-900 text-sm">
                  Individual Database Snapshot #{detail.id}
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${camBadge.cls}`}>
                  {camBadge.label}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${pruneBadge.cls}`}>
                  {pruneBadge.label}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium truncate">
                {detail.student_name || detail.student_username} ({detail.student_reg_number || detail.student_username}) · {detail.category_title || detail.assessment_title}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {snapshotsList.length > 1 && onSelectSnapshot && (
              <>
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={() => hasPrev && onSelectSnapshot(snapshotsList[currentIdx - 1])}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg disabled:opacity-40 cursor-pointer"
                  title="Previous snapshot (Left Arrow)"
                >
                  ‹ Prev
                </button>
                <span className="text-[10.5px] font-mono font-bold text-slate-500 px-1">
                  {currentIdx + 1}/{snapshotsList.length}
                </span>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={() => hasNext && onSelectSnapshot(snapshotsList[currentIdx + 1])}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg disabled:opacity-40 cursor-pointer"
                  title="Next snapshot (Right Arrow)"
                >
                  Next ›
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-black flex items-center justify-center text-sm cursor-pointer"
              aria-label="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1">
          {/* Full-frame image viewer */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            <div className="relative bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden aspect-video flex items-center justify-center shadow-inner">
              {detail.image_data ? (
                <img
                  src={detail.image_data}
                  alt={`Proctoring snapshot #${detail.id}`}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center p-6 space-y-2">
                  <span className="text-4xl block">📷</span>
                  <p className="text-red-400 font-black text-sm uppercase">No Camera Frame Stored</p>
                  <p className="text-slate-400 text-xs max-w-xs mx-auto">
                    Recorded as a database proctoring telemetry frame while candidate camera was off or unavailable.
                  </p>
                </div>
              )}
              {loadingDetail && (
                <div className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/75 text-white text-[10px] font-bold">
                  Syncing...
                </div>
              )}
            </div>

            {detail.flag_reason && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 font-semibold flex items-start gap-2">
                <span className="text-base">⚠️</span>
                <div>
                  <span className="text-[10px] font-black uppercase text-red-700 block">Flag / Audit Reason</span>
                  <span>{detail.flag_reason}</span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {detail.image_data ? (
                <button
                  type="button"
                  onClick={() => downloadProtectedFile(`/proctoring-monitor/${detail.id}/download_image/`)}
                  className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  <span>⬇️</span>
                  <span>Download Individual Image ({detail.image_size_kb || 0} KB)</span>
                </button>
              ) : (
                <span className="text-[11px] text-slate-400 italic">No downloadable image payload on this record.</span>
              )}

              {canManagePrune && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDeleteSnapshot}
                  className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'Deleting...' : '🗑️ Delete Snapshot'}
                </button>
              )}
            </div>
          </div>

          {/* Database Record & Prune Date Details */}
          <div className="lg:col-span-5 space-y-3 text-xs">
            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2.5">
              <h4 className="text-[10.5px] font-black uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-1.5">
                Database Snapshot Record
              </h4>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Candidate</span>
                  <span className="font-extrabold text-slate-900 block">{detail.student_name || detail.student_username}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Reg Number</span>
                  <span className="font-mono font-bold text-brand-dark block">{detail.student_reg_number || 'N/A'}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Assessment &amp; Unit</span>
                  <span className="font-bold text-slate-800 block">
                    {detail.assessment_type}: {detail.assessment_title}
                  </span>
                  {detail.course_unit_name && (
                    <span className="text-[11px] text-slate-600 block">
                      [{detail.course_unit_code}] {detail.course_unit_name}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Faculty</span>
                  <span className="font-bold text-slate-800 block">{detail.faculty_code || 'CIU'}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Attempt / Snap ID</span>
                  <span className="font-mono font-bold text-slate-700 block">
                    Att #{detail.attempt_id || '—'} · Snap #{detail.id}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Camera / Mic</span>
                  <span className="font-bold text-slate-800 block">
                    {detail.is_camera_active ? 'Cam On' : 'Cam Off'} · {detail.is_mic_active !== false ? 'Mic On' : 'Mic Off'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Tab Switches</span>
                  <span className={`font-black block ${detail.tab_switches_count > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {detail.tab_switches_count ?? 0}
                  </span>
                </div>
              </div>
            </div>

            {/* Capture & Prune Schedule Card */}
            <div className="bg-blue-50/70 rounded-2xl p-4 border border-blue-200 space-y-2.5">
              <h4 className="text-[10.5px] font-black uppercase tracking-wider text-blue-900 border-b border-blue-200/80 pb-1.5 flex items-center justify-between">
                <span>🗓️ Retention &amp; Prune Schedule</span>
                <span className="text-[9.5px] font-bold px-2 py-0.5 rounded bg-white text-blue-800 border border-blue-200">
                  {detail.has_explicit_prune_date ? 'DB Prune Date Set' : `Policy (${detail.retention_days ?? 30}d)`}
                </span>
              </h4>
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 font-semibold">Captured (EAT):</span>
                  <span className="font-mono font-bold text-slate-900" suppressHydrationWarning>
                    {detail.captured_at_eat || formatUgandanTime(detail.captured_at)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 font-semibold">Client IP Address:</span>
                  <span className="font-mono font-bold text-slate-800">
                    {detail.ip_address || '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 font-semibold">Scheduled Prune Date:</span>
                  <span className={`font-mono font-black ${detail.is_due_for_prune ? 'text-red-700' : 'text-blue-900'}`} suppressHydrationWarning>
                    {detail.effective_prune_at_eat || (detail.effective_prune_at ? formatUgandanTime(detail.effective_prune_at) : 'Pinned (No Auto-Prune)')}
                  </span>
                </div>
              </div>

              {canManagePrune && (
                <div className="pt-2 border-t border-blue-200/80 space-y-2">
                  <label className="block text-[10px] font-extrabold text-blue-950 uppercase">
                    Adjust Individual Prune Date (Admin / Dean / Faculty Admin)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={pruneDateInput}
                      onChange={(e) => setPruneDateInput(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-semibold text-slate-800"
                    />
                    <button
                      type="button"
                      disabled={savingPrune || !pruneDateInput}
                      onClick={() => handleSavePruneDate(false)}
                      className="px-2.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      disabled={savingPrune}
                      onClick={() => handleSavePruneDate(true)}
                      className="px-2.5 py-1.5 bg-indigo-100 hover:bg-indigo-200 text-indigo-900 border border-indigo-300 text-[11px] font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      title="Clear prune date to preserve this snapshot indefinitely"
                    >
                      📌 Pin
                    </button>
                  </div>
                </div>
              )}

              {feedback && (
                <div className="p-2 bg-emerald-100 border border-emerald-300 rounded-lg text-[11px] font-bold text-emerald-900">
                  ✓ {feedback}
                </div>
              )}
              {errorMsg && (
                <div className="p-2 bg-red-100 border border-red-300 rounded-lg text-[11px] font-bold text-red-900">
                  ⚠️ {errorMsg}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ProctoringSnapshotArchive({
  faculties = [],
  exams = [],
  tests = [],
  defaultType = 'ALL',
  userRole = '',
  isSuperuser = false,
}) {
  const [snapshots, setSnapshots] = useState([]);
  const [meta, setMeta] = useState({
    count: 0,
    page: 1,
    page_size: 24,
    total_pages: 1,
    retention_days: 30,
    with_prune_date_count: 0,
    expiring_soon_count: 0,
    flagged_count: 0,
  });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Filters
  const [facultyFilter, setFacultyFilter] = useState('ALL');
  const [examFilter, setExamFilter] = useState('ALL');
  const [testFilter, setTestFilter] = useState('ALL');
  const [pruneStatusFilter, setPruneStatusFilter] = useState('with_prune_date');
  const [cameraStateFilter, setCameraStateFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);

  const [loadedExams, setLoadedExams] = useState([]);
  const [selectedSnapshot, setSelectedSnapshot] = useState(null);

  const canManagePrune = Boolean(
    isSuperuser || ['admin', 'platform_coordinator', 'faculty_admin', 'dean'].includes(userRole)
  );

  useEffect(() => {
    if ((!exams || exams.length === 0) && defaultType !== 'TEST') {
      api.get('/exams/').then((data) => {
        if (Array.isArray(data)) setLoadedExams(data);
        else if (Array.isArray(data?.results)) setLoadedExams(data.results);
      }).catch(() => {});
    }
  }, [exams?.length, defaultType]);

  const effectiveExams = (exams && exams.length > 0) ? exams : loadedExams;

  const fetchArchive = useCallback(async (targetPage = page) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      params.append('page', String(targetPage));
      params.append('page_size', '24');
      if (defaultType && defaultType !== 'ALL') params.append('type', defaultType.toLowerCase());
      if (facultyFilter !== 'ALL') params.append('faculty', facultyFilter);
      if (examFilter !== 'ALL') params.append('exam_id', examFilter);
      if (testFilter !== 'ALL') params.append('test_id', testFilter);
      if (pruneStatusFilter && pruneStatusFilter !== 'all') params.append('prune_status', pruneStatusFilter);
      if (cameraStateFilter !== 'ALL') params.append('camera_state', cameraStateFilter);
      if (dateFrom) params.append('date_from', dateFrom);
      if (dateTo) params.append('date_to', dateTo);
      if (searchTerm.trim()) params.append('search', searchTerm.trim());

      const res = await api.get(`/proctoring-monitor/archive/?${params.toString()}`);
      setSnapshots(res?.results || []);
      setMeta({
        count: res?.count ?? 0,
        page: res?.page ?? targetPage,
        page_size: res?.page_size ?? 24,
        total_pages: res?.total_pages ?? 1,
        retention_days: res?.retention_days ?? 30,
        with_prune_date_count: res?.with_prune_date_count ?? 0,
        expiring_soon_count: res?.expiring_soon_count ?? 0,
        flagged_count: res?.flagged_count ?? 0,
      });
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load stored proctoring snapshots from the database.');
    } finally {
      setLoading(false);
    }
  }, [defaultType, facultyFilter, examFilter, testFilter, pruneStatusFilter, cameraStateFilter, dateFrom, dateTo, searchTerm, page]);

  useEffect(() => {
    fetchArchive(page);
  }, [fetchArchive, page]);

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Database Retention Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-extrabold text-slate-400 uppercase block">Stored DB Snapshots</span>
          <span className="text-xl font-black text-slate-900">{meta.count}</span>
          <span className="text-[10px] text-slate-500 block">Retention policy: {meta.retention_days} days</span>
        </div>
        <div className="bg-blue-50/70 p-3.5 rounded-2xl border border-blue-200 shadow-2xs">
          <span className="text-[10px] font-extrabold text-blue-700 uppercase block">With Prune Date</span>
          <span className="text-xl font-black text-blue-950">{meta.with_prune_date_count}</span>
          <span className="text-[10px] text-blue-700 block">Scheduled for auto-prune</span>
        </div>
        <div className="bg-amber-50/70 p-3.5 rounded-2xl border border-amber-200 shadow-2xs">
          <span className="text-[10px] font-extrabold text-amber-800 uppercase block">Expiring Within 7 Days</span>
          <span className="text-xl font-black text-amber-950">{meta.expiring_soon_count}</span>
          <span className="text-[10px] text-amber-800 block">Review or pin before prune</span>
        </div>
        <div className="bg-red-50/70 p-3.5 rounded-2xl border border-red-200 shadow-2xs">
          <span className="text-[10px] font-extrabold text-red-700 uppercase block">Flagged Violations</span>
          <span className="text-xl font-black text-red-900">{meta.flagged_count}</span>
          <span className="text-[10px] text-red-700 block">Cam off / blocked / no face / tabs</span>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'with_prune_date', label: '🗓️ With Prune Date' },
              { id: 'all', label: '🗄️ All Stored' },
              { id: 'expiring_soon', label: '⏳ Expiring ≤7d' },
              { id: 'flagged', label: '🚨 Flagged Only' },
              { id: 'pinned', label: '📌 Pinned' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => { setPruneStatusFilter(pill.id); setPage(1); }}
                className={`px-3 py-1 rounded-xl text-[11px] font-extrabold transition cursor-pointer border ${
                  pruneStatusFilter === pill.id
                    ? 'bg-brand-dark text-white border-brand-dark shadow-xs'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => fetchArchive(page)}
            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl cursor-pointer"
          >
            {loading ? '🔄 Loading...' : '🔄 Refresh Archive'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
          <select
            value={facultyFilter}
            onChange={(e) => { setFacultyFilter(e.target.value); setExamFilter('ALL'); setTestFilter('ALL'); setPage(1); }}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
          >
            <option value="ALL">All Authorized Faculties</option>
            {(faculties || []).map((f) => (
              <option key={f.id || f.code} value={f.code || f.id}>[{f.code}] {f.name}</option>
            ))}
          </select>

          {defaultType !== 'TEST' ? (
            <select
              value={examFilter}
              onChange={(e) => { setExamFilter(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
            >
              <option value="ALL">All Examinations</option>
              {effectiveExams.map((ex) => (
                <option key={ex.id} value={ex.id}>[{ex.course_unit_code || ex.course_code || 'EX'}] {ex.title}</option>
              ))}
            </select>
          ) : (
            <select
              value={testFilter}
              onChange={(e) => { setTestFilter(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
            >
              <option value="ALL">All Tests</option>
              {(tests || []).map((t) => (
                <option key={t.id} value={t.id}>[{t.course_unit_code || t.course_code || 'TST'}] {t.title}</option>
              ))}
            </select>
          )}

          <select
            value={cameraStateFilter}
            onChange={(e) => { setCameraStateFilter(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
          >
            <option value="ALL">All Camera States</option>
            <option value="camera_on">Camera On</option>
            <option value="camera_off">Camera Off</option>
            <option value="camera_blocked">Camera Blocked</option>
            <option value="face_not_visible">No Face Detected</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            title="Captured From Date"
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
          />

          <input
            type="date"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
            title="Captured To Date"
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
          />

          <input
            type="text"
            placeholder="Search student, reg, #ID..."
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs font-bold text-red-800">
          ⚠️ {errorMsg}
        </div>
      )}

      {/* Snapshot Grid */}
      {loading && snapshots.length === 0 ? (
        <div className="py-16 text-center text-xs font-bold text-slate-500 bg-white rounded-2xl border border-slate-200">
          Loading stored database proctoring snapshots...
        </div>
      ) : snapshots.length === 0 ? (
        <div className="py-16 text-center space-y-2 bg-white rounded-2xl border border-slate-200">
          <span className="text-3xl block">🗄️</span>
          <p className="text-sm font-extrabold text-slate-700">No Stored Snapshots Match These Filters</p>
          <p className="text-xs text-slate-500">
            Adjust your prune status, faculty, exam, or date filters to view stored proctoring frames.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {snapshots.map((snap) => {
            const camBadge = getCameraStateBadge(snap);
            const pruneBadge = getPruneBadge(snap);
            return (
              <div
                key={snap.id}
                onClick={() => setSelectedSnapshot(snap)}
                className="bg-white rounded-2xl p-3.5 border border-slate-200 hover:border-emerald-400 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between space-y-2.5 group"
              >
                <div className="space-y-2">
                  <div className="relative aspect-video bg-slate-950 rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
                    {snap.image_data ? (
                      <img
                        src={snap.image_data}
                        alt={`Snapshot #${snap.id}`}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                      />
                    ) : (
                      <div className="text-center px-2">
                        <span className="text-xl block">📷</span>
                        <span className="text-[10px] font-black text-red-400 uppercase">Camera Off</span>
                      </div>
                    )}
                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white font-mono text-[9.5px] font-bold">
                      #{snap.id}
                    </span>
                    <span className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${camBadge.cls}`}>
                      {camBadge.label}
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <h5 className="font-extrabold text-slate-900 text-xs truncate">
                        {snap.student_name || snap.student_username}
                      </h5>
                      <span className="text-[10px] font-mono font-bold text-brand-medium shrink-0">
                        {snap.faculty_code || 'CIU'}
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      {snap.student_reg_number || snap.student_username}
                    </p>
                    <p className="text-[11px] font-bold text-slate-700 truncate" title={snap.assessment_title}>
                      {snap.assessment_type}: {snap.assessment_title}
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-1.5 text-[10px]">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Captured:</span>
                    <span className="font-mono font-semibold text-slate-700" suppressHydrationWarning>
                      {snap.captured_at_eat || formatUgandanTime(snap.captured_at)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className={`px-2 py-0.5 rounded font-bold border ${pruneBadge.cls}`}>
                      {pruneBadge.label}
                    </span>
                    <span className="font-extrabold text-emerald-700 group-hover:underline">
                      🔍 Inspect →
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {meta.count > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 bg-white px-4 py-3 rounded-2xl border border-slate-200 text-xs text-slate-600 font-semibold">
          <span>
            Showing {(meta.page - 1) * meta.page_size + 1}–{Math.min(meta.page * meta.page_size, meta.count)} of {meta.count} stored snapshot(s)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={meta.page <= 1}
              onClick={() => setPage(1)}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg font-bold disabled:opacity-40 cursor-pointer"
            >
              « First
            </button>
            <button
              type="button"
              disabled={meta.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg font-bold disabled:opacity-40 cursor-pointer"
            >
              ‹ Prev
            </button>
            <span className="px-2 font-bold text-slate-800">
              Page {meta.page} of {meta.total_pages}
            </span>
            <button
              type="button"
              disabled={meta.page >= meta.total_pages}
              onClick={() => setPage((p) => Math.min(meta.total_pages, p + 1))}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg font-bold disabled:opacity-40 cursor-pointer"
            >
              Next ›
            </button>
            <button
              type="button"
              disabled={meta.page >= meta.total_pages}
              onClick={() => setPage(meta.total_pages)}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg font-bold disabled:opacity-40 cursor-pointer"
            >
              Last »
            </button>
          </div>
        </div>
      )}

      {/* Individual Snapshot Detail Lightbox */}
      <SnapshotDetailModal
        snapshot={selectedSnapshot}
        snapshotsList={snapshots}
        onClose={() => setSelectedSnapshot(null)}
        onSelectSnapshot={(snap) => setSelectedSnapshot(snap)}
        canManagePrune={canManagePrune}
        onSnapshotUpdated={(updated) => {
          setSnapshots((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        }}
        onSnapshotDeleted={(deletedId) => {
          setSnapshots((prev) => prev.filter((s) => s.id !== deletedId));
          setMeta((prev) => ({ ...prev, count: Math.max(0, prev.count - 1) }));
        }}
      />
    </div>
  );
}
