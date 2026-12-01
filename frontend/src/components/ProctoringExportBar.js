'use client';

import { useState, useEffect } from 'react';
import { api, downloadProtectedFile } from '@/lib/api';

export default function ProctoringExportBar({
  faculties = [],
  exams = [],
  tests = [],
  defaultType = 'ALL',
}) {
  const [exportFaculty, setExportFaculty] = useState('ALL');
  const [exportExamId, setExportExamId] = useState('ALL');
  const [exportTestId, setExportTestId] = useState('ALL');
  const [exportDateFrom, setExportDateFrom] = useState('');
  const [exportDateTo, setExportDateTo] = useState('');
  const [loadedExams, setLoadedExams] = useState([]);

  useEffect(() => {
    if ((!exams || exams.length === 0) && defaultType !== 'TEST') {
      api.get('/exams/').then((data) => {
        if (Array.isArray(data)) setLoadedExams(data);
        else if (Array.isArray(data?.results)) setLoadedExams(data.results);
      }).catch(() => {});
    }
  }, [exams?.length, defaultType]);

  const effectiveExams = (exams && exams.length > 0) ? exams : loadedExams;

  const filteredExams = (effectiveExams || []).filter((ex) => {
    if (exportFaculty === 'ALL') return true;
    return (
      String(ex.faculty_id) === String(exportFaculty) ||
      String(ex.faculty) === String(exportFaculty) ||
      (ex.faculty_code && ex.faculty_code.toUpperCase() === String(exportFaculty).toUpperCase())
    );
  });

  const filteredTests = (tests || []).filter((t) => {
    if (exportFaculty === 'ALL') return true;
    return (
      String(t.faculty_id) === String(exportFaculty) ||
      String(t.faculty) === String(exportFaculty) ||
      (t.faculty_code && t.faculty_code.toUpperCase() === String(exportFaculty).toUpperCase())
    );
  });

  const buildQuery = () => {
    const params = new URLSearchParams();
    if (defaultType && defaultType !== 'ALL') {
      params.append('type', defaultType.toLowerCase());
    }
    if (exportFaculty && exportFaculty !== 'ALL') {
      params.append('faculty', exportFaculty);
    }
    if (exportExamId && exportExamId !== 'ALL') {
      params.append('exam_id', exportExamId);
    }
    if (exportTestId && exportTestId !== 'ALL') {
      params.append('test_id', exportTestId);
    }
    if (exportDateFrom) {
      params.append('date_from', exportDateFrom);
    }
    if (exportDateTo) {
      params.append('date_to', exportDateTo);
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  };

  const handleDownloadLogsCsv = () => {
    downloadProtectedFile(`/proctoring-monitor/export_logs_csv/${buildQuery()}`);
  };

  const handleDownloadScreenshotsZip = () => {
    downloadProtectedFile(`/proctoring-monitor/export_screenshots_zip/${buildQuery()}`);
  };

  return (
    <div className="bg-white rounded-2xl p-4 border border-emerald-200 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div className="flex items-center gap-2">
          <span className="text-base">📦</span>
          <div>
            <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
              Export &amp; Download Proctoring Screenshots &amp; Audit Logs
            </h4>
            <p className="text-[11px] text-slate-500 font-medium">
              Filter by Faculty, Exam/Test, and Date Range (EAT) to download audit logs (CSV) or full screenshot archive + logs (ZIP).
            </p>
          </div>
        </div>
        {(exportFaculty !== 'ALL' || exportExamId !== 'ALL' || exportTestId !== 'ALL' || exportDateFrom || exportDateTo) && (
          <button
            type="button"
            onClick={() => {
              setExportFaculty('ALL');
              setExportExamId('ALL');
              setExportTestId('ALL');
              setExportDateFrom('');
              setExportDateTo('');
            }}
            className="px-2.5 py-1 text-[10px] font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
          >
            ✕ Clear Export Filters
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end text-xs">
        <div>
          <label className="block text-[10px] font-extrabold text-slate-500 uppercase mb-1">Faculty</label>
          <select
            value={exportFaculty}
            onChange={(e) => {
              setExportFaculty(e.target.value);
              setExportExamId('ALL');
              setExportTestId('ALL');
            }}
            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800"
          >
            <option value="ALL">All Authorized Faculties</option>
            {(faculties || []).map((f) => (
              <option key={f.id || f.code} value={f.code || f.id}>
                [{f.code}] {f.name}
              </option>
            ))}
          </select>
        </div>

        {defaultType !== 'TEST' && (
          <div>
            <label className="block text-[10px] font-extrabold text-slate-500 uppercase mb-1">Examination</label>
            <select
              value={exportExamId}
              onChange={(e) => setExportExamId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800"
            >
              <option value="ALL">All Examinations</option>
              {filteredExams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  [{ex.course_unit_code || ex.course_code || 'EX'}] {ex.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {defaultType === 'TEST' && (
          <div>
            <label className="block text-[10px] font-extrabold text-slate-500 uppercase mb-1">Continuous Test</label>
            <select
              value={exportTestId}
              onChange={(e) => setExportTestId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800"
            >
              <option value="ALL">All Tests</option>
              {filteredTests.map((t) => (
                <option key={t.id} value={t.id}>
                  [{t.course_unit_code || t.course_code || 'TST'}] {t.title}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-[10px] font-extrabold text-slate-500 uppercase mb-1">From Date</label>
          <input
            type="date"
            value={exportDateFrom}
            onChange={(e) => setExportDateFrom(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800"
          />
        </div>

        <div>
          <label className="block text-[10px] font-extrabold text-slate-500 uppercase mb-1">To Date</label>
          <input
            type="date"
            value={exportDateTo}
            onChange={(e) => setExportDateTo(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleDownloadLogsCsv}
            className="flex-1 px-2.5 py-2 bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-extrabold rounded-xl shadow-xs transition cursor-pointer whitespace-nowrap"
            title="Download filtered proctoring & camera audit logs as CSV"
          >
            📥 Logs CSV
          </button>
          <button
            type="button"
            onClick={handleDownloadScreenshotsZip}
            className="flex-1 px-2.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-extrabold rounded-xl shadow-xs transition cursor-pointer whitespace-nowrap"
            title="Download filtered proctoring screenshots and logs archive as ZIP"
          >
            📦 ZIP Pack
          </button>
        </div>
      </div>
    </div>
  );
}
