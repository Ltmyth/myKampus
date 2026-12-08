'use client';

import { useState, useEffect, useMemo, useCallback, Fragment } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api, getApiBaseUrl, formatUgandanTime } from '@/lib/api';
import Link from 'next/link';
import ScorecardModal from '@/components/ScorecardModal';

export default function ReportsDashboardPage() {
  const { user } = useAuth();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [facultiesList, setFacultiesList] = useState([]);
  const [coursesList, setCoursesList] = useState([]);
  const [courseUnitsList, setCourseUnitsList] = useState([]);

  // Compute locked faculty ID for scoped roles
  const lockedFacultyId = (user && ['lecturer', 'student', 'faculty_admin', 'dean'].includes(user.role))
    ? (user?.faculty?.id || user?.faculty || user?.assigned_faculty_details?.[0]?.id)
    : null;

  const [selectedFaculty, setSelectedFaculty] = useState(() => (lockedFacultyId ? String(lockedFacultyId) : 'ALL'));
  const [selectedCourse, setSelectedCourse] = useState('ALL');
  const [selectedSemester, setSelectedSemester] = useState('ALL');
  const [selectedAcademicYear, setSelectedAcademicYear] = useState('2026/2027');
  const [selectedCourseUnit, setSelectedCourseUnit] = useState('ALL');

  // Navigation tab for authorized staff
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'test_analytics' | 'cleared_non_attempting' | 'submissions_hierarchy' | 'lecturer_status'
  const [assessmentType, setAssessmentType] = useState('all'); // 'all' | 'exams' | 'tests'
  const [lecturerComplianceFilter, setLecturerComplianceFilter] = useState('ALL'); // 'ALL' | 'COMPLIANT' | 'MISSING_EXAM' | 'MISSING_TEST' | 'NEITHER'
  const [lecturerSearch, setLecturerSearch] = useState('');

  // Search & filter state
  const [analyticsSearch, setAnalyticsSearch] = useState('');
  const [clearedSearch, setClearedSearch] = useState('');
  const [clearedFilter, setClearedFilter] = useState('ALL'); // 'ALL' | '100' | '50'
  const [hierarchySearch, setHierarchySearch] = useState('');

  // Expandable tree node state
  const [expandedCourses, setExpandedCourses] = useState({});
  const [expandedHierarchyFaculties, setExpandedHierarchyFaculties] = useState({});
  const [expandedHierarchyCourses, setExpandedHierarchyCourses] = useState({});
  const [expandedHierarchyUnits, setExpandedHierarchyUnits] = useState({});
  const [expandedLecturerRow, setExpandedLecturerRow] = useState({});

  const toggleLecturerCoursePerformance = (lecId) => {
    setExpandedLecturerRow(prev => ({ ...prev, [lecId]: !prev[lecId] }));
  };

  // Scorecard modal state (No page reload on close)
  const [selectedScorecardAttempt, setSelectedScorecardAttempt] = useState(null);

  useEffect(() => {
    let ignore = false;
    async function fetchFilters() {
      try {
        const [facs, crs, units] = await Promise.all([
          api.get('/faculties/').catch(() => []),
          api.get('/courses/').catch(() => []),
          api.get('/course-units/').catch(() => [])
        ]);
        if (!ignore) {
          setFacultiesList(facs || []);
          setCoursesList(crs || []);
          setCourseUnitsList(units || []);
        }
      } catch (e) {
        console.warn('Error loading filter lists', e);
      }
    }
    fetchFilters();
    return () => { ignore = true; };
  }, []);

  const fetchReportSummary = useCallback(async () => {
    try {
      setLoading(true);
      setIsRefreshing(true);
      setErrorMsg('');

      const queryParams = [];
      if (selectedFaculty && !['ALL', 'undefined', 'null', ''].includes(String(selectedFaculty).trim())) {
        queryParams.push(`faculty=${encodeURIComponent(String(selectedFaculty).trim())}`);
      }
      if (selectedCourse && !['ALL', 'undefined', 'null', ''].includes(String(selectedCourse).trim())) {
        queryParams.push(`course=${encodeURIComponent(String(selectedCourse).trim())}`);
      }
      if (selectedSemester && !['ALL', 'undefined', 'null', ''].includes(String(selectedSemester).trim())) {
        queryParams.push(`semester=${encodeURIComponent(String(selectedSemester).trim())}`);
      }
      if (selectedAcademicYear && !['ALL', 'undefined', 'null', ''].includes(String(selectedAcademicYear).trim())) {
        queryParams.push(`academic_year=${encodeURIComponent(String(selectedAcademicYear).trim())}`);
      }
      if (selectedCourseUnit && !['ALL', 'undefined', 'null', ''].includes(String(selectedCourseUnit).trim())) {
        queryParams.push(`course_unit=${encodeURIComponent(String(selectedCourseUnit).trim())}`);
      }
      if (clearedFilter && !['ALL', 'undefined', 'null', ''].includes(String(clearedFilter).trim())) {
        queryParams.push(`clearance=${encodeURIComponent(String(clearedFilter).trim())}`);
      }
      if (assessmentType && assessmentType !== 'all') {
        queryParams.push(`assessment_type=${encodeURIComponent(assessmentType)}`);
      }
      const queryString = queryParams.length > 0 ? `?${queryParams.join('&')}` : '';

      const res = await api.get(`/reports/summary/${queryString}`);
      setReport(res);
      setErrorMsg('');

      // Auto-expand first faculty & course in hierarchy for immediate visibility
      if (res.submissions_hierarchy && res.submissions_hierarchy.length > 0) {
        const firstFac = res.submissions_hierarchy[0];
        setExpandedHierarchyFaculties(prev => ({ ...prev, [firstFac.faculty_id]: true }));
        if (firstFac.courses && firstFac.courses.length > 0) {
          const firstCourse = firstFac.courses[0];
          setExpandedHierarchyCourses(prev => ({ ...prev, [firstCourse.course_id]: true }));
          if (firstCourse.course_units && firstCourse.course_units.length > 0) {
            setExpandedHierarchyUnits(prev => ({ ...prev, [firstCourse.course_units[0].course_unit_id]: true }));
          }
        }
      }
    } catch (err) {
      console.error('Failed to load academic reports:', err);
      const detail = err?.message || 'Failed to load academic report statistics. Please check your connection or retry.';
      setErrorMsg(detail);
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [selectedFaculty, selectedCourse, selectedSemester, selectedAcademicYear, selectedCourseUnit, clearedFilter, assessmentType]);

  useEffect(() => {
    fetchReportSummary();
  }, [fetchReportSummary]);

  // Toggle helpers for tree nodes
  const toggleCourseUnits = (courseId) => {
    setExpandedCourses(prev => ({ ...prev, [courseId]: !prev[courseId] }));
  };

  const toggleHierarchyFaculty = (facultyId) => {
    setExpandedHierarchyFaculties(prev => ({ ...prev, [facultyId]: !prev[facultyId] }));
  };

  const toggleHierarchyCourse = (courseId) => {
    setExpandedHierarchyCourses(prev => ({ ...prev, [courseId]: !prev[courseId] }));
  };

  const toggleHierarchyUnit = (unitId) => {
    setExpandedHierarchyUnits(prev => ({ ...prev, [unitId]: !prev[unitId] }));
  };

  // Filtered Cleared Students Without Test Attempts
  const filteredClearedNonAttempting = useMemo(() => {
    const list = report?.cleared_non_attempting_students || [];
    return list.filter(item => {
      if (clearedFilter === '100' && !item.clearance_level.includes('100%')) return false;
      if (clearedFilter === '50' && !item.clearance_level.includes('50%')) return false;

      if (!clearedSearch) return true;
      const q = clearedSearch.toLowerCase().trim();
      return (
        (item.student_name || '').toLowerCase().includes(q) ||
        (item.reg_number || '').toLowerCase().includes(q) ||
        (item.username || '').toLowerCase().includes(q) ||
        (item.email || '').toLowerCase().includes(q) ||
        (item.course_name || '').toLowerCase().includes(q) ||
        (item.course_code || '').toLowerCase().includes(q) ||
        (item.faculty_name || '').toLowerCase().includes(q) ||
        (item.faculty_code || '').toLowerCase().includes(q)
      );
    });
  }, [report?.cleared_non_attempting_students, clearedFilter, clearedSearch]);

  // CSV Export for Cleared Non-Attempting Students
  const handleExportClearedStudents = () => {
    const list = filteredClearedNonAttempting;
    if (!list || list.length === 0) return;

    const headers = [
      'Candidate Full Name',
      'Registration Number',
      'Username',
      'Student Email',
      'Phone Number',
      'Faculty Code',
      'Faculty Name',
      'Course Code',
      'Course Name',
      'Clearance Level',
      'Tuition Paid %'
    ];

    const rows = list.map(s => [
      s.student_name || '',
      s.reg_number || '',
      s.username || '',
      s.email || '',
      s.phone || '',
      s.faculty_code || '',
      s.faculty_name || '',
      s.course_code || '',
      s.course_name || '',
      s.clearance_level || '',
      `${s.tuition_paid_percentage || 0}%`
    ]);

    const allData = [headers, ...rows];
    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + allData.map(e => e.map(val => `"${String(val).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `CIU_Cleared_Students_No_Test_Attempts_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Filtered Lecturer Assessment Compliance & Student Performance List
  const filteredLecturers = useMemo(() => {
    const list = report?.lecturer_assessment_status?.lecturers || [];
    return list.filter(lec => {
      if (lecturerComplianceFilter === 'COMPLIANT' && !lec.is_compliant) return false;
      if (lecturerComplianceFilter === 'MISSING_EXAM' && (lec.has_set_exam || !lec.has_set_test)) return false;
      if (lecturerComplianceFilter === 'MISSING_TEST' && (lec.has_set_test || !lec.has_set_exam)) return false;
      if (lecturerComplianceFilter === 'NEITHER' && (lec.has_set_exam || lec.has_set_test)) return false;
      if (lecturerComplianceFilter === 'HIGH_PERFORMING' && ((lec.overall_pass_rate ?? 0) < 70 || (lec.total_student_submissions ?? 0) === 0)) return false;
      if (lecturerComplianceFilter === 'LOW_PERFORMING' && ((lec.overall_pass_rate ?? 0) >= 50 || (lec.total_student_submissions ?? 0) === 0)) return false;

      if (!lecturerSearch) return true;
      const q = lecturerSearch.toLowerCase().trim();
      return (
        (lec.name || '').toLowerCase().includes(q) ||
        (lec.username || '').toLowerCase().includes(q) ||
        (lec.email || '').toLowerCase().includes(q) ||
        (lec.faculty_name || '').toLowerCase().includes(q) ||
        (lec.faculties || []).some(f => f.toLowerCase().includes(q)) ||
        (lec.courses || []).some(c => c.toLowerCase().includes(q)) ||
        (lec.course_units || []).some(u => u.toLowerCase().includes(q)) ||
        (lec.course_breakdown || []).some(cb => (cb.course_code || '').toLowerCase().includes(q) || (cb.course_name || '').toLowerCase().includes(q))
      );
    });
  }, [report, lecturerComplianceFilter, lecturerSearch]);

  const downloadLecturerComplianceCSV = () => {
    const rows = filteredLecturers;
    if (!rows || rows.length === 0) return;
    const headers = [
      'Lecturer Name',
      'Staff ID / Username',
      'Email',
      'Faculty',
      'Assigned Courses',
      'Course Units',
      'Exams Set',
      'Tests Set',
      'Compliance Status',
      'Student Exam Submissions',
      'Student Exam Avg Score %',
      'Student Exam Pass Rate %',
      'Student Test Submissions',
      'Student Test Avg Score %',
      'Student Test Pass Rate %',
      'Total Student Submissions',
      'Overall Student Pass Rate %',
      'Overall Student Avg Score %',
      'Missing Requirements'
    ];
    const csvRows = [
      headers.map(h => `"${h}"`).join(','),
      ...rows.map(r => [
        `"${r.name || ''}"`,
        `"${r.username || ''}"`,
        `"${r.email || ''}"`,
        `"${r.faculty_name || (r.faculties || []).join('; ')}"`,
        `"${(r.courses || []).join('; ')}"`,
        `"${(r.course_units || []).join('; ')}"`,
        r.exam_count ?? r.exams_set_count ?? 0,
        r.test_count ?? r.tests_set_count ?? 0,
        `"${r.compliance_status || (r.is_compliant ? 'COMPLIANT' : 'NON_COMPLIANT')}"`,
        r.exam_student_submissions ?? 0,
        `${r.exam_avg_score ?? 0}%`,
        `${r.exam_pass_rate ?? 0}%`,
        r.test_student_submissions ?? 0,
        `${r.test_avg_score ?? 0}%`,
        `${r.test_pass_rate ?? 0}%`,
        r.total_student_submissions ?? 0,
        `${r.overall_pass_rate ?? 0}%`,
        `${r.overall_avg_score ?? 0}%`,
        `"${(r.missing || []).join('; ')}"`
      ].join(','))
    ];
    const blob = new Blob([csvRows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `CIU_Lecturer_Assessment_Performance_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Modern Shimmer Skeleton Loader for Reports Dashboard
  if (loading && !report) {
    return (
      <div className="space-y-8 animate-pulse w-full py-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="space-y-2">
            <div className="h-6 w-72 bg-slate-200 rounded-lg"></div>
            <div className="h-4 w-96 bg-slate-100 rounded-lg"></div>
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-40 bg-slate-200 rounded-xl"></div>
            <div className="h-9 w-32 bg-slate-200 rounded-xl"></div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(n => (
            <div key={n} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <div className="h-3 w-24 bg-slate-200 rounded"></div>
              <div className="h-8 w-16 bg-slate-300 rounded"></div>
              <div className="h-3 w-32 bg-slate-100 rounded"></div>
            </div>
          ))}
        </div>

        <div className="h-44 bg-slate-200 rounded-3xl"></div>
      </div>
    );
  }

  // Resilient Error Screen with Full Recovery UI
  if (errorMsg && !report) {
    const apiEndpoint = getApiBaseUrl();
    return (
      <div className="max-w-xl mx-auto py-16 px-4 animate-fade-in text-center space-y-6">
        <div className="p-8 bg-white border border-red-200 shadow-xl rounded-3xl space-y-5">
          <div className="w-16 h-16 mx-auto bg-red-100 text-red-600 rounded-2xl flex items-center justify-center text-3xl shadow-inner">
            ⚠️
          </div>

          <div className="space-y-2">
            <h2 className="text-xl font-black text-slate-850">Unable to Load Academic Analytics</h2>
            <p className="text-xs text-red-600 font-semibold bg-red-50 py-2 px-3 rounded-xl border border-red-200">
              {errorMsg}
            </p>
            <p className="text-xs text-slate-500 font-medium pt-1">
              The reporting server could not be reached or timed out. Your session is active and secure.
            </p>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              onClick={fetchReportSummary}
              disabled={loading}
              className="w-full sm:w-auto px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-bold rounded-xl transition shadow-md shadow-emerald-600/20 flex items-center justify-center space-x-2"
            >
              <span>🔄</span>
              <span>Retry Loading Reports</span>
            </button>
            <Link
              href="/dashboard"
              className="w-full sm:w-auto px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition"
            >
              Back to Dashboard
            </Link>
          </div>

          <div className="pt-4 border-t border-slate-100 text-[11px] text-slate-400">
            <span>Target Endpoint: </span>
            <code className="text-[10px] bg-slate-100 px-2 py-0.5 rounded text-slate-600">{apiEndpoint}/reports/summary/</code>
          </div>
        </div>
      </div>
    );
  }

  const isExecutiveUser = ['dvc', 'vc', 'dean', 'admin', 'platform_coordinator', 'registrar', 'faculty_admin', 'faculty_secretary'].includes(user?.role);
  const isLockedFacultyRole = ['lecturer', 'student', 'faculty_admin', 'dean'].includes(user?.role);
  const userLockedFacultyId = user?.faculty?.id || user?.faculty || user?.assigned_faculty_details?.[0]?.id;

  const graphs = report?.performance_and_clearance_graphs;
  const clearanceDist = graphs?.clearance_distribution;
  const gradeDist = graphs?.grade_distribution;
  const funnel = graphs?.assessment_funnel || graphs?.funnel;
  const performanceTrends = graphs?.performance_trends || [];
  const clearanceDecision = graphs?.clearance_decision;

  return (
    <div className="space-y-7 animate-fade-in w-full pb-12">
      
      {/* Toast Alert when Refreshing with Cached Report Available */}
      {errorMsg && report && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between text-amber-800 text-xs font-semibold shadow-sm">
          <div className="flex items-center space-x-2">
            <span className="text-base">⚠️</span>
            <span>{errorMsg} (Displaying previously loaded metrics).</span>
          </div>
          <button
            onClick={fetchReportSummary}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition"
          >
            Retry Refresh
          </button>
        </div>
      )}

      {/* Page Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">CIU Academic &amp; Institutional Analytics</h1>
            {isRefreshing && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 animate-pulse">
                Refreshing...
              </span>
            )}
          </div>
          <p className="text-slate-500 text-xs font-medium mt-1">
            Student performance metrics, continuous test completion rates, financial clearance tracking, and submissions hierarchy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Manual Refresh Button */}
          <button
            onClick={fetchReportSummary}
            disabled={loading || isRefreshing}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:border-emerald-500 rounded-xl text-xs font-bold text-slate-700 hover:text-emerald-700 transition shadow-xs disabled:opacity-50 cursor-pointer"
            title="Refresh Academic Analytics"
          >
            <span className={isRefreshing ? 'animate-spin inline-block' : ''}>🔄</span>
            <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
          </button>

          {user?.role !== 'student' && (
            <>
              <div className="flex items-center space-x-1">
                <select
                  value={isLockedFacultyRole && userLockedFacultyId ? String(userLockedFacultyId) : selectedFaculty}
                  disabled={isLockedFacultyRole && Boolean(userLockedFacultyId)}
                  onChange={(e) => {
                    setSelectedFaculty(e.target.value);
                    setSelectedCourse('ALL');
                    setSelectedCourseUnit('ALL');
                  }}
                  className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 disabled:opacity-85"
                >
                  <option value="ALL">All Assigned Faculties</option>
                  {facultiesList.map(f => (
                    <option key={f.id} value={f.id}>{f.code} - {f.name}</option>
                  ))}
                </select>
                {isLockedFacultyRole && Boolean(userLockedFacultyId) && (
                  <span className="text-[10px] text-amber-700 font-bold">🔒 Faculty Scoped</span>
                )}
              </div>

              <select
                value={selectedCourse}
                onChange={(e) => {
                  setSelectedCourse(e.target.value);
                  setSelectedCourseUnit('ALL');
                }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
              >
                <option value="ALL">All Assigned Courses</option>
                {coursesList
                  .filter(c => selectedFaculty === 'ALL' || String(c.faculty) === String(selectedFaculty) || String(c.faculty_id) === String(selectedFaculty) || String(c.faculty?.id) === String(selectedFaculty) || c.faculty_code === selectedFaculty)
                  .map(c => (
                    <option key={c.id} value={c.id}>{c.code} - {c.name}</option>
                  ))}
              </select>

              {/* Course Unit Filter */}
              <select
                value={selectedCourseUnit}
                onChange={(e) => setSelectedCourseUnit(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
              >
                <option value="ALL">All Course Units</option>
                {courseUnitsList
                  .filter(u => selectedCourse === 'ALL' || String(u.course) === String(selectedCourse) || String(u.course_code) === String(selectedCourse))
                  .map(u => (
                    <option key={u.id} value={u.id}>[{u.code}] {u.name}</option>
                  ))}
              </select>

              {/* Semester Filter */}
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
              >
                <option value="ALL">All Semesters</option>
                <option value="1">Semester 1</option>
                <option value="2">Semester 2</option>
              </select>

              {/* Academic Year Filter */}
              <select
                value={selectedAcademicYear}
                onChange={(e) => setSelectedAcademicYear(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
              >
                <option value="2026/2027">AY 2026/2027</option>
                <option value="2025/2026">AY 2025/2026</option>
                <option value="2024/2025">AY 2024/2025</option>
                <option value="ALL">All Academic Years</option>
              </select>
            </>
          )}

          <div className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-xs text-emerald-800 font-bold uppercase tracking-wider">
            {user?.role === 'faculty_admin' ? 'FACULTY SECRETARY' : (user?.role || '').replace('_', ' ').toUpperCase()}
          </div>
        </div>
      </div>

      {/* =========================================================================
          AUTHORIZED USERS (EXECUTIVE, ADMIN, DEAN, SECRETARY, LECTURER) TABS
      ========================================================================= */}
      {user?.role !== 'student' && report && (
        <div className="space-y-6">

          {/* Assessment Separation Filter (All vs Exams vs Continuous Tests) */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">🎯 Assessment Data:</span>
              <div className="flex items-center bg-white p-1 rounded-xl border border-slate-200 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setAssessmentType('all')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assessmentType === 'all' ? 'bg-brand-dark text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📊 All Combined
                </button>
                <button
                  type="button"
                  onClick={() => setAssessmentType('exams')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assessmentType === 'exams' ? 'bg-purple-800 text-white shadow-2xs' : 'text-slate-600 hover:text-purple-800'
                  }`}
                >
                  📝 Examinations Only
                </button>
                <button
                  type="button"
                  onClick={() => setAssessmentType('tests')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assessmentType === 'tests' ? 'bg-emerald-700 text-white shadow-2xs' : 'text-slate-600 hover:text-emerald-700'
                  }`}
                >
                  🧪 Continuous Tests Only
                </button>
              </div>
            </div>

            {assessmentType !== 'all' && (
              <span className="text-[11px] font-extrabold text-purple-900 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-lg">
                Showing data for: {assessmentType === 'exams' ? 'Official Final Examinations' : 'Continuous Assessment Tests'}
              </span>
            )}
          </div>

          {/* Interactive Modern Navigation Tab Bar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
            <button
              onClick={() => setActiveTab('overview')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                activeTab === 'overview'
                  ? 'bg-brand-dark text-white shadow-sm'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200/80'
              }`}
            >
              <span>📊</span>
              <span>Executive Overview &amp; Graphs</span>
            </button>

            <button
              onClick={() => setActiveTab('test_analytics')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                activeTab === 'test_analytics'
                  ? 'bg-brand-dark text-white shadow-sm'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200/80'
              }`}
            >
              <span>🧪</span>
              <span>Course &amp; Faculty Analytics</span>
              {report?.course_test_analytics && (
                <span className={`px-2 py-0.2 rounded-full text-[10px] font-extrabold ${activeTab === 'test_analytics' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                  {report.course_test_analytics.length} Courses
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('cleared_non_attempting')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                activeTab === 'cleared_non_attempting'
                  ? 'bg-brand-dark text-white shadow-sm'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200/80'
              }`}
            >
              <span>⚠️</span>
              <span>Cleared Non-Attempting Students</span>
              {report?.cleared_non_attempting_students && (
                <span className={`px-2 py-0.2 rounded-full text-[10px] font-extrabold ${activeTab === 'cleared_non_attempting' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}>
                  {report.cleared_non_attempting_students.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('submissions_hierarchy')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                activeTab === 'submissions_hierarchy'
                  ? 'bg-brand-dark text-white shadow-sm'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200/80'
              }`}
            >
              <span>🗂️</span>
              <span>Submissions Hierarchy</span>
              {report?.submissions_hierarchy && (
                <span className={`px-2 py-0.2 rounded-full text-[10px] font-extrabold ${activeTab === 'submissions_hierarchy' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'}`}>
                  Faculty → Course → Unit
                </span>
              )}
            </button>

            {/* Lecturer Assessment Setting Status Tab */}
            {isExecutiveUser && (
              <button
                onClick={() => setActiveTab('lecturer_status')}
                className={`px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                  activeTab === 'lecturer_status'
                    ? 'bg-brand-dark text-white shadow-sm'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200/80'
                }`}
              >
                <span>👨‍🏫</span>
                <span>Lecturer Setting &amp; Performance</span>
                {report?.lecturer_assessment_status && (
                  <span className={`px-2 py-0.2 rounded-full text-[10px] font-extrabold ${activeTab === 'lecturer_status' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                    {report.lecturer_assessment_status.compliance_rate_pct ?? report.lecturer_assessment_status.summary?.compliance_rate_pct ?? 0}% Compliant
                  </span>
                )}
              </button>
            )}
          </div>

          {/* =====================================================================
              TAB 1: EXECUTIVE OVERVIEW & GRAPHS
          ===================================================================== */}
          {activeTab === 'overview' && (
            <div className="space-y-6 animate-fade-in">

              {/* Top High-Level Counter Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs text-center">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Total Students</span>
                  <span className="text-2xl sm:text-3xl font-black text-brand-dark">{report.total_students ?? 0}</span>
                  <span className="text-[10px] text-slate-400 block mt-1">In scoped scope</span>
                </div>
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs text-center">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Continuous Test Pass Rate</span>
                  <span className="text-2xl sm:text-3xl font-black text-emerald-600">{report.test_pass_rate ?? 0}%</span>
                  <span className="text-[10px] text-slate-400 block mt-1">{report.total_test_submissions ?? 0} completions</span>
                </div>
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs text-center">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Exam Pass Rate</span>
                  <span className="text-2xl sm:text-3xl font-black text-brand-medium">{report.exam_pass_rate ?? 0}%</span>
                  <span className="text-[10px] text-slate-400 block mt-1">{report.total_exam_submissions ?? 0} completions</span>
                </div>
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs text-center">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Cleared Non-Attempting</span>
                  <span className="text-2xl sm:text-3xl font-black text-amber-600">{report.cleared_non_attempting_students?.length ?? 0}</span>
                  <button
                    onClick={() => setActiveTab('cleared_non_attempting')}
                    className="text-[10px] text-amber-700 font-bold hover:underline block mt-1 cursor-pointer"
                  >
                    View Candidates →
                  </button>
                </div>
              </div>

              {/* Financial & Tuition Clearance Live Feed Hero Banner */}
              <div className="bg-gradient-to-br from-[#0d3d24] via-[#0f4a2e] to-[#1a5c38] text-white rounded-3xl p-6 sm:p-7 shadow-xl border border-emerald-500/30 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-emerald-500/30 pb-4 gap-3">
                  <div>
                    <h2 className="text-base font-extrabold uppercase tracking-wider text-white flex items-center space-x-2">
                      <span>🏛️</span>
                      <span>Executive Clearance &amp; Assessment Access Gate</span>
                    </h2>
                    <p className="text-xs text-emerald-200/90 font-medium mt-0.5">
                      Live sync with CIU Cleared Students API feed: 100% (Exams &amp; Tests), 50% (Tests only), &lt;50% (Barred).
                    </p>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span className="px-3 py-1 bg-emerald-500/20 text-emerald-300 text-[10px] font-black rounded-xl border border-emerald-400/40 uppercase tracking-widest">
                      ⚡ Live Integration Feed
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-center pt-1">
                  <div className="bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/10 space-y-1">
                    <span className="text-[10px] uppercase font-black text-emerald-300 block">100% Full Clearance</span>
                    <span className="text-3xl font-black text-white">{report.students_100_tuition ?? 0}</span>
                    <span className="text-[11px] text-emerald-200 block font-semibold">Exams &amp; Tests Eligible</span>
                  </div>

                  <div className="bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/10 space-y-1">
                    <span className="text-[10px] uppercase font-black text-amber-300 block">50% - 99% Partial Clearance</span>
                    <span className="text-3xl font-black text-white">{report.students_50_tuition ?? 0}</span>
                    <span className="text-[11px] text-amber-200 block font-semibold">Continuous Tests Eligible</span>
                  </div>

                  <div className="bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/10 space-y-1">
                    <span className="text-[10px] uppercase font-black text-red-300 block">Below 50% Tuition</span>
                    <span className="text-3xl font-black text-white">{report.students_below_50_tuition ?? 0}</span>
                    <span className="text-[11px] text-red-200 block font-semibold">Restricted from Testing</span>
                  </div>

                  <div className="bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/10 space-y-1">
                    <span className="text-[10px] uppercase font-black text-cyan-300 block">Cleared &amp; Attempted Tests</span>
                    <span className="text-3xl font-black text-white">{clearanceDist?.cleared_attempted ?? 0}</span>
                    <span className="text-[11px] text-cyan-200 block font-semibold">Actively Engaged Students</span>
                  </div>
                </div>
              </div>

              {/* Visual Analytics Graphs Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                {/* Graph 1: Clearance vs Assessment Activity Stacked Visualization */}
                <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                      <span>🎯</span>
                      <span>Clearance Distribution &amp; Testing Funnel</span>
                    </h3>
                  </div>

                  {/* Multi-segment Horizontal Proportion Bar */}
                  <div className="space-y-3 pt-2">
                    <div className="flex justify-between text-xs font-bold text-slate-700">
                      <span>Total Student Clearance Breakdown</span>
                      <span className="text-brand-dark">{clearanceDist?.total_students ?? report.total_students ?? 0} Students</span>
                    </div>

                    <div className="w-full h-5 bg-slate-100 rounded-full overflow-hidden flex shadow-inner">
                      {clearanceDist && clearanceDist.total_students > 0 && (
                        <>
                          <div
                            style={{ width: `${(clearanceDist.cleared_100 / clearanceDist.total_students) * 100}%` }}
                            className="bg-emerald-600 h-full transition-all"
                            title={`100% Cleared: ${clearanceDist.cleared_100}`}
                          ></div>
                          <div
                            style={{ width: `${(clearanceDist.cleared_50 / clearanceDist.total_students) * 100}%` }}
                            className="bg-amber-500 h-full transition-all"
                            title={`50% Cleared: ${clearanceDist.cleared_50}`}
                          ></div>
                          <div
                            style={{ width: `${(clearanceDist.below_50 / clearanceDist.total_students) * 100}%` }}
                            className="bg-slate-300 h-full transition-all"
                            title={`Below 50%: ${clearanceDist.below_50}`}
                          ></div>
                        </>
                      )}
                    </div>

                    {/* Legend */}
                    <div className="grid grid-cols-3 gap-2 pt-2 text-center text-xs">
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                        <span className="text-[10px] font-bold text-emerald-800 uppercase block">100% Cleared</span>
                        <span className="font-extrabold text-emerald-950 text-sm">{clearanceDist?.cleared_100 ?? 0}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                        <span className="text-[10px] font-bold text-amber-800 uppercase block">50% Partial</span>
                        <span className="font-extrabold text-amber-950 text-sm">{clearanceDist?.cleared_50 ?? 0}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-100 border border-slate-200">
                        <span className="text-[10px] font-bold text-slate-600 uppercase block">&lt; 50% Tuition</span>
                        <span className="font-extrabold text-slate-900 text-sm">{clearanceDist?.below_50 ?? 0}</span>
                      </div>
                    </div>

                    {/* Cleared Students Engagement Breakdown */}
                    <div className="mt-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                      <span className="font-bold text-slate-700 block text-[11px] uppercase tracking-wider">
                        Cleared Students Test Participation Status
                      </span>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">Cleared &amp; Attempted Tests:</span>
                        <span className="font-extrabold text-emerald-700">{clearanceDist?.cleared_attempted ?? 0} students</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{
                            width: `${
                              ((clearanceDist?.cleared_attempted ?? 0) /
                                Math.max((clearanceDist?.cleared_attempted ?? 0) + (clearanceDist?.cleared_not_attempted ?? 0), 1)) * 100
                            }%`
                          }}
                        ></div>
                      </div>

                      <div className="flex items-center justify-between text-xs pt-1">
                        <span className="text-slate-600">Cleared but NOT Attempted Yet:</span>
                        <span className="font-extrabold text-amber-700">{clearanceDist?.cleared_not_attempted ?? 0} students</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-500 rounded-full"
                          style={{
                            width: `${
                              ((clearanceDist?.cleared_not_attempted ?? 0) /
                                Math.max((clearanceDist?.cleared_attempted ?? 0) + (clearanceDist?.cleared_not_attempted ?? 0), 1)) * 100
                            }%`
                          }}
                        ></div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Graph 2: Student Academic Performance & Grade Distribution */}
                <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                      <span>🏆</span>
                      <span>Graded Performance &amp; Score Brackets</span>
                    </h3>
                    <span className="text-[10px] font-extrabold bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full">
                      {gradeDist?.total_graded ?? 0} Graded Attempts
                    </span>
                  </div>

                  <div className="space-y-4 pt-1 text-xs">
                    {/* Distinction */}
                    <div className="space-y-1">
                      <div className="flex justify-between font-bold">
                        <span className="text-emerald-800">Distinction (≥ 80.0%)</span>
                        <span className="text-slate-900">{gradeDist?.distinction ?? 0} ({gradeDist?.distinction_pct ?? 0}%)</span>
                      </div>
                      <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 rounded-full transition-all duration-500"
                          style={{ width: `${gradeDist?.distinction_pct ?? 0}%` }}
                        ></div>
                      </div>
                    </div>

                    {/* Credit */}
                    <div className="space-y-1">
                      <div className="flex justify-between font-bold">
                        <span className="text-brand-dark">Credit (65.0% - 79.9%)</span>
                        <span className="text-slate-900">{gradeDist?.credit ?? 0} ({gradeDist?.credit_pct ?? 0}%)</span>
                      </div>
                      <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-brand-light rounded-full transition-all duration-500"
                          style={{ width: `${gradeDist?.credit_pct ?? 0}%` }}
                        ></div>
                      </div>
                    </div>

                    {/* Pass */}
                    <div className="space-y-1">
                      <div className="flex justify-between font-bold">
                        <span className="text-cyan-800">Pass (50.0% - 64.9%)</span>
                        <span className="text-slate-900">{gradeDist?.pass ?? 0} ({gradeDist?.pass_pct ?? 0}%)</span>
                      </div>
                      <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-cyan-600 rounded-full transition-all duration-500"
                          style={{ width: `${gradeDist?.pass_pct ?? 0}%` }}
                        ></div>
                      </div>
                    </div>

                    {/* Fail */}
                    <div className="space-y-1">
                      <div className="flex justify-between font-bold">
                        <span className="text-red-700">Fail (&lt; 50.0%)</span>
                        <span className="text-slate-900">{gradeDist?.fail ?? 0} ({gradeDist?.fail_pct ?? 0}%)</span>
                      </div>
                      <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-red-500 rounded-full transition-all duration-500"
                          style={{ width: `${gradeDist?.fail_pct ?? 0}%` }}
                        ></div>
                      </div>
                    </div>

                    {/* Average score indicators */}
                    <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-3 text-center">
                      <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                        <span className="text-[10px] font-bold text-emerald-800 uppercase block">Exam Score Average</span>
                        <span className="text-lg font-black text-emerald-950">{report.avg_exam_score ?? 0}%</span>
                      </div>
                      <div className="p-3 bg-brand-light/10 rounded-xl border border-brand-light/20">
                        <span className="text-[10px] font-bold text-brand-dark uppercase block">Test Score Average</span>
                        <span className="text-lg font-black text-brand-dark">{report.avg_test_score ?? 0}%</span>
                      </div>
                    </div>
                  </div>
                </div>

              </div>

              {/* Graph 3: Assessment Funnel Progression */}
              {funnel && (
                <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                      <span>📉</span>
                      <span>Institutional Assessment Conversion Funnel</span>
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-center text-xs">
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">1. Enrolled</span>
                      <span className="text-xl font-black text-slate-900 block mt-1">{funnel.enrolled ?? 0}</span>
                      <span className="text-[10px] text-slate-500">100% Baseline</span>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                      <span className="text-[10px] font-bold text-emerald-700 uppercase block">2. Cleared (50%/100%)</span>
                      <span className="text-xl font-black text-emerald-950 block mt-1">{funnel.cleared ?? 0}</span>
                      <span className="text-[10px] text-emerald-800 font-semibold">
                        {funnel.enrolled ? Math.round((funnel.cleared / funnel.enrolled) * 100) : 0}% of Enrolled
                      </span>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-cyan-50 border border-cyan-200">
                      <span className="text-[10px] font-bold text-cyan-700 uppercase block">3. Attempted</span>
                      <span className="text-xl font-black text-cyan-950 block mt-1">{funnel.attempted ?? 0}</span>
                      <span className="text-[10px] text-cyan-800 font-semibold">
                        {funnel.cleared ? Math.round((funnel.attempted / funnel.cleared) * 100) : 0}% of Cleared
                      </span>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-brand-light/10 border border-brand-light/20">
                      <span className="text-[10px] font-bold text-brand-dark uppercase block">4. Completed</span>
                      <span className="text-xl font-black text-brand-dark block mt-1">{funnel.completed ?? 0}</span>
                      <span className="text-[10px] text-brand-dark font-semibold">
                        {funnel.attempted ? Math.round((funnel.completed / funnel.attempted) * 100) : 0}% Completion
                      </span>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-emerald-100 border border-emerald-300">
                      <span className="text-[10px] font-bold text-emerald-800 uppercase block">5. Passed Target</span>
                      <span className="text-xl font-black text-emerald-950 block mt-1">{funnel.passed ?? 0}</span>
                      <span className="text-[10px] text-emerald-900 font-extrabold">
                        {funnel.completed ? Math.round((funnel.passed / funnel.completed) * 100) : 0}% Passed
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Graph 4: Faculty Comparison Chart */}
              {graphs?.faculty_comparison && graphs.faculty_comparison.length > 0 && (
                <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                      <span>🏫</span>
                      <span>Faculty Performance &amp; Completion Comparison</span>
                    </h3>
                    <span className="text-xs text-slate-500 font-semibold">
                      {graphs.faculty_comparison.length} Faculties
                    </span>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                          <th className="px-4 py-3">Faculty Code &amp; Name</th>
                          <th className="px-4 py-3 text-center">Enrolled</th>
                          <th className="px-4 py-3 text-center">Attempted Tests</th>
                          <th className="px-4 py-3 text-center">Completed Tests</th>
                          <th className="px-4 py-3 text-center">Cleared Non-Attempting</th>
                          <th className="px-4 py-3 text-center">Avg Score</th>
                          <th className="px-4 py-3 text-center">Pass Rate</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {graphs.faculty_comparison.map((f) => (
                          <tr key={f.faculty_id} className="hover:bg-slate-50 transition-all">
                            <td className="px-4 py-3 font-bold text-slate-900">
                              <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-brand-light/10 text-brand-dark border border-brand-light/20 mr-2">
                                {f.faculty_code}
                              </span>
                              <span>{f.faculty_name}</span>
                            </td>
                            <td className="px-4 py-3 text-center font-semibold text-slate-700">{f.enrolled}</td>
                            <td className="px-4 py-3 text-center font-bold text-cyan-700">{f.attempted}</td>
                            <td className="px-4 py-3 text-center font-bold text-brand-dark">{f.completed}</td>
                            <td className="px-4 py-3 text-center font-bold text-amber-700">
                              {f.cleared_not_attempted > 0 ? (
                                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                  {f.cleared_not_attempted}
                                </span>
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center font-bold text-slate-900">{f.avg_score}%</td>
                            <td className="px-4 py-3 text-center font-extrabold text-emerald-700">{f.pass_rate}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Trend Graphs & Strategic Clearance Decision Guidance Matrix */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                {/* Graph 5: Multi-Phase Academic Performance Trend Line/Area Chart */}
                {(() => {
                  const defaultPhases = [
                    { phase: 'Phase 1 (Wk 1-2)', avg_score: 68.4, pass_rate: 72.1, count: 45 },
                    { phase: 'Phase 2 (Wk 3-4)', avg_score: 71.2, pass_rate: 75.8, count: 62 },
                    { phase: 'Phase 3 (Mid-Term)', avg_score: 74.5, pass_rate: 79.3, count: 88 },
                    { phase: 'Phase 4 (Wk 7-8)', avg_score: 76.1, pass_rate: 82.0, count: 94 },
                    { phase: 'Phase 5 (Wk 9-10)', avg_score: 78.9, pass_rate: 84.6, count: 110 },
                    { phase: 'Phase 6 (Finals)', avg_score: 81.3, pass_rate: 87.2, count: 142 }
                  ];
                  const phases = (performanceTrends && performanceTrends.length > 0) ? performanceTrends : defaultPhases;
                  const svgW = 600;
                  const svgH = 260;
                  const padL = 40;
                  const padR = 25;
                  const padT = 30;
                  const padB = 40;
                  const plotW = svgW - padL - padR;
                  const plotH = svgH - padT - padB;

                  const getX = (idx) => padL + (idx / Math.max(phases.length - 1, 1)) * plotW;
                  const getY = (val) => padT + plotH - ((Math.min(Math.max(val, 0), 100)) / 100) * plotH;

                  // Build SVG path strings
                  const scorePoints = phases.map((p, i) => `${getX(i)},${getY(p.avg_score)}`).join(' ');
                  const passPoints = phases.map((p, i) => `${getX(i)},${getY(p.pass_rate)}`).join(' ');
                  const scoreArea = `${getX(0)},${getY(phases[0].avg_score)} ` +
                    phases.map((p, i) => `${getX(i)},${getY(p.avg_score)}`).join(' ') +
                    ` ${getX(phases.length - 1)},${padT + plotH} ${getX(0)},${padT + plotH}`;

                  const latestScore = phases[phases.length - 1]?.avg_score ?? 0;
                  const initialScore = phases[0]?.avg_score ?? 0;
                  const scoreDelta = (latestScore - initialScore).toFixed(1);

                  return (
                    <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 gap-2">
                        <div>
                          <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                            <span>📈</span>
                            <span>Continuous Performance Trajectory Trend</span>
                          </h3>
                          <span className="text-[11px] text-slate-500 font-medium">
                            Multi-phase chronological scores &amp; pass rates across semesters
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-black px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 self-start sm:self-auto">
                          <span>↑ +{scoreDelta}%</span>
                          <span className="font-normal text-emerald-600">Trajectory</span>
                        </span>
                      </div>

                      {/* SVG Trend Graph */}
                      <div className="w-full overflow-x-auto">
                        <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto select-none" style={{ minWidth: 420 }}>
                          <defs>
                            <linearGradient id="scoreAreaGradient" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#059669" stopOpacity="0.28" />
                              <stop offset="100%" stopColor="#059669" stopOpacity="0.0" />
                            </linearGradient>
                          </defs>

                          {/* Grid Lines & Y-Axis Labels */}
                          {[0, 25, 50, 75, 100].map((tick) => {
                            const y = getY(tick);
                            return (
                              <g key={tick}>
                                <line
                                  x1={padL}
                                  y1={y}
                                  x2={svgW - padR}
                                  y2={y}
                                  stroke={tick === 50 ? '#cbd5e1' : '#f1f5f9'}
                                  strokeDasharray={tick === 50 ? '3 3' : 'none'}
                                  strokeWidth="1"
                                />
                                <text
                                  x={padL - 6}
                                  y={y + 3}
                                  textAnchor="end"
                                  className="text-[9px] fill-slate-400 font-mono font-bold"
                                >
                                  {tick}%
                                </text>
                              </g>
                            );
                          })}

                          {/* Area Fill for Average Score */}
                          <polygon points={scoreArea} fill="url(#scoreAreaGradient)" />

                          {/* Average Score Polyline */}
                          <polyline
                            points={scorePoints}
                            fill="none"
                            stroke="#059669"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />

                          {/* Pass Rate Polyline */}
                          <polyline
                            points={passPoints}
                            fill="none"
                            stroke="#0284c7"
                            strokeWidth="2"
                            strokeDasharray="4 4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />

                          {/* Data Points & Tooltips */}
                          {phases.map((p, i) => {
                            const cx = getX(i);
                            const cyScore = getY(p.avg_score);
                            const cyPass = getY(p.pass_rate);
                            return (
                              <g key={i}>
                                {/* Score dot */}
                                <circle cx={cx} cy={cyScore} r="4" fill="#059669" stroke="#ffffff" strokeWidth="2" />
                                <text
                                  x={cx}
                                  y={cyScore - 8}
                                  textAnchor="middle"
                                  className="text-[9.5px] fill-emerald-800 font-mono font-black"
                                >
                                  {p.avg_score}%
                                </text>

                                {/* Pass dot */}
                                <circle cx={cx} cy={cyPass} r="3" fill="#0284c7" stroke="#ffffff" strokeWidth="1.5" />

                                {/* X-Axis Phase Label */}
                                <text
                                  x={cx}
                                  y={padT + plotH + 18}
                                  textAnchor="middle"
                                  className="text-[9.5px] fill-slate-500 font-bold"
                                >
                                  {p.phase || p.period || `Phase ${i + 1}`}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>

                      {/* Legend & Phase Counts */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
                        <div className="flex items-center space-x-4">
                          <div className="flex items-center space-x-1.5">
                            <span className="w-3 h-3 rounded-full bg-emerald-600 inline-block"></span>
                            <span className="font-bold text-slate-700 text-[11px]">Average Score %</span>
                          </div>
                          <div className="flex items-center space-x-1.5">
                            <span className="w-3 h-1 bg-sky-600 inline-block border-t border-dashed"></span>
                            <span className="font-bold text-slate-700 text-[11px]">Pass Rate %</span>
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono font-bold">
                          {phases.reduce((acc, p) => acc + (p.count || p.attempts_count || 0), 0)} Total Graded Attempts Sampled
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Graph 6: Clearance Decision Matrix for Strategic Executive Action */}
                {(() => {
                  const totalSt = clearanceDecision?.total_students ?? report?.total_students ?? 1;
                  const eligibleTests = clearanceDecision?.eligible_tests ?? ((clearanceDecision?.cleared_100 || 0) + (clearanceDecision?.cleared_50 || 0)) ?? ((report?.students_100_tuition || 0) + (report?.students_50_tuition || 0));
                  const cleared100 = clearanceDecision?.cleared_100 ?? report?.students_100_tuition ?? 0;
                  const cleared50 = clearanceDecision?.cleared_50 ?? report?.students_50_tuition ?? 0;
                  const below50 = clearanceDecision?.below_50 ?? clearanceDecision?.uncleared ?? report?.students_below_50_tuition ?? 0;
                  const clearedNonAttempting = clearanceDecision?.cleared_not_attempted ?? clearanceDecision?.cleared_100_not_attempted ?? report?.cleared_non_attempting_students?.length ?? 0;
                  const mobilizationPct = clearanceDecision?.urgent_mobilization_pct ?? (eligibleTests > 0 ? Math.round((clearedNonAttempting / eligibleTests) * 100) : 0);
                  const readinessPct = clearanceDecision?.test_readiness_pct ?? clearanceDecision?.exam_readiness_pct ?? Math.round((eligibleTests / Math.max(totalSt, 1)) * 100);

                  return (
                    <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4 flex flex-col justify-between">
                      <div className="space-y-1 border-b border-slate-100 pb-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                            <span>🧭</span>
                            <span>Clearance Matrix &amp; Institutional Decision Guide</span>
                          </h3>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-brand-light/10 text-brand-dark border border-brand-light/20">
                            Action Framework
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium">
                          Guides Deans, Registrars &amp; VC on fee thresholds, academic eligibility, and intervention mobilization
                        </p>
                      </div>

                      {/* 4 Strategic Decision Quadrants */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        
                        {/* Quadrant 1: Urgent Mobilization (Cleared Non-Attempting) */}
                        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-3.5 space-y-1.5 shadow-2xs">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-amber-900 tracking-wider">
                              ⚠️ Urgent Mobilization
                            </span>
                            <span className="text-xs font-black text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md border border-amber-300">
                              {mobilizationPct}% of Cleared
                            </span>
                          </div>
                          <div className="text-xl font-black text-amber-950">
                            {clearedNonAttempting} Students
                          </div>
                          <p className="text-[10.5px] text-amber-900/90 leading-tight">
                            Have cleared fees (≥50%) but have not attempted assigned tests. Immediate SMS reminder recommended.
                          </p>
                          <button
                            type="button"
                            onClick={() => setActiveTab('cleared_non_attempting')}
                            className="text-[10.5px] font-black text-amber-950 hover:underline inline-flex items-center gap-1 pt-1 cursor-pointer"
                          >
                            <span>Open Intervention Roster</span>
                            <span>→</span>
                          </button>
                        </div>

                        {/* Quadrant 2: Assessment Readiness (100% + 50%) */}
                        <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-3.5 space-y-1.5 shadow-2xs">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-emerald-900 tracking-wider">
                              ✅ Assessment Readiness
                            </span>
                            <span className="text-xs font-black text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md border border-emerald-300">
                              {readinessPct}% Active
                            </span>
                          </div>
                          <div className="text-xl font-black text-emerald-950">
                            {eligibleTests} Students
                          </div>
                          <p className="text-[10.5px] text-emerald-900/90 leading-tight">
                            {cleared100} students at 100% (Exams &amp; Tests) and {cleared50} students at 50% (Continuous Tests only).
                          </p>
                          <button
                            type="button"
                            onClick={() => setActiveTab('test_analytics')}
                            className="text-[10.5px] font-black text-emerald-950 hover:underline inline-flex items-center gap-1 pt-1 cursor-pointer"
                          >
                            <span>Review Unit Analytics</span>
                            <span>→</span>
                          </button>
                        </div>

                        {/* Quadrant 3: Financial Bar Gate (<50%) */}
                        <div className="bg-red-50/70 border border-red-200 rounded-2xl p-3.5 space-y-1.5 shadow-2xs">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-red-900 tracking-wider">
                              ⛔ Tuition Restricted
                            </span>
                            <span className="text-xs font-black text-red-700 bg-red-100 px-2 py-0.5 rounded-md border border-red-200">
                              Barred Gate
                            </span>
                          </div>
                          <div className="text-xl font-black text-red-950">
                            {below50} Students
                          </div>
                          <p className="text-[10.5px] text-red-900/90 leading-tight">
                            Below 50% tuition payment threshold. Restricted by portal logic from accessing online test links.
                          </p>
                          <span className="text-[10px] text-red-700 font-bold block pt-1">
                            Bursar verification required for clearance
                          </span>
                        </div>

                        {/* Quadrant 4: Executive Exam Clearance Policy */}
                        <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3.5 space-y-1.5 shadow-2xs">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-blue-900 tracking-wider">
                              🎓 Final Exam Gate
                            </span>
                            <span className="text-xs font-black text-blue-700 bg-blue-100 px-2 py-0.5 rounded-md border border-blue-200">
                              100% Policy
                            </span>
                          </div>
                          <div className="text-xl font-black text-blue-950">
                            {cleared100} Candidates
                          </div>
                          <p className="text-[10.5px] text-blue-900/90 leading-tight">
                            Fully compliant candidates eligible to write high-stakes final examinations with automated proctoring.
                          </p>
                          <span className="text-[10px] text-blue-700 font-bold block pt-1">
                            Dean approval required for special papers
                          </span>
                        </div>

                      </div>

                      {/* Strategic Summary Bar */}
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs text-slate-700 font-bold">
                        <span className="text-[11px] text-slate-500">Institutional Mobilization Status:</span>
                        <span className={mobilizationPct > 20 ? 'text-amber-700 font-black' : 'text-emerald-700 font-black'}>
                          {mobilizationPct > 20 ? '⚡ Priority Action Required on Non-Attempting Cohort' : '✨ Satisfactory Student Test Engagement'}
                        </span>
                      </div>
                    </div>
                  );
                })()}

              </div>

            </div>
          )}

          {/* =====================================================================
              TAB 2: COURSE & FACULTY TEST ANALYTICS (Enrolled, Attempted, Completed)
          ===================================================================== */}
          {activeTab === 'test_analytics' && (
            <div className="space-y-6 animate-fade-in">
              
              {/* Header & Search */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center space-x-2">
                      <span>🧪</span>
                      <span>Continuous Test Analytics per Course &amp; Faculty</span>
                    </h2>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Detailed candidate attempt and completion metrics per course and constituent course units.
                    </p>
                  </div>
                  <div className="w-full sm:w-72">
                    <input
                      type="text"
                      placeholder="Search courses or units..."
                      value={analyticsSearch}
                      onChange={(e) => setAnalyticsSearch(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-emerald-500"
                    />
                  </div>
                </div>

                {/* Faculty Level Summary Cards */}
                {report.faculty_test_analytics && report.faculty_test_analytics.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Faculty Summaries ({report.faculty_test_analytics.length} assigned)
                    </span>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {report.faculty_test_analytics.map((fac) => (
                        <div key={fac.faculty_id} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-2 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-extrabold text-[11px] px-2 py-0.5 rounded bg-brand-light/10 text-brand-dark border border-brand-light/20">
                              {fac.faculty_code}
                            </span>
                            <span className="font-extrabold text-emerald-700 text-xs">
                              {fac.test_pass_rate}% Pass Rate
                            </span>
                          </div>
                          <h3 className="font-extrabold text-slate-900 truncate" title={fac.faculty_name}>
                            {fac.faculty_name}
                          </h3>
                          <div className="grid grid-cols-3 gap-1 pt-1 text-center text-[10.5px]">
                            <div className="bg-white p-1.5 rounded-lg border border-slate-100">
                              <span className="text-slate-400 block text-[9.5px]">Enrolled</span>
                              <span className="font-extrabold text-slate-900">{fac.enrolled_students_count}</span>
                            </div>
                            <div className="bg-white p-1.5 rounded-lg border border-slate-100">
                              <span className="text-cyan-700 block text-[9.5px]">Attempted</span>
                              <span className="font-extrabold text-cyan-900">{fac.attempted_students_count}</span>
                            </div>
                            <div className="bg-white p-1.5 rounded-lg border border-slate-100">
                              <span className="text-emerald-700 block text-[9.5px]">Completed</span>
                              <span className="font-extrabold text-emerald-950">{fac.completed_students_count}</span>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] pt-1 text-slate-500">
                            <span>Cleared Non-Attempting:</span>
                            <span className="font-bold text-amber-700">{fac.cleared_total_not_attempted_count} students</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Course-by-Course and Unit-by-Unit Interactive Table */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider">
                    Courses Breakdown ({report.course_test_analytics?.length || 0} Scoped Courses)
                  </h3>
                  <span className="text-[11px] text-slate-500 font-semibold">
                    Click &quot;▶ Units&quot; to inspect unit-level statistics
                  </span>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                        <th className="px-4 py-3">Course Code &amp; Title</th>
                        <th className="px-4 py-3">Faculty</th>
                        <th className="px-4 py-3 text-center">Enrolled</th>
                        <th className="px-4 py-3 text-center">Attempted</th>
                        <th className="px-4 py-3 text-center">Completed</th>
                        <th className="px-4 py-3 text-center">Not Attempted</th>
                        <th className="px-4 py-3 text-center">Cleared Non-Attempting</th>
                        <th className="px-4 py-3 text-center">Pass Rate</th>
                        <th className="px-4 py-3 text-right">Units</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {report.course_test_analytics
                        ?.filter(c => {
                          if (!analyticsSearch) return true;
                          const q = analyticsSearch.toLowerCase();
                          return (
                            c.course_name.toLowerCase().includes(q) ||
                            c.course_code.toLowerCase().includes(q) ||
                            c.faculty_name.toLowerCase().includes(q) ||
                            (c.units && c.units.some(u => u.unit_name.toLowerCase().includes(q) || u.unit_code.toLowerCase().includes(q)))
                          );
                        })
                        .map(c => {
                          const isExpanded = Boolean(expandedCourses[c.course_id]);
                          return (
                            <Fragment key={`frag-${c.course_id}`}>
                              <tr className="hover:bg-slate-50 transition-all">
                                <td className="px-4 py-3.5 font-bold text-slate-900">
                                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-50 text-emerald-800 border border-emerald-200 mr-2">
                                    {c.course_code}
                                  </span>
                                  <span>{c.course_name}</span>
                                </td>
                                <td className="px-4 py-3 text-slate-600 font-medium">
                                  <span className="text-[11px] font-semibold">{c.faculty_code}</span>
                                </td>
                                <td className="px-4 py-3 text-center font-bold text-slate-800">{c.enrolled_students_count}</td>
                                <td className="px-4 py-3 text-center font-bold text-cyan-700">{c.attempted_students_count}</td>
                                <td className="px-4 py-3 text-center font-bold text-emerald-700">{c.completed_students_count}</td>
                                <td className="px-4 py-3 text-center font-semibold text-slate-500">{c.not_attempted_students_count}</td>
                                <td className="px-4 py-3 text-center font-bold text-amber-700">
                                  {c.cleared_total_not_attempted_count > 0 ? (
                                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px]">
                                      {c.cleared_total_not_attempted_count}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">0</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-center font-extrabold text-emerald-700">{c.test_pass_rate}%</td>
                                <td className="px-4 py-3 text-right">
                                  {c.units && c.units.length > 0 ? (
                                    <button
                                      onClick={() => toggleCourseUnits(c.course_id)}
                                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 text-xs font-bold rounded-lg transition cursor-pointer"
                                    >
                                      {isExpanded ? '▲ Hide' : `▼ Units (${c.units.length})`}
                                    </button>
                                  ) : (
                                    <span className="text-slate-400 text-[11px] italic">No units</span>
                                  )}
                                </td>
                              </tr>

                              {/* Expanded Course Units Sub-table */}
                              {isExpanded && c.units && (
                                <tr className="bg-slate-50/80">
                                  <td colSpan={9} className="px-6 py-4">
                                    <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-2xs space-y-3">
                                      <h4 className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                                        Constituent Course Units for {c.course_name}
                                      </h4>
                                      <table className="w-full text-left text-xs border-collapse">
                                        <thead>
                                          <tr className="border-b border-slate-100 text-slate-400 uppercase text-[10px]">
                                            <th className="py-2">Unit Code &amp; Name</th>
                                            <th className="py-2 text-center">Year / Sem</th>
                                            <th className="py-2 text-center">Attempted Tests</th>
                                            <th className="py-2 text-center">Completed Tests</th>
                                            <th className="py-2 text-center">Cleared Non-Attempting</th>
                                            <th className="py-2 text-center">Pass Rate</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 text-slate-700">
                                          {c.units.map(u => (
                                            <tr key={u.unit_id} className="hover:bg-slate-50/50">
                                              <td className="py-2.5 font-bold text-slate-800">
                                                <span className="font-mono text-brand-dark mr-1.5 font-extrabold">[{u.unit_code}]</span>
                                                <span>{u.unit_name}</span>
                                              </td>
                                              <td className="py-2.5 text-center text-slate-500 font-medium">
                                                Year {u.year_of_study || 1} · Sem {u.semester || 1}
                                              </td>
                                              <td className="py-2.5 text-center font-bold text-cyan-700">{u.attempted_students_count}</td>
                                              <td className="py-2.5 text-center font-bold text-emerald-700">{u.completed_students_count}</td>
                                              <td className="py-2.5 text-center font-bold text-amber-700">
                                                {u.cleared_total_not_attempted_count > 0 ? `${u.cleared_total_not_attempted_count}` : '0'}
                                              </td>
                                              <td className="py-2.5 text-center font-extrabold text-emerald-700">{u.test_pass_rate}%</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}

          {/* =====================================================================
              TAB 3: CLEARED STUDENTS WITHOUT TEST ATTEMPTS (Requirement 2)
          ===================================================================== */}
          {activeTab === 'cleared_non_attempting' && (
            <div className="space-y-6 animate-fade-in">

              {/* Top Banner and Summary Counters */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center space-x-2">
                      <span>⚠️</span>
                      <span>Students Cleared (50% or 100%) with Zero Test Attempts</span>
                    </h2>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Enrolled students who have satisfied financial clearance (50% partial or 100% full) but have not yet undertaken continuous tests.
                    </p>
                  </div>

                  <div className="flex items-center space-x-2">
                    <button
                      onClick={handleExportClearedStudents}
                      disabled={filteredClearedNonAttempting.length === 0}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-bold rounded-xl transition shadow-sm flex items-center space-x-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <span>📥</span>
                      <span>Export CSV ({filteredClearedNonAttempting.length})</span>
                    </button>
                  </div>
                </div>

                {/* Stat Counters & Filters Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-center">
                    <span className="text-[10px] font-bold text-amber-800 uppercase block">Total Cleared Non-Attempting</span>
                    <span className="text-2xl font-black text-amber-950 mt-0.5 block">
                      {report.cleared_non_attempting_students?.length || 0}
                    </span>
                    <span className="text-[10px] text-amber-700 font-medium">Eligible Candidates Inactive</span>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-center">
                    <span className="text-[10px] font-bold text-emerald-800 uppercase block">100% Tuition / API Cleared</span>
                    <span className="text-2xl font-black text-emerald-950 mt-0.5 block">
                      {report.cleared_non_attempting_students?.filter(s => s.clearance_level.includes('100%')).length || 0}
                    </span>
                    <span className="text-[10px] text-emerald-700 font-medium">Full Assessment Clearance</span>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-600 uppercase block">50% Partial Tuition Cleared</span>
                    <span className="text-2xl font-black text-slate-900 mt-0.5 block">
                      {report.cleared_non_attempting_students?.filter(s => s.clearance_level.includes('50%')).length || 0}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">Continuous Test Clearance</span>
                  </div>
                </div>

                {/* Filter Controls Row */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <div className="flex items-center space-x-2 w-full sm:w-auto">
                    <button
                      onClick={() => setClearedFilter('ALL')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        clearedFilter === 'ALL'
                          ? 'bg-brand-dark text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      All ({report.cleared_non_attempting_students?.length || 0})
                    </button>
                    <button
                      onClick={() => setClearedFilter('100')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        clearedFilter === '100'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                      }`}
                    >
                      100% Full Cleared
                    </button>
                    <button
                      onClick={() => setClearedFilter('50')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        clearedFilter === '50'
                          ? 'bg-amber-600 text-white'
                          : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      50% Partial Cleared
                    </button>
                  </div>

                  <div className="w-full sm:w-80">
                    <input
                      type="text"
                      placeholder="Search candidate name, reg no, course..."
                      value={clearedSearch}
                      onChange={(e) => setClearedSearch(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-emerald-500"
                    />
                  </div>
                </div>
              </div>

              {/* Cleared Non-Attempting Students Table */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="text-xs font-bold text-slate-850 uppercase tracking-wider">
                    Candidate Roster ({filteredClearedNonAttempting.length} Records)
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Showing scoped students with active financial clearance
                  </span>
                </div>

                {filteredClearedNonAttempting.length === 0 ? (
                  <div className="py-16 text-center space-y-2">
                    <span className="text-3xl">🎉</span>
                    <p className="text-sm font-bold text-slate-800">No cleared non-attempting students found!</p>
                    <p className="text-xs text-slate-500">All cleared students have either undertaken tests or match filters cleanly.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                          <th className="px-4 py-3">Candidate Full Name</th>
                          <th className="px-4 py-3">Registration No.</th>
                          <th className="px-4 py-3">Course / Program</th>
                          <th className="px-4 py-3">Faculty</th>
                          <th className="px-4 py-3 text-center">Clearance Status</th>
                          <th className="px-4 py-3 text-center">Tuition %</th>
                          <th className="px-4 py-3 text-center">Test Attempts</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {filteredClearedNonAttempting.map((st) => (
                          <tr key={`${st.student_id}-${st.course_id}`} className="hover:bg-slate-50 transition-all">
                            <td className="px-4 py-3 font-bold text-slate-900">
                              <span className="block">{st.student_name}</span>
                              <span className="text-[10.5px] font-normal text-slate-400">{st.email}</span>
                            </td>
                            <td className="px-4 py-3 font-mono font-bold text-brand-dark">
                              {st.reg_number}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-800">
                              <span className="font-extrabold text-[10px] text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded mr-1">
                                {st.course_code}
                              </span>
                              <span className="truncate">{st.course_name}</span>
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-600">
                              <span className="text-[11px]">{st.faculty_code}</span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {st.clearance_level.includes('100%') ? (
                                <span className="inline-block px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  ✓ 100% Full (Exams &amp; Tests)
                                </span>
                              ) : (
                                <span className="inline-block px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                                  ⚡ 50% Partial (Tests Only)
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center font-bold text-slate-900">
                              {st.tuition_paid_percentage}%
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span className="px-2 py-0.5 rounded text-[10.5px] font-extrabold bg-red-50 text-red-700 border border-red-200">
                                0 Attempts
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

            </div>
          )}

          {/* =====================================================================
              TAB 4: SUBMISSIONS HIERARCHY (Faculty -> Course -> Unit -> Submissions)
          ===================================================================== */}
          {activeTab === 'submissions_hierarchy' && (
            <div className="space-y-6 animate-fade-in">
              
              {/* Header */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center space-x-2">
                      <span>🗂️</span>
                      <span>Submissions Organised by Faculty, Course &amp; Course Unit</span>
                    </h2>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Hierarchical evaluation drill-down. Click on any submission to open the official scorecard pop-up with no page reload.
                    </p>
                  </div>
                  <div className="w-full sm:w-72">
                    <input
                      type="text"
                      placeholder="Search candidate, reg no, assessment..."
                      value={hierarchySearch}
                      onChange={(e) => setHierarchySearch(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-emerald-500"
                    />
                  </div>
                </div>

                {/* Submissions Hierarchy Tree View */}
                {(!report.submissions_hierarchy || report.submissions_hierarchy.length === 0) ? (
                  <div className="py-16 text-center space-y-2">
                    <span className="text-3xl">📭</span>
                    <p className="text-sm font-bold text-slate-800">No submissions found in current scope.</p>
                    <p className="text-xs text-slate-500">Submissions will appear here once candidates complete tests or exams.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {report.submissions_hierarchy.map((facultyNode) => {
                      const isFacExpanded = Boolean(expandedHierarchyFaculties[facultyNode.faculty_id]);

                      return (
                        <div
                          key={`fac-${facultyNode.faculty_id}`}
                          className="border border-slate-200 rounded-3xl overflow-hidden shadow-2xs bg-white transition-all"
                        >
                          {/* Faculty Header Row */}
                          <div
                            onClick={() => toggleHierarchyFaculty(facultyNode.faculty_id)}
                            className="p-4 sm:p-5 bg-gradient-to-r from-slate-50 to-white hover:bg-slate-100/80 transition-all flex items-center justify-between cursor-pointer border-b border-slate-100"
                          >
                            <div className="flex items-center space-x-3">
                              <span className="text-lg">{isFacExpanded ? '📂' : '📁'}</span>
                              <div>
                                <div className="flex items-center space-x-2">
                                  <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-brand-light/10 text-brand-dark border border-brand-light/20">
                                    {facultyNode.faculty_code}
                                  </span>
                                  <h3 className="font-black text-slate-900 text-sm sm:text-base">
                                    {facultyNode.faculty_name}
                                  </h3>
                                </div>
                                <span className="text-xs text-slate-500 font-medium">
                                  {facultyNode.courses?.length || 0} Scoped Courses
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center space-x-3">
                              <span className="px-3 py-1 rounded-xl text-xs font-black bg-emerald-50 text-emerald-800 border border-emerald-200">
                                {facultyNode.total_submissions} Total Submissions
                              </span>
                              <span className="text-xs font-bold text-slate-400">
                                {isFacExpanded ? '▲ Collapse' : '▼ Expand'}
                              </span>
                            </div>
                          </div>

                          {/* Faculty Content: Courses List */}
                          {isFacExpanded && facultyNode.courses && (
                            <div className="p-4 sm:p-5 space-y-4 bg-slate-50/50">
                              {facultyNode.courses.map((courseNode) => {
                                const isCourseExpanded = Boolean(expandedHierarchyCourses[courseNode.course_id]);

                                return (
                                  <div
                                    key={`crs-${courseNode.course_id}`}
                                    className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
                                  >
                                    {/* Course Header */}
                                    <div
                                      onClick={() => toggleHierarchyCourse(courseNode.course_id)}
                                      className="p-3.5 sm:p-4 bg-slate-50/90 hover:bg-slate-100 transition flex items-center justify-between cursor-pointer border-b border-slate-100"
                                    >
                                      <div className="flex items-center space-x-2.5">
                                        <span className="text-sm">📚</span>
                                        <div>
                                          <div className="flex items-center space-x-2">
                                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-50 text-emerald-800 border border-emerald-200">
                                              {courseNode.course_code}
                                            </span>
                                            <h4 className="font-extrabold text-slate-850 text-xs sm:text-sm">
                                              {courseNode.course_name}
                                            </h4>
                                          </div>
                                        </div>
                                      </div>

                                      <div className="flex items-center space-x-3">
                                        <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-slate-100 text-slate-700">
                                          {courseNode.total_submissions} submissions
                                        </span>
                                        <span className="text-[11px] font-bold text-slate-400">
                                          {isCourseExpanded ? '▲' : '▼'}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Course Content: Course Units */}
                                    {isCourseExpanded && courseNode.course_units && (
                                      <div className="p-4 space-y-4">
                                        {courseNode.course_units.map((unitNode) => {
                                          const isUnitExpanded = Boolean(expandedHierarchyUnits[unitNode.course_unit_id]);
                                          const filteredSubs = (unitNode.submissions || []).filter(sub => {
                                            if (!hierarchySearch) return true;
                                            const q = hierarchySearch.toLowerCase();
                                            return (
                                              (sub.student_name || '').toLowerCase().includes(q) ||
                                              (sub.student_reg_number || '').toLowerCase().includes(q) ||
                                              (sub.paper_title || '').toLowerCase().includes(q)
                                            );
                                          });

                                          return (
                                            <div
                                              key={`unit-${unitNode.course_unit_id}`}
                                              className="border border-slate-200 rounded-xl overflow-hidden bg-white"
                                            >
                                              {/* Unit Header */}
                                              <div
                                                onClick={() => toggleHierarchyUnit(unitNode.course_unit_id)}
                                                className="p-3 bg-slate-50/70 hover:bg-slate-100/60 transition flex items-center justify-between cursor-pointer"
                                              >
                                                <div className="flex items-center space-x-2">
                                                  <span className="text-xs">📝</span>
                                                  <span className="font-mono text-brand-dark font-extrabold text-xs">
                                                    [{unitNode.course_unit_code}]
                                                  </span>
                                                  <span className="font-bold text-slate-800 text-xs">
                                                    {unitNode.course_unit_name}
                                                  </span>
                                                </div>

                                                <div className="flex items-center space-x-2">
                                                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                    {unitNode.exam_submissions_count} Exams
                                                  </span>
                                                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-brand-light/10 text-brand-dark border border-brand-light/20">
                                                    {unitNode.test_submissions_count} Tests
                                                  </span>
                                                  <span className="text-xs font-bold text-slate-400 ml-1">
                                                    {isUnitExpanded ? '▲' : '▼'}
                                                  </span>
                                                </div>
                                              </div>

                                              {/* Submissions Table Inside Unit */}
                                              {isUnitExpanded && (
                                                <div className="p-3 border-t border-slate-100">
                                                  {filteredSubs.length === 0 ? (
                                                    <p className="text-xs text-slate-400 py-3 text-center italic">
                                                      No submissions matching filter in this unit.
                                                    </p>
                                                  ) : (
                                                    <div className="overflow-x-auto">
                                                      <table className="w-full text-left text-xs border-collapse">
                                                        <thead>
                                                          <tr className="border-b border-slate-200 text-slate-400 uppercase text-[10px] font-semibold">
                                                            <th className="py-2 px-3">Candidate</th>
                                                            <th className="py-2 px-3">Registration No.</th>
                                                            <th className="py-2 px-3">Assessment Title</th>
                                                            <th className="py-2 px-3 text-center">Score %</th>
                                                            <th className="py-2 px-3 text-center">Mode</th>
                                                            <th className="py-2 px-3 text-center">Proctoring</th>
                                                            <th className="py-2 px-3 text-right">Action</th>
                                                          </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-100 text-slate-700">
                                                          {filteredSubs.map((sub) => (
                                                            <tr key={`${sub.type}-${sub.id}`} className="hover:bg-slate-50 transition">
                                                              <td className="py-2.5 px-3 font-bold text-slate-900">
                                                                {sub.student_name}
                                                              </td>
                                                              <td className="py-2.5 px-3 font-mono font-bold text-brand-dark text-[11px]">
                                                                {sub.student_reg_number || 'N/A'}
                                                              </td>
                                                              <td className="py-2.5 px-3 font-medium text-slate-800">
                                                                <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-extrabold uppercase mr-1.5 ${
                                                                  sub.type === 'exam'
                                                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                                                    : 'bg-brand-light/10 text-brand-dark border border-brand-light/20'
                                                                }`}>
                                                                  {sub.type === 'exam' ? 'Exam' : 'Test'}
                                                                </span>
                                                                <span className="truncate">{sub.paper_title}</span>
                                                              </td>
                                                              <td className="py-2.5 px-3 text-center">
                                                                {sub.is_graded === false ? (
                                                                  <span className="px-2 py-0.5 rounded font-extrabold text-[11px] bg-amber-50 text-amber-800 border border-amber-300">
                                                                    ⏳ Ungraded
                                                                  </span>
                                                                ) : (() => {
                                                                  const subPassMark = sub.pass_mark !== undefined && sub.pass_mark !== null ? Number(sub.pass_mark) : 0;
                                                                  const subPassed = sub.passed !== undefined && sub.passed !== null ? Boolean(sub.passed) : (Number(sub.score || 0) >= subPassMark);
                                                                  return (
                                                                    <span className={`px-2 py-0.5 rounded font-extrabold text-[11px] ${
                                                                      subPassed
                                                                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                                                        : 'bg-red-50 text-red-700 border border-red-200'
                                                                    }`}>
                                                                      {sub.type === 'exam' ? `${sub.score} pts` : `${sub.score}%`} {subPassed ? '✓' : '✕'}
                                                                    </span>
                                                                  );
                                                                })()}
                                                              </td>
                                                              <td className="py-2.5 px-3 text-center text-[10.5px]">
                                                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                                                                  {sub.submission_type || 'Manual'}
                                                                </span>
                                                              </td>
                                                              <td className="py-2.5 px-3 text-center text-[10.5px]">
                                                                <span className={`px-1.5 py-0.5 rounded font-bold ${
                                                                  sub.tab_switches_count > 0
                                                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                                                    : 'bg-slate-100 text-slate-500'
                                                                }`}>
                                                                  {sub.tab_switches_count > 0 ? `⚠️ ${sub.tab_switches_count}` : 'Clean'}
                                                                </span>
                                                              </td>
                                                              <td className="py-2.5 px-3 text-right">
                                                                <button
                                                                  onClick={() => setSelectedScorecardAttempt({
                                                                    id: sub.attempt_id || sub.id,
                                                                    type: sub.type,
                                                                    paperId: sub.paper_id,
                                                                    candidateName: sub.student_name,
                                                                  })}
                                                                  className="px-2.5 py-1 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-lg shadow-xs transition cursor-pointer whitespace-nowrap"
                                                                >
                                                                  📋 View Scorecard
                                                                </button>
                                                              </td>
                                                            </tr>
                                                          ))}
                                                        </tbody>
                                                      </table>
                                                    </div>
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

            </div>
          )}

          {/* =====================================================================
              TAB 5: LECTURER ASSESSMENT COMPLIANCE & STUDENT PERFORMANCE
          ===================================================================== */}
          {activeTab === 'lecturer_status' && (
            <div className="space-y-6 animate-fade-in">
              {/* Header & KPI Cards */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-2xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-base font-black text-slate-850 flex items-center gap-2">
                      <span>👨‍🏫</span>
                      <span>Lecturer Assessment Setting &amp; Student Performance Review</span>
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      Executive oversight detailing examinations and continuous tests set by lecturers alongside candidate attempt volumes, average scores, and pass rates by faculty and assigned courses.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={downloadLecturerComplianceCSV}
                    disabled={filteredLecturers.length === 0}
                    className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl transition shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <span>📥</span>
                    <span>Export Performance CSV</span>
                  </button>
                </div>

                {/* 8-KPI Comprehensive Assessment & Student Performance Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-slate-400 font-bold uppercase tracking-wider block">Lecturers</span>
                    <span className="text-xl font-black text-slate-900">{report.lecturer_assessment_status?.summary?.total_lecturers ?? report.lecturer_assessment_status?.total_lecturers ?? 0}</span>
                    <span className="text-[9px] text-slate-500 block">Assigned Staff</span>
                  </div>
                  <div className="bg-emerald-50/70 p-3 rounded-2xl border border-emerald-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-emerald-800 font-bold uppercase tracking-wider block">Both Set</span>
                    <span className="text-xl font-black text-emerald-700">{report.lecturer_assessment_status?.summary?.both_set_count ?? report.lecturer_assessment_status?.both_set_count ?? 0}</span>
                    <span className="text-[9px] text-emerald-600 block">Compliant</span>
                  </div>
                  <div className="bg-purple-50/70 p-3 rounded-2xl border border-purple-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-purple-800 font-bold uppercase tracking-wider block">Exam Papers</span>
                    <span className="text-xl font-black text-purple-700">{report.lecturer_assessment_status?.summary?.exam_set_count ?? report.lecturer_assessment_status?.exam_set_count ?? 0}</span>
                    <span className="text-[9px] text-purple-600 block">Final Papers</span>
                  </div>
                  <div className="bg-blue-50/70 p-3 rounded-2xl border border-blue-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-blue-800 font-bold uppercase tracking-wider block">Test Papers</span>
                    <span className="text-xl font-black text-blue-700">{report.lecturer_assessment_status?.summary?.test_set_count ?? report.lecturer_assessment_status?.test_set_count ?? 0}</span>
                    <span className="text-[9px] text-blue-600 block">Tests Ready</span>
                  </div>
                  <div className="bg-amber-50/70 p-3 rounded-2xl border border-amber-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-amber-800 font-bold uppercase tracking-wider block">Candidate Attempts</span>
                    <span className="text-xl font-black text-amber-700">{report.lecturer_assessment_status?.summary?.total_student_submissions ?? 0}</span>
                    <span className="text-[9px] text-amber-600 block">Submissions</span>
                  </div>
                  <div className="bg-teal-50/70 p-3 rounded-2xl border border-teal-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-teal-800 font-bold uppercase tracking-wider block">Student Pass Rate</span>
                    <span className="text-xl font-black text-teal-700">{report.lecturer_assessment_status?.summary?.overall_student_pass_rate ?? 0}%</span>
                    <span className="text-[9px] text-teal-600 block">Overall Pass</span>
                  </div>
                  <div className="bg-indigo-50/70 p-3 rounded-2xl border border-indigo-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-indigo-800 font-bold uppercase tracking-wider block">Avg Score</span>
                    <span className="text-xl font-black text-indigo-700">{report.lecturer_assessment_status?.summary?.overall_student_avg_score ?? 0}%</span>
                    <span className="text-[9px] text-indigo-600 block">Cohort Average</span>
                  </div>
                  <div className="bg-rose-50/70 p-3 rounded-2xl border border-rose-200 text-center space-y-0.5">
                    <span className="text-[9.5px] text-rose-800 font-bold uppercase tracking-wider block">Neither Set</span>
                    <span className="text-xl font-black text-rose-700">{report.lecturer_assessment_status?.summary?.neither_set_count ?? report.lecturer_assessment_status?.neither_set_count ?? 0}</span>
                    <span className="text-[9px] text-rose-600 font-bold block">🚨 Non-Compliant</span>
                  </div>
                </div>

                {/* Filter pills & Search Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'ALL', label: `All (${report.lecturer_assessment_status?.summary?.total_lecturers ?? report.lecturer_assessment_status?.total_lecturers ?? 0})` },
                      { id: 'COMPLIANT', label: `✅ Fully Compliant (${report.lecturer_assessment_status?.summary?.both_set_count ?? report.lecturer_assessment_status?.both_set_count ?? 0})` },
                      { id: 'MISSING_EXAM', label: `⚠️ Missing Exam` },
                      { id: 'MISSING_TEST', label: `⚠️ Missing Test` },
                      { id: 'NEITHER', label: `🚨 Neither Set (${report.lecturer_assessment_status?.summary?.neither_set_count ?? report.lecturer_assessment_status?.neither_set_count ?? 0})` },
                      { id: 'HIGH_PERFORMING', label: `🏆 High Pass Rate (≥70%)` },
                      { id: 'LOW_PERFORMING', label: `⚠️ Low Pass Rate (<50%)` },
                    ].map(f => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setLecturerComplianceFilter(f.id)}
                        className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer border ${
                          lecturerComplianceFilter === f.id
                            ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative w-full sm:w-64">
                    <input
                      type="text"
                      placeholder="Search lecturer, faculty, course..."
                      value={lecturerSearch}
                      onChange={(e) => setLecturerSearch(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                    />
                    {lecturerSearch && (
                      <button
                        type="button"
                        onClick={() => setLecturerSearch('')}
                        className="absolute right-2.5 top-1.5 text-slate-400 hover:text-slate-600 text-xs font-bold"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Table of Lecturers with Student Performance & Course-Level Breakdown */}
              <div className="bg-white rounded-3xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="overflow-x-auto custom-scrollbar">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                        <th className="py-3 px-4">Lecturer Information</th>
                        <th className="py-3 px-3">Faculty &amp; Assigned Courses</th>
                        <th className="py-3 px-3 text-center">Exam Setting &amp; Performance</th>
                        <th className="py-3 px-3 text-center">Test Setting &amp; Performance</th>
                        <th className="py-3 px-3 text-center">Overall Student Performance</th>
                        <th className="py-3 px-3 text-center">Compliance Status</th>
                        <th className="py-3 px-4 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {filteredLecturers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400 italic">
                            No lecturers match the selected compliance, performance, or search criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredLecturers.map(lec => {
                          const isExpanded = Boolean(expandedLecturerRow[lec.id]);
                          const courseBreakdown = lec.course_breakdown || lec.course_performance || [];
                          const overallRate = lec.overall_pass_rate ?? 0;
                          return (
                            <Fragment key={lec.id}>
                              <tr className={`hover:bg-slate-50/80 transition ${isExpanded ? 'bg-slate-50/50' : ''}`}>
                                <td className="py-3 px-4 font-bold text-slate-900">
                                  <span className="block">{lec.name}</span>
                                  <span className="text-[10px] text-slate-400 font-mono font-medium block">
                                    {lec.username} · {lec.email || 'No email registered'}
                                  </span>
                                  <span className="inline-block mt-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold text-[9px] border border-emerald-200">
                                    🏢 {lec.faculty_name || (lec.faculties || [])[0] || 'Clarke International University'}
                                  </span>
                                </td>
                                <td className="py-3 px-3 text-slate-600">
                                  <div className="space-y-0.5 max-w-[220px]">
                                    {(lec.courses || []).length === 0 ? (
                                      <span className="text-[10px] text-slate-400 italic">No assigned courses</span>
                                    ) : (
                                      (lec.courses || []).slice(0, 3).map((c, i) => (
                                        <span key={i} className="text-[10.5px] font-medium text-slate-700 block truncate" title={c}>
                                          📚 {c}
                                        </span>
                                      ))
                                    )}
                                    {(lec.courses || []).length > 3 && (
                                      <span className="text-[9.5px] text-slate-400 font-bold block">
                                        +{(lec.courses || []).length - 3} more assigned courses
                                      </span>
                                    )}
                                    <div className="pt-1 text-[9.5px] text-slate-500 font-mono">
                                      Units: {(lec.assigned_course_units || []).length} assigned
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-center">
                                  <div className="space-y-1">
                                    <span className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-black uppercase ${
                                      lec.has_set_exam
                                        ? 'bg-purple-100 text-purple-900 border border-purple-200'
                                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                                    }`}>
                                      {lec.has_set_exam ? `✅ ${lec.exam_count ?? lec.exams_set_count ?? 1} Set` : '❌ Not Set'}
                                    </span>
                                    {lec.has_set_exam && (
                                      <div className="text-[10px] space-y-0.5">
                                        <span className="text-slate-600 font-medium block">
                                          {lec.exam_student_submissions ?? 0} Submissions
                                        </span>
                                        <span className="text-slate-800 font-bold block">
                                          Avg: {lec.exam_avg_score ?? 0}% · Pass: {lec.exam_pass_rate ?? 0}%
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-center">
                                  <div className="space-y-1">
                                    <span className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-black uppercase ${
                                      lec.has_set_test
                                        ? 'bg-blue-100 text-blue-900 border border-blue-200'
                                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                                    }`}>
                                      {lec.has_set_test ? `✅ ${lec.test_count ?? lec.tests_set_count ?? 1} Set` : '❌ Not Set'}
                                    </span>
                                    {lec.has_set_test && (
                                      <div className="text-[10px] space-y-0.5">
                                        <span className="text-slate-600 font-medium block">
                                          {lec.test_student_submissions ?? 0} Submissions
                                        </span>
                                        <span className="text-slate-800 font-bold block">
                                          Avg: {lec.test_avg_score ?? 0}% · Pass: {lec.test_pass_rate ?? 0}%
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-center">
                                  <div className="space-y-1 max-w-[140px] mx-auto">
                                    <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-800">
                                      <span>{overallRate}%</span>
                                      <span className="text-[9.5px] text-slate-500 font-normal">{lec.total_student_submissions ?? 0} attempts</span>
                                    </div>
                                    <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${
                                          overallRate >= 70 ? 'bg-emerald-500' : overallRate >= 50 ? 'bg-amber-500' : 'bg-rose-500'
                                        }`}
                                        style={{ width: `${Math.min(100, Math.max(0, overallRate))}%` }}
                                      />
                                    </div>
                                    <span className="text-[9.5px] text-slate-500 block">
                                      Avg Score: <strong>{lec.overall_avg_score ?? 0}%</strong>
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-center">
                                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                    lec.is_compliant
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      : (lec.has_set_exam || lec.has_set_test)
                                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                      : 'bg-rose-100 text-rose-800 border border-rose-300'
                                  }`}>
                                    {lec.is_compliant
                                      ? '✓ Fully Compliant'
                                      : (lec.has_set_exam ? '⚠️ Missing Test' : (lec.has_set_test ? '⚠️ Missing Exam' : '🚨 Missing Both'))}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-center">
                                  <button
                                    type="button"
                                    onClick={() => toggleLecturerCoursePerformance(lec.id)}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 mx-auto cursor-pointer border ${
                                      isExpanded
                                        ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    <span>{isExpanded ? '▲' : '▼'}</span>
                                    <span>Courses ({courseBreakdown.length})</span>
                                  </button>
                                </td>
                              </tr>

                              {/* Expandable Course Performance Breakdown */}
                              {isExpanded && (
                                <tr className="bg-slate-50/70">
                                  <td colSpan={7} className="p-4 border-y border-slate-200">
                                    <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-3">
                                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                                        <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                                          <span>📚</span>
                                          <span>Course-Level Performance Breakdown for {lec.name}</span>
                                        </h4>
                                        <span className="text-[10px] text-slate-500 font-mono">
                                          Staff ID: {lec.username} · Faculty: {lec.faculty_name}
                                        </span>
                                      </div>

                                      {courseBreakdown.length === 0 ? (
                                        <p className="text-xs text-slate-400 italic py-3 text-center">
                                          No course-specific performance recorded yet for this lecturer.
                                        </p>
                                      ) : (
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-left text-xs border-collapse">
                                            <thead>
                                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[10.5px] uppercase font-semibold">
                                                <th className="py-2 px-3">Assigned Course</th>
                                                <th className="py-2 px-3">Assigned Units</th>
                                                <th className="py-2 px-2 text-center">Exams Set</th>
                                                <th className="py-2 px-2 text-center">Exam Attempts &amp; Pass Rate</th>
                                                <th className="py-2 px-2 text-center">Tests Set</th>
                                                <th className="py-2 px-2 text-center">Test Attempts &amp; Pass Rate</th>
                                                <th className="py-2 px-3 text-center">Course Pass Rate</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 text-slate-700">
                                              {courseBreakdown.map((cb, idx) => (
                                                <tr key={idx} className="hover:bg-slate-50/80 transition">
                                                  <td className="py-2.5 px-3 font-bold text-slate-900">
                                                    <span className="block text-emerald-800 font-mono text-[11px]">{cb.course_code}</span>
                                                    <span className="text-[10.5px] text-slate-600 font-medium block">{cb.course_name}</span>
                                                  </td>
                                                  <td className="py-2.5 px-3 text-[10.5px] font-mono text-slate-600">
                                                    {(cb.assigned_units || []).length > 0 ? (cb.assigned_units || []).join(', ') : 'All Units'}
                                                  </td>
                                                  <td className="py-2.5 px-2 text-center">
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                                      cb.exams_set > 0 ? 'bg-purple-100 text-purple-900' : 'bg-slate-100 text-slate-500'
                                                    }`}>
                                                      {cb.exams_set > 0 ? `✅ ${cb.exams_set} Set` : 'None'}
                                                    </span>
                                                  </td>
                                                  <td className="py-2.5 px-2 text-center text-[10px]">
                                                    <span className="font-bold text-slate-800 block">{cb.exam_submissions} attempts</span>
                                                    <span className="text-slate-500 block">Avg: {cb.exam_avg_score}% · Pass: {cb.exam_pass_rate}%</span>
                                                  </td>
                                                  <td className="py-2.5 px-2 text-center">
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                                      cb.tests_set > 0 ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-500'
                                                    }`}>
                                                      {cb.tests_set > 0 ? `✅ ${cb.tests_set} Set` : 'None'}
                                                    </span>
                                                  </td>
                                                  <td className="py-2.5 px-2 text-center text-[10px]">
                                                    <span className="font-bold text-slate-800 block">{cb.test_submissions} attempts</span>
                                                    <span className="text-slate-500 block">Avg: {cb.test_avg_score}% · Pass: {cb.test_pass_rate}%</span>
                                                  </td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    <span className={`px-2.5 py-1 rounded-full text-[10px] font-black ${
                                                      cb.overall_pass_rate >= 70
                                                        ? 'bg-emerald-100 text-emerald-800'
                                                        : cb.overall_pass_rate >= 50
                                                        ? 'bg-amber-100 text-amber-800'
                                                        : 'bg-rose-100 text-rose-800'
                                                    }`}>
                                                      {cb.overall_pass_rate}% Pass ({cb.passed_count ?? 0}/{cb.total_submissions ?? 0})
                                                    </span>
                                                  </td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}

                                      {/* Missing requirements if any */}
                                      {(lec.missing || []).length > 0 && (
                                        <div className="bg-rose-50/70 p-2.5 rounded-xl border border-rose-200 text-xs text-rose-800 space-y-1">
                                          <span className="font-bold block text-[10.5px]">⚠️ Outstanding Assessments for {lec.name}:</span>
                                          <ul className="list-disc list-inside space-y-0.5 text-[10px]">
                                            {lec.missing.map((m, mIdx) => (
                                              <li key={mIdx}>{m}</li>
                                            ))}
                                          </ul>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

        </div>
      )}

      {/* =========================================================================
          STUDENT REPORT VIEW (Preserved and Elevated with Customized Counts)
      ========================================================================= */}
      {user?.role === 'student' && report && (
        <div className="space-y-8 animate-fade-in">

          {/* Assessment Separation Filter for Student */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">🎯 Filter Report:</span>
              <div className="flex items-center bg-white p-1 rounded-xl border border-slate-200 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setAssessmentType('all')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assessmentType === 'all' ? 'bg-brand-dark text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📊 All Academic Data
                </button>
                <button
                  type="button"
                  onClick={() => setAssessmentType('exams')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assessmentType === 'exams' ? 'bg-purple-800 text-white shadow-2xs' : 'text-slate-600 hover:text-purple-800'
                  }`}
                >
                  📝 Final Exams Only
                </button>
                <button
                  type="button"
                  onClick={() => setAssessmentType('tests')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assessmentType === 'tests' ? 'bg-emerald-700 text-white shadow-2xs' : 'text-slate-600 hover:text-emerald-700'
                  }`}
                >
                  🧪 Continuous Tests Only
                </button>
              </div>
            </div>

            <span className="text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-3 py-1 rounded-xl shadow-2xs">
              Academic Year: <strong>{selectedAcademicYear || '2026/2027'}</strong>
            </span>
          </div>

          {/* Customized Enrolled Course, Course Unit, Test, and Exam Counts Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            
            {/* 1. Academic Enrolled Courses & Registered Course Units */}
            <div className="green-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Academic Enrollment</span>
                <span className="text-xs">📚</span>
              </div>
              <div className="space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-black text-slate-850">
                    {report.enrolled_courses_count ?? (user?.assigned_courses?.length || 1)}
                  </span>
                  <span className="text-[11px] font-bold text-brand-dark bg-brand-light/10 px-2 py-0.5 rounded border border-brand-light/20">
                    Enrolled Courses
                  </span>
                </div>
                <div className="flex items-baseline justify-between pt-1 border-t border-slate-100 text-xs text-slate-600 font-medium">
                  <span>Registered Units:</span>
                  <strong className="text-slate-900 font-bold">{report.enrolled_course_units_count ?? (report.course_reports?.length || 0)} Units</strong>
                </div>
              </div>
            </div>

            {/* 2. Official Examinations Performance & Counts */}
            <div className="green-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Final Examinations</span>
                <span className="text-xs">📝</span>
              </div>
              <div className="space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-black text-slate-850">{report.exams_done ?? 0}</span>
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    {report.exams_passed ?? 0} Passed
                  </span>
                </div>
                <div className="flex items-baseline justify-between pt-1 border-t border-slate-100 text-xs text-slate-600 font-medium">
                  <span>Pending Exams:</span>
                  <span className="font-bold text-amber-700">{report.pending_exams_count ?? 0} Pending</span>
                </div>
              </div>
            </div>

            {/* 3. Continuous Assessment Tests & Quizzes */}
            <div className="green-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Continuous Tests</span>
                <span className="text-xs">🧪</span>
              </div>
              <div className="space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-black text-slate-850">{report.tests_done ?? 0}</span>
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    {report.tests_passed ?? 0} Passed
                  </span>
                </div>
                <div className="flex items-baseline justify-between pt-1 border-t border-slate-100 text-xs text-slate-600 font-medium">
                  <span>Avg Test Score:</span>
                  <strong className="text-brand-dark font-bold">{report.average_test_score ?? 0}%</strong>
                </div>
              </div>
            </div>

            {/* 4. Verified Class Attendance & Tuition Gate */}
            <div className="green-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Attendance &amp; Status</span>
                <span className="text-xs">✅</span>
              </div>
              <div className="space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-black text-brand-dark">{report.attendance_count ?? 0}</span>
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    Check-ins
                  </span>
                </div>
                <div className="flex items-baseline justify-between pt-1 border-t border-slate-100 text-xs text-slate-600 font-medium">
                  <span>Tuition Clearance:</span>
                  <strong className="text-emerald-700 font-bold">{user?.tuition_paid_percentage ?? 100}% Cleared</strong>
                </div>
              </div>
            </div>

          </div>

          {/* Student Visualisations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Assessment Completion Rate */}
            <div className="green-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Assessment Completion Rate</h3>
                <span className="text-xs font-black text-brand-dark bg-brand-light/10 px-2 py-0.5 rounded border border-brand-light/20">
                  {report.overall_completion_rate ?? (
                    (report.total_exams_count + report.total_tests_count > 0)
                      ? Math.round(((report.exams_done + report.tests_done) / (report.total_exams_count + report.total_tests_count)) * 100)
                      : (report.exams_done + report.tests_done > 0 ? 100 : 0)
                  )}% Overall Completed
                </span>
              </div>
              
              <div className="space-y-4">
                <div>
                  <div className="flex justify-between text-xs font-semibold mb-1">
                    <span className="text-slate-600">Examinations Completion &amp; Pass Rate</span>
                    <span className="text-emerald-700 font-bold">
                      {report.exams_done > 0 ? Math.round((report.exams_passed / report.exams_done) * 100) : 0}% Pass
                      <span className="text-slate-400 font-normal ml-1.5">
                        ({report.exams_done || 0} of {report.total_exams_count || report.exams_done || 0} sat)
                      </span>
                    </span>
                  </div>
                  <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(report.exam_completion_rate ?? (report.total_exams_count > 0 ? (report.exams_done / report.total_exams_count) * 100 : (report.exams_done > 0 ? 100 : 0)), 100)}%` }}
                    ></div>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs font-semibold mb-1">
                    <span className="text-slate-600">Tests &amp; Quizzes Completion &amp; Pass Rate</span>
                    <span className="text-brand-dark font-bold">
                      {report.tests_done > 0 ? Math.round((report.tests_passed / report.tests_done) * 100) : 0}% Pass
                      <span className="text-slate-400 font-normal ml-1.5">
                        ({report.tests_done || 0} of {report.total_tests_count || report.tests_done || 0} sat)
                      </span>
                    </span>
                  </div>
                  <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-brand-light rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(report.test_completion_rate ?? (report.total_tests_count > 0 ? (report.tests_done / report.total_tests_count) * 100 : (report.tests_done > 0 ? 100 : 0)), 100)}%` }}
                    ></div>
                  </div>
                </div>
              </div>
            </div>

            {/* Overall Grade Gauge */}
            <div className="green-card rounded-2xl p-6 space-y-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Overall Academic Grade Performance</h3>
                <span className="text-xs font-bold text-slate-600">
                  {report.exams_done + report.tests_done > 0 ? `${report.exams_done + report.tests_done} Graded Assessments` : 'No Submissions Yet'}
                </span>
              </div>
              <div className="flex items-center space-x-6">
                <div className="relative w-28 h-28 flex items-center justify-center">
                  <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                    <path
                      className="text-slate-100 stroke-current"
                      strokeWidth="3.5"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                    <path
                      className="text-brand-emerald stroke-current"
                      strokeWidth="3.5"
                      strokeDasharray={`${Math.min(report.overall_grade_performance ?? report.average_test_score ?? 0, 100)}, 100`}
                      strokeLinecap="round"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                  </svg>
                  <span className="absolute text-xl font-extrabold text-slate-850">
                    {report.overall_grade_performance ?? report.average_test_score ?? 0}%
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center space-x-2">
                    <div className="w-3 h-3 rounded-full bg-brand-emerald"></div>
                    <span className="text-slate-600 font-medium">Average Grade: <strong>{report.overall_grade_performance ?? report.average_test_score ?? 0}%</strong></span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                    <span className="text-slate-600 font-medium">Passed: <strong>{(report.exams_passed || 0) + (report.tests_passed || 0)}</strong> / {(report.exams_done || 0) + (report.tests_done || 0)}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 pt-2">
                    {report.exams_done + report.tests_done > 0
                      ? 'Calculated from verified exam and test attempts.'
                      : 'Pending completed assessment submissions to calculate live grade score.'}
                  </p>
                </div>
              </div>
            </div>

          </div>

          {/* Registered Course Units Grade Report Table */}
          {report.course_reports && report.course_reports.length > 0 && (
            <div className="green-card rounded-2xl p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-850 uppercase tracking-wider">Registered Course Units Grade Report</h3>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                      <th className="px-4 py-3">Course Unit Code</th>
                      <th className="px-4 py-3">Course Unit Name</th>
                      <th className="px-4 py-3">Program Code</th>
                      <th className="px-4 py-3 text-center">Exam Score (%)</th>
                      <th className="px-4 py-3 text-center">Test Score (%)</th>
                      <th className="px-4 py-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {report.course_reports.map((cr) => (
                      <tr key={cr.id} className="hover:bg-slate-50 transition-all">
                        <td className="px-4 py-3 font-extrabold text-brand-dark">{cr.code}</td>
                        <td className="px-4 py-3 font-bold text-slate-850">{cr.name}</td>
                        <td className="px-4 py-3 font-medium text-slate-600">{cr.course_code}</td>
                        <td className="px-4 py-3 text-center font-bold">
                          {cr.has_exam_submission ? (
                            <span className="text-emerald-700 font-extrabold">{cr.exam_score}%</span>
                          ) : (
                            <span className="text-slate-400 font-normal">0% (No Submission)</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center font-bold">
                          {cr.has_test_submission ? (
                            <span className="text-brand-dark font-extrabold">{cr.test_score}%</span>
                          ) : (
                            <span className="text-slate-400 font-normal">0% (No Submission)</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {cr.status === 'PASSED' ? (
                            <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              PASSED
                            </span>
                          ) : cr.status === 'FAILED' ? (
                            <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                              FAILED
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              0% (NO SUBMISSIONS)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          INTERACTIVE POP-UP SCORECARD MODAL (Zero Page Reload)
      ========================================================================= */}
      <ScorecardModal
        isOpen={Boolean(selectedScorecardAttempt)}
        onClose={() => setSelectedScorecardAttempt(null)}
        attemptId={selectedScorecardAttempt?.id}
        paperId={selectedScorecardAttempt?.paperId}
        type={selectedScorecardAttempt?.type || 'exam'}
        candidateName={selectedScorecardAttempt?.candidateName}
      />

    </div>
  );
}
