'use client';

import { useState, useEffect, Fragment, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api, getApiBaseUrl, downloadProtectedFile, formatUgandanTime, getUgandanISOString, toUgandanDatetimeLocal, getUgandanNowDatetimeLocal } from '@/lib/api';
import { useRouter } from 'next/navigation';
import ConfirmationModal from '@/components/ConfirmationModal';
import ScorecardModal from '@/components/ScorecardModal';
import { TableSkeleton, GridSkeleton } from '@/components/PortalSkeletons';
import ProctoringExportBar from '@/components/ProctoringExportBar';
import ProctoringSnapshotArchive from '@/components/ProctoringSnapshotArchive';
import AssessmentGradingModal from '@/components/AssessmentGradingModal';

export default function TestPortalPage() {
  const { user } = useAuth();
  const router = useRouter();

  const isAdmin = user?.role === 'admin' || user?.role === 'platform_coordinator';
  const isStrictAdmin = user?.role === 'admin' || Boolean(user?.is_superuser);
  const isExecutiveReadOnly = ['dvc', 'vc', 'dean'].includes(user?.role);
  const isStaff = ['lecturer', 'admin', 'platform_coordinator', 'faculty_admin', 'faculty_secretary', 'dean', 'registrar', 'dvc', 'vc'].includes(user?.role);
  const isLecturer = user?.role === 'lecturer';
  const isDean = user?.role === 'dean';
  const isFacultyAdmin = user?.role === 'faculty_admin';
  const isFacultySecretary = user?.role === 'faculty_secretary';
  const canBuildTest = ['lecturer', 'admin', 'platform_coordinator'].includes(user?.role) && !['faculty_admin', 'dean', 'registrar', 'dvc', 'vc'].includes(user?.role);

  // Reattempt Modal State (for false submissions)
  const [reattemptModal, setReattemptModal] = useState({
    isOpen: false,
    attemptId: null,
    candidateName: '',
    paperTitle: '',
    courseCode: '',
    submissionTime: null,
    submissionType: '',
    autoSubmittedReason: '',
    additionalMinutes: 0,
    resetAnswers: false,
    force: false,
    loading: false
  });

  const handleOpenReattemptModal = (att) => {
    setReattemptModal({
      isOpen: true,
      attemptId: att.id,
      candidateName: att.student_name || att.student_username || 'Student',
      paperTitle: att.test_title || 'Continuous Assessment Test',
      courseCode: att.test_course_code || '',
      submissionTime: att.completed_at || att.submission_time,
      submissionType: att.submission_type || 'manual',
      autoSubmittedReason: att.auto_submitted_reason || '',
      additionalMinutes: 0,
      resetAnswers: false,
      force: false,
      loading: false
    });
  };

  const handleConfirmReattempt = async (e) => {
    e?.preventDefault();
    if (!reattemptModal.attemptId) return;
    setReattemptModal(prev => ({ ...prev, loading: true }));
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/test-attempts/${reattemptModal.attemptId}/allow-reattempt/`, {
        additional_minutes: Number(reattemptModal.additionalMinutes) || 0,
        reset_answers: reattemptModal.resetAnswers,
        force: reattemptModal.force
      });
      setSuccessMsg(res?.detail || `Reattempt granted successfully for ${reattemptModal.candidateName}. Assessment has been reopened.`);
      setReattemptModal({ isOpen: false, attemptId: null, candidateName: '', paperTitle: '', courseCode: '', submissionTime: null, submissionType: '', autoSubmittedReason: '', additionalMinutes: 0, resetAnswers: false, force: false, loading: false });
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to grant reattempt.');
      setReattemptModal(prev => ({ ...prev, loading: false }));
    }
  };
  const [tests, setTests] = useState([]);
  const [courses, setCourses] = useState([]);
  const [courseUnits, setCourseUnits] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [testCatalogPage, setTestCatalogPage] = useState(1);
  const [attempts, setAttempts] = useState([]);
  const [proctoringSetting, setProctoringSetting] = useState({ is_proctoring_enabled: true });
  const [proctorSubView, setProctorSubView] = useState('live'); // 'live' | 'archive'
  const [clearanceGateSetting, setClearanceGateSetting] = useState({ is_test_50_gate_enabled: true, is_exam_100_gate_enabled: true });
  const [loading, setLoading] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [selectedScorecardAttempt, setSelectedScorecardAttempt] = useState(null);
  const [gradingTestAttempt, setGradingTestAttempt] = useState(null);

  // Universal Confirmation Modal State
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    description: '',
    confirmText: 'Confirm',
    cancelText: 'Cancel',
    variant: 'danger',
    icon: null,
    onConfirm: null,
    loading: false
  });

  const showConfirm = ({
    title,
    description,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    variant = 'danger',
    icon = null,
    onConfirm
  }) => {
    setConfirmModal({
      isOpen: true,
      title,
      description,
      confirmText,
      cancelText,
      variant,
      icon,
      onConfirm,
      loading: false
    });
  };

  const closeConfirm = () => {
    setConfirmModal(prev => ({ ...prev, isOpen: false, onConfirm: null, loading: false }));
  };

  // Filters & Tabs
  const [activeTab, setActiveTab] = useState('catalog'); // 'catalog', 'builder', 'analytics', 'history'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCourseFilter, setSelectedCourseFilter] = useState('');
  const [selectedCourseUnitFilter, setSelectedCourseUnitFilter] = useState('');
  const [selectedTestStatusFilter, setSelectedTestStatusFilter] = useState('All');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('');
  const [selectedFacultyFilter, setSelectedFacultyFilter] = useState('All');
  const [selectedSemesterFilter, setSelectedSemesterFilter] = useState('All');
  const [selectedAcademicYearFilter, setSelectedAcademicYearFilter] = useState('All');
  const [selectedDateFilter, setSelectedDateFilter] = useState('');
  const [testViewMode, setTestViewMode] = useState('flat'); // 'flat' | 'grouped'
  // Bulk Actions & Expansion State for Tests
  const [selectedTestIds, setSelectedTestIds] = useState([]);
  const [expandedTestIds, setExpandedTestIds] = useState([]);

  const toggleExpandTest = (testId) => {
    setExpandedTestIds(prev =>
      prev.includes(testId) ? prev.filter(id => id !== testId) : [...prev, testId]
    );
  };

  const handleToggleSelectTest = (testId) => {
    if (isLecturer) {
      const testObj = tests.find(t => t.id === testId);
      if (testObj && testObj.lecturer !== user?.id && testObj.lecturer_name !== user?.username) {
        setErrorMsg('Permission Denied: You can only select and manage tests that you created.');
        return;
      }
    }
    setSelectedTestIds(prev =>
      prev.includes(testId) ? prev.filter(id => id !== testId) : [...prev, testId]
    );
  };

  const handleToggleSelectAllTests = () => {
    const selectableTests = isLecturer
      ? filteredTests.filter(t => t.lecturer === user?.id || t.lecturer_name === user?.username)
      : filteredTests;
    if (selectedTestIds.length >= selectableTests.length && selectableTests.length > 0) {
      setSelectedTestIds([]);
    } else {
      setSelectedTestIds(selectableTests.map(t => t.id));
    }
  };

  const handleBulkDeleteTests = () => {
    if (selectedTestIds.length === 0) return;
    const count = selectedTestIds.length;
    showConfirm({
      title: 'Bulk Delete Tests',
      description: `Are you sure you want to permanently delete ${count} selected test(s)? All student attempts, scores, and questions will be permanently removed.`,
      confirmText: `Delete ${count} Tests`,
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          const res = await api.post('/tests/bulk_delete/', { test_ids: selectedTestIds });
          setSuccessMsg(res?.detail || `Deleted ${count} tests successfully.`);
          setSelectedTestIds([]);
          closeConfirm();
          loadPortalData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete selected tests.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleBulkPublishTests = async (publishStatus) => {
    if (selectedTestIds.length === 0) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/tests/bulk_publish/', {
        test_ids: selectedTestIds,
        is_published: publishStatus
      });
      setSuccessMsg(res?.detail || `Successfully ${publishStatus ? 'published' : 'unpublished'} selected tests.`);
      setSelectedTestIds([]);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to update publication status.');
    }
  };

  // Submissions Tab Filter & Pagination States
  const [selectedTestFilter, setSelectedTestFilter] = useState('All');
  const [selectedCourseSubFilter, setSelectedCourseSubFilter] = useState('All');
  const [selectedTestFacultySubFilter, setSelectedTestFacultySubFilter] = useState('All');
  const [selectedTestUnitSubFilter, setSelectedTestUnitSubFilter] = useState('All');
  const [selectedTestAcadSubFilter, setSelectedTestAcadSubFilter] = useState('All');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('All');
  const [submissionSearch, setSubmissionSearch] = useState('');
  const [subPage, setSubPage] = useState(1);
  const [subPageSize, setSubPageSize] = useState(10);

  // Fee Gate Alert Modal
  const [showFeeGateModal, setShowFeeGateModal] = useState(false);
  const [feeGateMessage, setFeeGateMessage] = useState('');

  // Test Builder State
  const [title, setTitle] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [targetCourseIds, setTargetCourseIds] = useState([]);
  const [selectedCourseUnit, setSelectedCourseUnit] = useState('');
  const [unitSearchQuery, setUnitSearchQuery] = useState('');
  const [txtUnitSearchQuery, setTxtUnitSearchQuery] = useState('');
  const [targetCourseUnitIds, setTargetCourseUnitIds] = useState([]);
  const [category, setCategory] = useState('quiz');
  const [duration, setDuration] = useState(30);
  const [passPercentage, setPassPercentage] = useState(50);
  const [allowedAttempts, setAllowedAttempts] = useState(1);
  const [yearOfStudy, setYearOfStudy] = useState(0); // 0 = All Years, 1-4 = Year X
  const [targetYears, setTargetYears] = useState([]);
  const [description, setDescription] = useState('');
  const [scheduledStart, setScheduledStart] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [testSemester, setTestSemester] = useState('0');
  const [testAcademicYear, setTestAcademicYear] = useState('2026/2027');

  // Autocalculate test duration from start and due dates
  const handleScheduledStartChange = (val) => {
    setScheduledStart(val);
    if (val && dueDate) {
      const s = new Date(val).getTime();
      const d = new Date(dueDate).getTime();
      if (d > s) {
        setDuration(Math.max(1, Math.round((d - s) / 60000)));
      }
    }
  };

  const handleDueDateChange = (val) => {
    setDueDate(val);
    if (scheduledStart && val) {
      const s = new Date(scheduledStart).getTime();
      const d = new Date(val).getTime();
      if (d > s) {
        setDuration(Math.max(1, Math.round((d - s) / 60000)));
      }
    }
  };

  const handleEditScheduledStartChange = (val) => {
    setEditScheduledStart(val);
    if (val && editDueDate) {
      const s = new Date(val).getTime();
      const d = new Date(editDueDate).getTime();
      if (d > s) {
        setEditDuration(Math.max(1, Math.round((d - s) / 60000)));
      }
    }
  };

  const handleEditDueDateChange = (val) => {
    setEditDueDate(val);
    if (editScheduledStart && val) {
      const s = new Date(editScheduledStart).getTime();
      const d = new Date(val).getTime();
      if (d > s) {
        setEditDuration(Math.max(1, Math.round((d - s) / 60000)));
      }
    }
  };
  // Special Test State
  const [isSpecialTest, setIsSpecialTest] = useState(false);
  const [specialStudentIds, setSpecialStudentIds] = useState([]);
  const [specialStudentSearch, setSpecialStudentSearch] = useState('');
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [loadingEnrolledStudents, setLoadingEnrolledStudents] = useState(false);

  // Edit Test Modal State
  const [editingTestModal, setEditingTestModal] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDuration, setEditDuration] = useState(30);
  const [editPassPercentage, setEditPassPercentage] = useState(50);
  const [editAllowedAttempts, setEditAllowedAttempts] = useState(1);
  const [editScheduledStart, setEditScheduledStart] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editSemester, setEditSemester] = useState('0');
  const [editYearOfStudy, setEditYearOfStudy] = useState('0');
  const [editAcademicYear, setEditAcademicYear] = useState('2026/2027');
  const [editAdditionalCourseUnits, setEditAdditionalCourseUnits] = useState([]);
  const [editTestIsSpecial, setEditTestIsSpecial] = useState(false);
  const [editTestSpecialStudents, setEditTestSpecialStudents] = useState([]);
  const [editTestStudentSearch, setEditTestStudentSearch] = useState('');
  const [editEnrolledStudents, setEditEnrolledStudents] = useState([]);
  const [loadingEditEnrolledStudents, setLoadingEditEnrolledStudents] = useState(false);

  // Live Attempting Students Modal State
  const [liveStudentsModal, setLiveStudentsModal] = useState({
    isOpen: false,
    test: null,
    loading: false,
    data: null,
    statusFilter: 'All',
    search: '',
    groupBy: 'none'
  });

  const openLiveStudentsModal = async (testItem) => {
    setLiveStudentsModal({
      isOpen: true,
      test: testItem,
      loading: true,
      data: null,
      statusFilter: 'All',
      search: '',
      groupBy: 'none'
    });
    try {
      const data = await api.get(`/tests/${testItem.id}/live_students/`);
      setLiveStudentsModal(prev => ({ ...prev, loading: false, data }));
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to load live students data.');
      setLiveStudentsModal(prev => ({ ...prev, loading: false }));
    }
  };

  const closeLiveStudentsModal = () => {
    setLiveStudentsModal(prev => ({ ...prev, isOpen: false, test: null, data: null }));
  };

  // Live Assessment Proctoring Monitor State (Exams & Tests)
  const [liveProctorFeeds, setLiveProctorFeeds] = useState([]);
  const [loadingProctorFeeds, setLoadingProctorFeeds] = useState(false);
  const [proctorFilterType, setProctorFilterType] = useState('ALL');
  const [proctorSearch, setProctorSearch] = useState('');
  const [proctorModal, setProctorModal] = useState({
    isOpen: false,
    studentId: null,
    studentName: '',
    actionType: 'warning',
    message: '',
    loading: false
  });

  const fetchLiveProctorFeeds = async (type = proctorFilterType, search = proctorSearch) => {
    setLoadingProctorFeeds(true);
    try {
      const params = new URLSearchParams();
      if (type && type !== 'ALL') params.append('type', type.toLowerCase());
      if (search && search.trim()) params.append('search', search.trim());
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await api.get(`/proctoring-monitor/live_feeds/${query}`);
      setLiveProctorFeeds(res || []);
    } catch (err) {
      console.warn('Failed to load live proctoring feeds:', err);
    } finally {
      setLoadingProctorFeeds(false);
    }
  };

  const handleOpenProctorModal = (studentId, studentName, actionType) => {
    setProctorModal({
      isOpen: true,
      studentId,
      studentName: studentName || 'Candidate',
      actionType,
      message: actionType === 'terminate' ? 'Violation of examination/test proctoring regulations' : 'Please ensure your face is fully visible on webcam stream',
      loading: false
    });
  };

  const handleConfirmProctorAction = async (e) => {
    e?.preventDefault();
    if (!proctorModal.message.trim() || proctorModal.loading) return;

    setProctorModal(prev => ({ ...prev, loading: true }));
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-monitor/issue_warning/', {
        student_id: proctorModal.studentId,
        message: proctorModal.message.trim(),
        action: proctorModal.actionType
      });
      setSuccessMsg(res?.detail || 'Proctor action executed successfully.');
      setProctorModal({ isOpen: false, studentId: null, studentName: '', actionType: 'warning', message: '', loading: false });
      fetchLiveProctorFeeds();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to dispatch proctor action.');
      setProctorModal(prev => ({ ...prev, loading: false }));
    }
  };

  useEffect(() => {
    if (activeTab === 'proctoring' && isStaff) {
      fetchLiveProctorFeeds();
      const interval = setInterval(() => {
        fetchLiveProctorFeeds();
      }, 10000);
      return () => clearInterval(interval);
    }
  }, [activeTab, isStaff, proctorFilterType]);

  // Question Builder State
  const [selectedTest, setSelectedTest] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [qSection, setQSection] = useState('A');
  const [qNumber, setQNumber] = useState('');
  const [editingQuestionId, setEditingQuestionId] = useState(null);
  const [qText, setQText] = useState('');
  const [qType, setQType] = useState('mcq');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctAnswer, setCorrectAnswer] = useState('A');
  const [points, setPoints] = useState(1.0);
  const [explanation, setExplanation] = useState('');

  // Status & Feedback
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Aiken TXT Upload Modal State
  const [showTxtModal, setShowTxtModal] = useState(false);
  const [txtMode, setTxtMode] = useState('new'); // 'new' | 'append'
  const [txtFile, setTxtFile] = useState(null);
  const [txtText, setTxtText] = useState('');
  const [txtTitle, setTxtTitle] = useState('');
  const [txtCourseUnit, setTxtCourseUnit] = useState('');
  const [txtDuration, setTxtDuration] = useState(60);
  const [txtScheduledStart, setTxtScheduledStart] = useState('');
  const [txtDueDate, setTxtDueDate] = useState('');
  const [txtCategory, setTxtCategory] = useState('unit_test');

  // Scorecard Preview Modal State
  const [scorecardPreviewData, setScorecardPreviewData] = useState(null);
  const [loadingScorecardPreview, setLoadingScorecardPreview] = useState(false);
  const [editingQId, setEditingQId] = useState(null);
  const [showScorecardAddQ, setShowScorecardAddQ] = useState(false);
  const [qEditForm, setQEditForm] = useState({
    section: 'A',
    question_number: '',
    order_index: 0,
    question_text: '',
    question_type: 'mcq',
    option_a: '',
    option_b: '',
    option_c: '',
    option_d: '',
    correct_answer: 'A',
    points: 1.0,
    explanation: ''
  });

  useEffect(() => {
    setMounted(true);
    loadPortalData();
  }, []);

  useEffect(() => {
    setTestCatalogPage(1);
  }, [searchQuery, selectedCourseFilter, selectedCourseUnitFilter, selectedTestStatusFilter, selectedCategoryFilter, selectedFacultyFilter, selectedSemesterFilter, selectedAcademicYearFilter]);

  async function loadPortalData() {
    try {
      setLoading(true);
      const [testsData, coursesData, unitsData, facsData, attemptsData, procData, gateData] = await Promise.all([
        api.get('/tests/').catch(() => []),
        api.get('/courses/').catch(() => []),
        api.get('/course-units/').catch(() => []),
        api.get('/faculties/').catch(() => []),
        api.get('/test-attempts/').catch(() => []),
        api.get('/proctoring-settings/').catch(() => ({ is_proctoring_enabled: true })),
        api.get('/clearance-gate-settings/').catch(() => ({ is_test_50_gate_enabled: true, is_exam_100_gate_enabled: true }))
      ]);
      setTests(testsData || []);
      setCourses(coursesData || []);
      setCourseUnits(unitsData || []);
      setFaculties(facsData || []);
      setAttempts(attemptsData || []);
      setProctoringSetting(procData || { is_proctoring_enabled: true });
      if (gateData) {
        const gateObj = Array.isArray(gateData) ? (gateData[0] || {}) : gateData;
        setClearanceGateSetting(gateObj);
      }
    } catch (err) {
      setErrorMsg('Failed to fetch test portal datasets.');
    } finally {
      setLoading(false);
    }
  }

  // Filter assigned courses and course units based on user role
  // Filter assigned courses and course units based on user role
  const scopedFaculties = isLecturer
    ? faculties.filter(f =>
        (user?.assigned_faculties || []).includes(f.id) ||
        (user?.assigned_faculty_details || []).some(fd => fd.id === f.id || fd.code === f.code) ||
        (user?.faculty && (f.id === user.faculty || String(f.id) === String(user.faculty))) ||
        (user?.faculty_code && f.code === user.faculty_code) ||
        courses.some(c => (c.faculty === f.id || c.faculty_code === f.code) && ((user?.assigned_courses || []).includes(c.id) || (user?.assigned_course_codes || []).includes(c.code)))
      )
    : user?.role === 'student'
    ? faculties.filter(f =>
        (user?.faculty && (f.id === user.faculty || String(f.id) === String(user.faculty))) ||
        (user?.faculty_code && f.code === user.faculty_code) ||
        (user?.assigned_faculties || []).includes(f.id) ||
        (user?.assigned_faculty_details || []).some(fd => fd.id === f.id || fd.code === f.code)
      )
    : (isDean || isFacultyAdmin || isFacultySecretary)
    ? faculties.filter(f =>
        (user?.assigned_faculties || []).includes(f.id) ||
        (user?.assigned_faculty_details || []).some(fd => fd.id === f.id || fd.code === f.code) ||
        (user?.faculty && (f.id === user.faculty || String(f.id) === String(user.faculty))) ||
        (user?.faculty_code && f.code === user.faculty_code) ||
        (f.secretary === user?.id || (typeof f.secretary === 'object' && f.secretary?.id === user?.id)) ||
        (f.dean === user?.id || (typeof f.dean === 'object' && f.dean?.id === user?.id))
      )
    : faculties;

  const assignedCourses = isLecturer
    ? courses.filter(c => {
        const hasDirectAssign = (user?.assigned_courses || []).includes(c.id) || (user?.assigned_course_codes || []).includes(c.code);
        const teachesUnit = courseUnits.some(u => (u.course_code === c.code || u.course === c.id) && (u.lecturer_details?.some(l => l.id === user.id) || u.lecturers?.includes(user.id)));
        if (!hasDirectAssign && !teachesUnit) return false;
        if (scopedFaculties.length > 0) {
          return scopedFaculties.some(f => f.id === c.faculty || f.code === c.faculty_code);
        }
        return true;
      })
    : user?.role === 'student'
    ? courses.filter(c => {
        const hasDirectAssign = (user?.assigned_courses || []).includes(c.id) || (user?.assigned_course_codes || []).includes(c.code) || (user?.course_id && c.id === user.course_id) || (user?.course_code && c.code === user.course_code);
        if (hasDirectAssign) return true;
        const hasAnyAssigned = (user?.assigned_courses?.length > 0) || (user?.assigned_course_codes?.length > 0) || user?.course_id || user?.course_code;
        if (!hasAnyAssigned) {
          return c.faculty === user?.faculty || c.faculty_code === user?.faculty_code;
        }
        return false;
      })
    : (isDean || isFacultyAdmin || isFacultySecretary)
    ? courses.filter(c =>
        (user?.assigned_faculties || []).includes(c.faculty) ||
        (user?.assigned_faculty_details || []).some(fd => fd.id === c.faculty || fd.code === c.faculty_code) ||
        (user?.faculty && (c.faculty === user.faculty || String(c.faculty) === String(user.faculty))) ||
        (user?.faculty_code && c.faculty_code === user.faculty_code)
      )
    : courses;

  const studentYear = user?.year_of_study || 1;
  const studentSem = user?.semester || 1;

  const effectiveFacultyFilter = selectedFacultyFilter;

  const filteredCoursesDropdown = assignedCourses.filter(c => {
    if (effectiveFacultyFilter && effectiveFacultyFilter !== 'All') {
      return c.faculty_code === effectiveFacultyFilter ||
        String(c.faculty) === String(effectiveFacultyFilter) ||
        String(c.faculty_id) === String(effectiveFacultyFilter);
    }
    return true;
  });

  const assignedCourseUnits = isLecturer
    ? courseUnits.filter(u => {
        const teaches = u.lecturer_details?.some(l => l.id === user.id) ||
          u.lecturers?.includes(user.id) ||
          (user?.assigned_course_units || []).includes(u.id) ||
          (assignedCourses || []).some(c => c.code === u.course_code || c.id === u.course);
        if (!teaches) return false;
        if (scopedFaculties.length > 0) {
          const unitFacId = u.faculty_id || (courses.find(c => c.id === u.course)?.faculty);
          const unitFacCode = u.faculty_code || (courses.find(c => c.id === u.course)?.faculty_code);
          return scopedFaculties.some(f => f.id === unitFacId || f.code === unitFacCode);
        }
        return true;
      })
    : isAdmin
    ? courseUnits
    : user?.role === 'student'
    ? courseUnits.filter(u =>
        (assignedCourses || []).some(c => c.code === u.course_code || c.id === u.course) &&
        (u.year_of_study === studentYear || u.year_of_study === 0 || !u.year_of_study) &&
        (u.semester === studentSem || u.semester === 0 || !u.semester)
      )
    : courseUnits.filter(u => (assignedCourses || []).some(c => c.code === u.course_code || c.id === u.course));

  const filteredUnitsDropdown = assignedCourseUnits.filter(u => {
    if (selectedCourseFilter) {
      return String(u.course) === String(selectedCourseFilter) || u.course_code === selectedCourseFilter;
    }
    if (effectiveFacultyFilter && effectiveFacultyFilter !== 'All') {
      const unitCourse = courses.find(c => c.id === u.course || c.code === u.course_code);
      if (unitCourse) {
        return unitCourse.faculty_code === effectiveFacultyFilter || String(unitCourse.faculty) === String(effectiveFacultyFilter);
      }
    }
    return true;
  });

  const filteredSubCourses = assignedCourses.filter(c => {
    if (selectedTestFacultySubFilter !== 'All') {
      return c.faculty_code === selectedTestFacultySubFilter ||
        String(c.faculty) === String(selectedTestFacultySubFilter) ||
        String(c.faculty_id) === String(selectedTestFacultySubFilter);
    }
    return true;
  });

  const filteredSubUnits = courseUnits.filter(u => {
    if (selectedCourseSubFilter !== 'All') {
      return u.course_code === selectedCourseSubFilter || String(u.course) === String(selectedCourseSubFilter);
    }
    if (selectedTestFacultySubFilter !== 'All') {
      const c = courses.find(item => item.id === u.course || item.code === u.course_code);
      if (c) {
        return c.faculty_code === selectedTestFacultySubFilter || String(c.faculty) === String(selectedTestFacultySubFilter);
      }
    }
    return true;
  });

  const filteredAssignedCourseUnits = assignedCourseUnits.filter(u => {
    if (!unitSearchQuery.trim()) return true;
    const q = unitSearchQuery.toLowerCase().trim();
    return (u.code || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q);
  });

  const filteredTxtCourseUnits = assignedCourseUnits.filter(u => {
    if (!txtUnitSearchQuery.trim()) return true;
    const q = txtUnitSearchQuery.toLowerCase().trim();
    return (u.code || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q);
  });

  // Filtered Submissions Logic
  const filteredSubmissions = attempts.filter((att) => {
    if (selectedTestFilter !== 'All' && String(att.test) !== String(selectedTestFilter)) return false;
    if (selectedCourseSubFilter !== 'All' && String(att.test_course_id || att.course) !== String(selectedCourseSubFilter) && att.test_course_code !== selectedCourseSubFilter) return false;
    if (selectedTestFacultySubFilter !== 'All') {
      const attFac = att.faculty_code || att.faculty_id;
      if (String(attFac) !== String(selectedTestFacultySubFilter) && att.faculty_code !== selectedTestFacultySubFilter) return false;
    }
    if (selectedTestUnitSubFilter !== 'All') {
      const uId = parseInt(selectedTestUnitSubFilter);
      const matchesUnit = att.course_unit_id === uId || att.test_course_unit_id === uId || String(att.course_unit_code) === String(selectedTestUnitSubFilter);
      if (!matchesUnit) return false;
    }
    if (selectedTestAcadSubFilter !== 'All') {
      if (att.academic_year && att.academic_year !== selectedTestAcadSubFilter) return false;
    }
    const isGraded = att.is_graded !== false;
    const passMark = att.pass_mark !== undefined && att.pass_mark !== null ? Number(att.pass_mark) : (att.pass_percentage !== undefined && att.pass_percentage !== null ? Number(att.pass_percentage) : 0);
    const isPassed = isGraded && (att.passed !== undefined && att.passed !== null ? Boolean(att.passed) : (Number(att.score || 0) >= passMark));
    if (selectedStatusFilter === 'ungraded' && isGraded) return false;
    if (selectedStatusFilter === 'passed' && !isPassed) return false;
    if (selectedStatusFilter === 'failed' && (!isGraded || isPassed)) return false;
    if (submissionSearch) {
      const q = submissionSearch.toLowerCase();
      const sName = (att.student_name || '').toLowerCase();
      const sUser = (att.student_username || '').toLowerCase();
      const sReg = (att.student_reg_number || '').toLowerCase();
      const tTitle = (att.test_title || '').toLowerCase();
      if (!sName.includes(q) && !sUser.includes(q) && !sReg.includes(q) && !tTitle.includes(q)) return false;
    }
    return true;
  });

  const subTotalCount = filteredSubmissions.length;
  const subGradedList = filteredSubmissions.filter(a => a.is_graded !== false);
  const subPassedCount = subGradedList.filter(a => (a.passed !== undefined && a.passed !== null ? Boolean(a.passed) : (Number(a.score || 0) >= (a.pass_mark !== undefined && a.pass_mark !== null ? Number(a.pass_mark) : Number(a.pass_percentage ?? 0))))).length;
  const subPassRate = subGradedList.length > 0 ? ((subPassedCount / subGradedList.length) * 100).toFixed(1) : '0.0';
  const subAvgScore = subGradedList.length > 0 ? (subGradedList.reduce((acc, a) => acc + Number(a.score || 0), 0) / subGradedList.length).toFixed(1) : '0.0';

  const handleSelectCourseUnit = (unitId) => {
    setSelectedCourseUnit(unitId);
    if (unitId) {
      const u = courseUnits.find(item => item.id === parseInt(unitId));
      if (u) {
        const parentC = courses.find(c => c.code === u.course_code || c.id === u.course);
        if (parentC) setSelectedCourse(parentC.id);
        if (u.year_of_study) setYearOfStudy(u.year_of_study);
        if (u.semester) setTestSemester(String(u.semester));
        if (u.name) {
          setTitle(prev => {
            const trimmed = prev.trim();
            if (!trimmed) return `Course Test - ${u.name}`;
            if (!trimmed.toLowerCase().includes(u.name.toLowerCase())) {
              return `${trimmed} - ${u.name}`;
            }
            return prev;
          });
        }
      }
    }
  };

  const handleDeleteTest = (testItem) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && testItem.lecturer !== user.id && testItem.lecturer_name !== user.username) {
      setErrorMsg('Permission Denied: You can only delete tests created by you.');
      return;
    }
    showConfirm({
      title: 'Delete Test Paper',
      description: `Are you sure you want to delete "${testItem.title || 'this test'}"? Student submissions and score records will be permanently removed.`,
      confirmText: 'Delete Test',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          await api.delete(`/tests/${testItem.id}/`);
          setSuccessMsg('Test paper deleted successfully.');
          if (selectedTest?.id === testItem.id) setSelectedTest(null);
          closeConfirm();
          loadPortalData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete test paper.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  // Load enrolled students for draft special test
  useEffect(() => {
    async function loadEnrolledStudents() {
      if (!isSpecialTest) return;
      setLoadingEnrolledStudents(true);
      try {
        let endpoint = '';
        if (selectedCourseUnit) {
          endpoint = `/course-units/${selectedCourseUnit}/enrolled_students/`;
        } else if (selectedCourse) {
          endpoint = `/courses/${selectedCourse}/enrolled_students/`;
        }
        if (endpoint) {
          const res = await api.get(endpoint);
          setEnrolledStudents(res || []);
        } else {
          setEnrolledStudents([]);
        }
      } catch (err) {
        console.error("Error loading enrolled students for test:", err);
      } finally {
        setLoadingEnrolledStudents(false);
      }
    }
    loadEnrolledStudents();
  }, [isSpecialTest, selectedCourseUnit, selectedCourse]);

  // Load enrolled students for edit special test modal
  useEffect(() => {
    async function loadEditEnrolledStudents() {
      if (!editingTestModal || !editTestIsSpecial) return;
      setLoadingEditEnrolledStudents(true);
      try {
        let endpoint = '';
        if (editingTestModal.course_unit) {
          endpoint = `/course-units/${editingTestModal.course_unit}/enrolled_students/`;
        } else if (editingTestModal.course) {
          endpoint = `/courses/${editingTestModal.course}/enrolled_students/`;
        }
        if (endpoint) {
          const res = await api.get(endpoint);
          setEditEnrolledStudents(res || []);
        }
      } catch (err) {
        console.error("Error loading enrolled students for edit test:", err);
      } finally {
        setLoadingEditEnrolledStudents(false);
      }
    }
    loadEditEnrolledStudents();
  }, [editingTestModal, editTestIsSpecial]);

  const handleDownloadTestTxt = async (testItem) => {
    try {
      let authHeader = '';
      const tokensStr = localStorage.getItem('ciu_tokens');
      if (tokensStr) {
        try {
          const tokens = JSON.parse(tokensStr);
          if (tokens && tokens.access) authHeader = `Bearer ${tokens.access}`;
        } catch (e) {}
      }
      const baseUrl = getApiBaseUrl();
      const res = await fetch(`${baseUrl}/tests/${testItem.id}/export_txt/`, {
        headers: authHeader ? { 'Authorization': authHeader } : {}
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || 'Failed to download test question paper in TXT format.');
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const cleanTitle = (testItem.title || 'Test').replace(/[^a-zA-Z0-9_-]/g, '_');
      a.download = `${testItem.course_code || 'CIU'}_${cleanTitle}_Test.txt`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      setSuccessMsg(`Downloaded "${testItem.title}" question paper in TXT format.`);
    } catch (err) {
      setErrorMsg(err.message || 'Error downloading test in TXT format.');
    }
  };

  const handleOpenEditTestModal = (testItem) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && testItem.lecturer !== user.id && testItem.lecturer_name !== user.username) {
      setErrorMsg('Permission Denied: You can only edit tests created by you.');
      return;
    }
    setEditingTestModal(testItem);
    setEditTitle(testItem.title);
    setEditDuration(testItem.duration_minutes || 30);
    setEditPassPercentage(testItem.pass_percentage || 50);
    setEditAllowedAttempts(testItem.allowed_attempts || 1);
    setEditScheduledStart(toUgandanDatetimeLocal(testItem.scheduled_start));
    setEditDueDate(toUgandanDatetimeLocal(testItem.due_date));
    setEditSemester(String(testItem.semester ?? 0));
    setEditYearOfStudy(String(testItem.year_of_study ?? 0));
    setEditAcademicYear(testItem.academic_year || '2026/2027');
    setEditTestIsSpecial(testItem.is_special || false);
    setEditTestSpecialStudents(testItem.special_students || []);
    setEditTestStudentSearch('');
  };

  const handleSaveEditTest = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly || !editingTestModal) return;
    if (editTestIsSpecial && editTestSpecialStudents.length === 0) {
      setErrorMsg('Validation Error: Please select at least one student for this special test assessment.');
      return;
    }
    if (editScheduledStart && new Date(editScheduledStart).getTime() < Date.now() - 60000) {
      setErrorMsg('Validation Error: Test start date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
      return;
    }
    if (editDueDate) {
      if (new Date(editDueDate).getTime() < Date.now() - 60000) {
        setErrorMsg('Validation Error: Test stop date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
        return;
      }
      if (editScheduledStart && new Date(editDueDate).getTime() <= new Date(editScheduledStart).getTime()) {
        setErrorMsg('Validation Error: Stop date & time must be strictly after the start date & time.');
        return;
      }
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        title: editTitle,
        duration_minutes: parseInt(editDuration),
        pass_percentage: parseFloat(editPassPercentage),
        pass_mark: parseFloat(editPassPercentage),
        allowed_attempts: parseInt(editAllowedAttempts),
        scheduled_start: getUgandanISOString(editScheduledStart),
        due_date: getUgandanISOString(editDueDate),
        semester: parseInt(editSemester || 0),
        year_of_study: parseInt(editYearOfStudy || 0),
        academic_year: (editAcademicYear || '2026/2027').trim(),
        additional_course_units: [],
        is_special: editTestIsSpecial,
        special_students: editTestIsSpecial ? editTestSpecialStudents.map(id => parseInt(id)) : []
      };

      await api.patch(`/tests/${editingTestModal.id}/`, payload);
      setSuccessMsg(`Test paper '${editTitle}' updated successfully!`);
      setEditingTestModal(null);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update test paper.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateTest = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly) return;
    const finalCourseIds = targetCourseIds.length > 0 ? targetCourseIds : (selectedCourse ? [parseInt(selectedCourse)] : []);
    if (!title || (finalCourseIds.length === 0 && !selectedCourseUnit)) {
      setErrorMsg('Please specify a test title, course unit, and course program(s).');
      return;
    }
    if (!isAdmin && yearOfStudy === 0 && !selectedCourseUnit) {
      setErrorMsg('Only System Administrators can set tests for All Course Units & All Years (Year 0). Please select an assigned course unit.');
      return;
    }
    if (scheduledStart && new Date(scheduledStart).getTime() < Date.now() - 60000) {
      setErrorMsg('Validation Error: Test start date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
      return;
    }
    if (dueDate) {
      if (new Date(dueDate).getTime() < Date.now() - 60000) {
        setErrorMsg('Validation Error: Test stop date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
        return;
      }
      if (scheduledStart && new Date(dueDate).getTime() <= new Date(scheduledStart).getTime()) {
        setErrorMsg('Validation Error: Stop date & time must be strictly after the start date & time.');
        return;
      }
    }
    if (isSpecialTest && specialStudentIds.length === 0) {
      setErrorMsg('Validation Error: Please select at least one student for this special test assessment.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      let finalTitle = title.trim();
      const unitObj = courseUnits.find(u => String(u.id) === String(selectedCourseUnit));
      if (unitObj && unitObj.name && !finalTitle.toLowerCase().includes(unitObj.name.toLowerCase())) {
        finalTitle = `${finalTitle} - ${unitObj.name}`;
      }

      const primaryCourseId = selectedCourse ? parseInt(selectedCourse) : (finalCourseIds[0] || null);
      const extraCourses = finalCourseIds.filter(id => parseInt(id) !== primaryCourseId).map(id => parseInt(id));

      const payload = {
        title: finalTitle,
        course: primaryCourseId,
        additional_courses: extraCourses,
        target_course_ids: finalCourseIds.map(id => parseInt(id)),
        course_unit: selectedCourseUnit ? parseInt(selectedCourseUnit) : null,
        additional_course_units: [],
        category,
        duration_minutes: parseInt(duration),
        pass_percentage: parseFloat(passPercentage),
        pass_mark: parseFloat(passPercentage),
        allowed_attempts: parseInt(allowedAttempts),
        year_of_study: parseInt(yearOfStudy),
        target_years: targetYears.length > 0 ? targetYears.map(y => parseInt(y)) : [parseInt(yearOfStudy || 1)],
        description,
        semester: parseInt(testSemester || 0),
        academic_year: testAcademicYear || '2026/2027',
        is_published: false,
        scheduled_start: getUgandanISOString(scheduledStart),
        due_date: getUgandanISOString(dueDate),
        is_special: isSpecialTest,
        special_students: isSpecialTest ? specialStudentIds.map(id => parseInt(id)) : []
      };

      const created = await api.post('/tests/', payload);
      setSuccessMsg('Test paper saved as DRAFT upon creation! Add your questions below and click "Publish Test" when ready for students.');
      setTitle('');
      setSelectedCourse('');
      setTargetCourseIds([]);
      setTargetYears([]);
      setSelectedCourseUnit('');
      setTargetCourseUnitIds([]);
      setDescription('');
      setScheduledStart('');
      setDueDate('');
      setTestSemester('0');
      setTestAcademicYear('2026/2027');
      setIsSpecialTest(false);
      setSpecialStudentIds([]);
      setSpecialStudentSearch('');
      loadPortalData();
      if (created && !Array.isArray(created)) setSelectedTest(created);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create test paper.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadTxtTest = async (e) => {
    e.preventDefault();
    if (!txtFile && !txtText.trim()) {
      setErrorMsg('Please select a .txt file or paste Aiken formatted text.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const formData = new FormData();
      if (txtFile) {
        formData.append('file', txtFile);
      } else {
        formData.append('txt_text', txtText);
      }

      if (txtMode === 'append' && selectedTest) {
        if (isLecturer && selectedTest.lecturer !== user?.id && selectedTest.lecturer_name !== user?.username) {
          setErrorMsg('Permission Denied: You can only import questions into tests created by you.');
          setSubmitting(false);
          return;
        }
        const res = await api.post(`/tests/${selectedTest.id}/import_txt_questions/`, formData);
        setSuccessMsg(res.detail || `Successfully imported ${res.questions_imported || 0} questions into test!`);
        setShowTxtModal(false);
        setTxtFile(null);
        setTxtText('');
        const qData = await api.get(`/test-questions/?test_id=${selectedTest.id}`);
        setQuestions(qData || []);
        loadPortalData();
      } else {
        if (!txtCourseUnit) {
          setErrorMsg('Please select a Course Unit for the new test.');
          setSubmitting(false);
          return;
        }
        let testImportTitle = (txtTitle || 'Aiken Imported Test').trim();
        const cuObj = courseUnits.find(u => String(u.id) === String(txtCourseUnit));
        if (cuObj && cuObj.name && !testImportTitle.toLowerCase().includes(cuObj.name.toLowerCase())) {
          testImportTitle = `${testImportTitle} - ${cuObj.name}`;
        }
        formData.append('title', testImportTitle);
        formData.append('course_unit', txtCourseUnit);
        formData.append('category', txtCategory);
        formData.append('duration_minutes', txtDuration);
        formData.append('semester', testSemester || '0');
        formData.append('academic_year', testAcademicYear || '2026/2027');
        if (txtScheduledStart) formData.append('scheduled_start', txtScheduledStart);
        if (txtDueDate) formData.append('due_date', txtDueDate);

        const res = await api.post('/tests/create_from_txt/', formData);
        setSuccessMsg(res.detail || `Test "${res.title}" created with ${res.questions_count || 0} questions!`);
        setShowTxtModal(false);
        setTxtFile(null);
        setTxtText('');
        loadPortalData();
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to import .txt test paper. Check Aiken formatting.');
    } finally {
      setSubmitting(false);
    }
  };

  const downloadSampleAiken = () => {
    const sample = `A patient correctly states their name but cannot identify the hospital or date. How should this be documented?
A. Alert and oriented ×3
B. Alert and oriented ×2
C. Disoriented
D. Confused
ANSWER: B

A patient opens eyes only when painful stimuli is applied. This level of consciousness is:
A. Lethargic
B. Obtunded
C. Stuporous
D. Comatose
ANSWER: C

Double vision (diplopia) indicates dysfunction of:
A. CN I
B. CN II
C. CN III, IV, or VI
D. CN VIII
ANSWER: C`;
    const blob = new Blob([sample], { type: 'text/plain' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_aiken_questions.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  const handleTogglePublish = async (testItem) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && testItem.lecturer !== user?.id && testItem.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only publish or unpublish tests created by you.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/tests/${testItem.id}/publish/`);
      setSuccessMsg(res.detail);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.message || 'Publication status toggle failed.');
    }
  };

  const handlePreviewScorecard = async (testItem) => {
    try {
      setLoadingScorecardPreview(true);
      const data = await api.get(`/tests/${testItem.id}/preview_scorecard/`);
      setScorecardPreviewData(data);
      setEditingQId(null);
      setShowScorecardAddQ(false);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load scorecard preview.');
    } finally {
      setLoadingScorecardPreview(false);
    }
  };

  const handleSaveScorecardQuestion = async (testId, qId = null) => {
    if (isLecturer && scorecardPreviewData) {
      if (scorecardPreviewData.lecturer !== user?.id && scorecardPreviewData.lecturer_name !== user?.username) {
        setErrorMsg('Permission Denied: You can only edit questions on tests that you created.');
        return;
      }
    }
    try {
      if (qId) {
        await api.patch(`/test-questions/${qId}/`, qEditForm);
        setSuccessMsg('Question updated successfully inside scorecard!');
      } else {
        await api.post(`/tests/${testId}/questions/`, qEditForm);
        setSuccessMsg('New question added to scorecard!');
      }
      setEditingQId(null);
      setShowScorecardAddQ(false);
      const updated = await api.get(`/tests/${testId}/preview_scorecard/`);
      setScorecardPreviewData(updated);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save question.');
    }
  };

  const handleDeleteScorecardQuestion = (testId, qId) => {
    if (isLecturer && scorecardPreviewData) {
      if (scorecardPreviewData.lecturer !== user?.id && scorecardPreviewData.lecturer_name !== user?.username) {
        setErrorMsg('Permission Denied: You can only delete questions from tests that you created.');
        return;
      }
    }
    showConfirm({
      title: 'Delete Question',
      description: 'Are you sure you want to delete this question from the scorecard?',
      confirmText: 'Delete Question',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        try {
          await api.delete(`/test-questions/${qId}/`);
          setSuccessMsg('Question deleted from scorecard.');
          const updated = await api.get(`/tests/${testId}/preview_scorecard/`);
          setScorecardPreviewData(updated);
          closeConfirm();
          loadPortalData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete question.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleToggleResultsRelease = async (testItem) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && testItem.lecturer !== user?.id && testItem.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only release or withhold results for tests you created.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/tests/${testItem.id}/release_results/`);
      setSuccessMsg(res.detail);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle test results release status.');
    }
  };

  const handleToggleProctoring = async () => {
    if (!isStrictAdmin || isExecutiveReadOnly) {
      setErrorMsg('Institutional Policy: Only system administrators are authorized to toggle live proctoring settings.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-settings/toggle/');
      setSuccessMsg(res.detail);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle proctoring.');
    }
  };

  const handleToggleTabSwitchAutoSubmit = async () => {
    if (!isStrictAdmin || isExecutiveReadOnly) {
      setErrorMsg('Institutional Policy: Only system administrators are authorized to toggle the 3-tab auto-submit policy.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-settings/toggle_tab_switch_auto_submit/');
      setSuccessMsg(res.detail || 'Tab switch auto-submit rule updated successfully.');
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to toggle tab switch auto-submit.');
    }
  };

  const handleSelectTestForQuestions = async (testItem) => {
    setSelectedTest(testItem);
    setActiveTab('builder');
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const qData = await api.get(`/tests/${testItem.id}/questions/`);
      setQuestions(qData || []);
    } catch (err) {
      setErrorMsg('Failed to fetch questions for selected test.');
    }
  };

  const handleStartNewTestBuilder = () => {
    setSelectedTest(null);
    setQuestions([]);
    setTitle('');
    setSelectedCourse('');
    setTargetCourseIds([]);
    setTargetYears([]);
    setSelectedCourseUnit('');
    setTargetCourseUnitIds([]);
    setDescription('');
    setScheduledStart('');
    setDueDate('');
    setTestSemester('0');
    setTestAcademicYear('2026/2027');
    setActiveTab('builder');
  };

  const hasActiveCatalogFilters = Boolean(
    searchQuery.trim() ||
    (selectedFacultyFilter !== 'All') ||
    (selectedTestStatusFilter !== 'All') ||
    selectedCourseFilter ||
    selectedCourseUnitFilter ||
    selectedCategoryFilter ||
    (selectedSemesterFilter !== 'All') ||
    (selectedAcademicYearFilter !== 'All')
  );

  const handleResetCatalogFilters = () => {
    setSearchQuery('');
    setSelectedFacultyFilter('All');
    setSelectedTestStatusFilter('All');
    setSelectedCourseFilter('');
    setSelectedCourseUnitFilter('');
    setSelectedCategoryFilter('');
    setSelectedSemesterFilter('All');
    setSelectedAcademicYearFilter('All');
  };

  const renderSubmissionTypeBadge = (type, reason, completedAt = undefined) => {
    const t = (type || '').toLowerCase();
    if (completedAt === null || completedAt === false || t === 'in_progress') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-50 text-blue-800 border border-blue-200">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
          <span>In Progress</span>
        </span>
      );
    }
    if (t === 'security logs' || (reason && (reason.toLowerCase().includes('security') || reason.toLowerCase().includes('tab switch') || reason.toLowerCase().includes('lockdown')))) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-red-100 text-red-800 border border-red-300">
          <span>🛡️</span>
          <span>Security Logs</span>
        </span>
      );
    }
    if (t === 'system' || (reason && (reason.toLowerCase().includes('duration') || reason.toLowerCase().includes('timeout') || reason.toLowerCase().includes('window closed') || reason.toLowerCase().includes('auto-finalized') || reason.toLowerCase().includes('ended')))) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
          <span>⏱️</span>
          <span>System Auto</span>
        </span>
      );
    }
    if (t === 'manual') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
          <span>✅</span>
          <span>Manual</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-slate-100 text-slate-700 border border-slate-300">
        <span>⏱️</span>
        <span>Auto-Submit</span>
      </span>
    );
  };

  const handleAddQuestion = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly) return;
    if (isLecturer && selectedTest?.lecturer !== user?.id && selectedTest?.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only add or edit questions on tests created by you.');
      return;
    }
    if (!qText || !correctAnswer) {
      setErrorMsg('Please enter question text and specify correct answer.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        section: (qSection || 'A').toUpperCase().trim(),
        question_number: (qNumber || '').trim(),
        question_text: qText.trim(),
        question_type: qType,
        option_a: optA.trim(),
        option_b: optB.trim(),
        option_c: optC.trim(),
        option_d: optD.trim(),
        correct_answer: correctAnswer.trim(),
        points: parseFloat(points) || 1.0,
        explanation: explanation ? explanation.trim() : ''
      };

      if (editingQuestionId) {
        await api.patch(`/test-questions/${editingQuestionId}/`, payload);
        setSuccessMsg(`Question ${qNumber || ''} updated successfully!`);
      } else {
        await api.post(`/tests/${selectedTest.id}/questions/`, payload);
        setSuccessMsg('New question added to test!');
      }

      setEditingQuestionId(null);
      setQNumber('');
      setQSection('A');
      setQText('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');
      setExplanation('');

      const qData = await api.get(`/tests/${selectedTest.id}/questions/`);
      setQuestions(qData || []);
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Question save failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkSeedQuestions = async (testId) => {
    if (isExecutiveReadOnly) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/tests/${testId}/bulk_add_questions/`);
      setSuccessMsg(res.detail);
      if (selectedTest && selectedTest.id === testId) {
        const qData = await api.get(`/tests/${testId}/questions/`);
        setQuestions(qData || []);
      }
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to seed sample questions.');
    }
  };

  const startTestAttempt = async (testId) => {
    setErrorMsg('');
    const targetTest = tests.find(t => t.id === testId);
    if (user?.role === 'student' && targetTest) {
      const nowMs = Date.now();
      if (targetTest.due_date && new Date(targetTest.due_date).getTime() < nowMs) {
        setErrorMsg('Test Access Denied: The deadline (due date) for submitting this test has passed.');
        return;
      }
      if (targetTest.scheduled_start && targetTest.duration_minutes) {
        const stopTimeMs = new Date(targetTest.scheduled_start).getTime() + (targetTest.duration_minutes + 3) * 60 * 1000;
        if (nowMs > stopTimeMs) {
          setErrorMsg('Test Access Denied: The test period has expired.');
          return;
        }
      }
    }
    
    // Tuition Fee Gate Check: Must have at least 50% tuition clearance (TESTS API, EXAMS API, manual >= 50%, or temporary override)!
    const isTestGateOff = clearanceGateSetting?.is_test_50_gate_enabled === false ||
      String(clearanceGateSetting?.is_test_50_gate_enabled) === 'false' ||
      user?.is_test_50_gate_enabled === false ||
      String(user?.is_test_50_gate_enabled) === 'false';
    const tuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
    const isTestCleared = isTestGateOff || Boolean(user?.is_test_cleared) || (tuitionPaid >= 50.0) || Boolean(user?.is_temp_cleared);

    if (user?.role === 'student' && !isTestCleared) {
      setFeeGateMessage(`Test Access Barred: Continuous assessment quizzes require at least 50% tuition fee clearance or CIU Cleared Students API verification. Your current clearance is ${tuitionPaid}%. Please visit the Bursar / Finance Office to clear your fees.`);
      setShowFeeGateModal(true);
      return;
    }

    try {
      await api.post(`/tests/${testId}/start_attempt/`);
      router.push(`/dashboard/tests/${testId}`);
    } catch (err) {
      if (err.message && err.message.includes('50%')) {
        setFeeGateMessage(err.message);
        setShowFeeGateModal(true);
      } else {
        setErrorMsg(err.message || 'Failed to launch test.');
      }
    }
  };

  const startTest = startTestAttempt;

  const downloadResultsCSV = (testId) => {
    downloadProtectedFile(`/tests/${testId}/export_csv/`);
  };

  // Filtered Tests
  const filteredTests = tests.filter((t) => {
    const fCode = t.faculty_code || (courses.find(c => c.id === t.course)?.faculty_code);
    if (user?.role === 'student') {
      const assignedIds = user?.assigned_courses || [];
      const assignedCodes = user?.assigned_course_codes || [];
      const isDesignatedSpecial = t.is_special && (
        (t.special_students && t.special_students.includes(user.id)) ||
        (t.special_students_details && t.special_students_details.some(s => s.id === user.id))
      );

      if (!isDesignatedSpecial && (assignedIds.length > 0 || assignedCodes.length > 0)) {
        const matchesPrimaryOrExtra =
          assignedIds.includes(t.course) ||
          assignedCodes.includes(t.course_code) ||
          (t.course_unit_course && assignedIds.includes(t.course_unit_course)) ||
          (t.course_unit_course_code && assignedCodes.includes(t.course_unit_course_code)) ||
          (t.additional_courses && t.additional_courses.some(id => assignedIds.includes(id))) ||
          (t.additional_course_details && t.additional_course_details.some(cd => assignedIds.includes(cd.id) || assignedCodes.includes(cd.code))) ||
          (t.additional_course_unit_details && t.additional_course_unit_details.some(ud => assignedIds.includes(ud.course_id) || assignedCodes.includes(ud.course_code)));
        if (!matchesPrimaryOrExtra) return false;
      }
      // Semester check
      const sem = t.semester ?? t.course_unit_semester;
      if (sem && sem !== 0 && studentSem && sem !== studentSem) {
        return false;
      }
      // Year of study check
      const yr = t.year_of_study ?? t.course_unit_year_of_study;
      if (yr && yr !== 0 && studentYear && yr !== studentYear) {
        return false;
      }
      // Academic year check
      if (user?.academic_year && t.academic_year && t.academic_year !== 'All' && t.academic_year.toLowerCase() !== user.academic_year.toLowerCase()) {
        return false;
      }
    }

    if (isLecturer) {
      if (scopedFaculties.length > 0 && !scopedFaculties.some(f => f.code === fCode || f.id === t.faculty_id)) {
        return false;
      }
      const isCourseScoped = (assignedCourses || []).some(c => c.id === t.course || c.code === t.course_code || (t.additional_courses && t.additional_courses.includes(c.id))) ||
        courseUnits.some(u => (u.id === t.course_unit || (t.additional_course_units && t.additional_course_units.includes(u.id))) && (u.lecturer_details?.some(l => l.id === user.id) || u.lecturers?.includes(user.id)));
      if (!isCourseScoped) {
        return false;
      }
    }
    if (isFacultyAdmin || isFacultySecretary) {
      if (scopedFaculties.length > 0 && !scopedFaculties.some(f => f.code === fCode || f.id === t.faculty_id)) {
        return false;
      }
    }

    const matchesSearch = t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          t.course_code.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (t.lecturer_name && t.lecturer_name.toLowerCase().includes(searchQuery.toLowerCase()));
    
    const matchesCourse = selectedCourseFilter ? (
      t.course === parseInt(selectedCourseFilter) ||
      (t.additional_courses && t.additional_courses.includes(parseInt(selectedCourseFilter)))
    ) : true;

    const matchesCourseUnit = selectedCourseUnitFilter ? (
      t.course_unit === parseInt(selectedCourseUnitFilter) ||
      (t.additional_course_units && t.additional_course_units.includes(parseInt(selectedCourseUnitFilter)))
    ) : true;

    const matchesStatus = selectedTestStatusFilter === 'All' ? true : (() => {
      const s = t.status || (
        t.due_date && new Date(t.due_date).getTime() < Date.now() ? 'Ended' :
        t.scheduled_start && new Date(t.scheduled_start).getTime() > Date.now() ? 'Scheduled' : 'In Progress'
      );
      return s.toLowerCase() === selectedTestStatusFilter.toLowerCase();
    })();

    const matchesCategory = selectedCategoryFilter ? t.category === selectedCategoryFilter : true;
    const matchesFaculty = selectedFacultyFilter === 'All' ? true : fCode === selectedFacultyFilter;
    const matchesSemester = selectedSemesterFilter === 'All' ? true : (
      t.semester === parseInt(selectedSemesterFilter) ||
      t.course_unit_semester === parseInt(selectedSemesterFilter) ||
      t.semester === 0
    );
    const matchesAcademicYear = selectedAcademicYearFilter === 'All' ? true : (
      !t.academic_year || t.academic_year === 'All' || t.academic_year.toLowerCase() === selectedAcademicYearFilter.toLowerCase()
    );
    const matchesDate = !selectedDateFilter ? true : (() => {
      const getUgandanDateOnly = (dStr) => {
        if (!dStr) return null;
        try {
          return new Date(dStr).toLocaleDateString('en-CA', { timeZone: 'Africa/Kampala' });
        } catch (e) {
          return null;
        }
      };
      const startDate = getUgandanDateOnly(t.scheduled_start);
      const dueDate = getUgandanDateOnly(t.due_date);
      const createdDate = getUgandanDateOnly(t.created_at);
      return startDate === selectedDateFilter || dueDate === selectedDateFilter || createdDate === selectedDateFilter;
    })();
    return matchesSearch && matchesCourse && matchesCourseUnit && matchesStatus && matchesCategory && matchesFaculty && matchesSemester && matchesAcademicYear && matchesDate;
  });

  // Calculate Metrics
  const activeTestsCount = user?.role === 'student'
    ? filteredTests.filter(t => t.is_published).length
    : tests.filter(t => t.is_published).length;
  const totalSubmissions = attempts.filter(a => a.completed_at).length;
  const passRate = attempts.length > 0 ? ((attempts.filter(a => a.passed).length / attempts.length) * 100).toFixed(1) : '0';

  // Group Tests under Faculties for Staff
  const activeFacultiesList = (isLecturer || user?.role === 'student' || isDean || isFacultyAdmin || isFacultySecretary) ? scopedFaculties : faculties;
  
  const testFacultyGroups = activeFacultiesList.map(fac => {
    const facTests = filteredTests.filter(t => {
      const fCode = t.faculty_code || (courses.find(c => c.id === t.course)?.faculty_code);
      return fCode === fac.code;
    });
    return { faculty: fac, tests: facTests };
  });

  const unassignedTests = filteredTests.filter(t => {
    const fCode = t.faculty_code || (courses.find(c => c.id === t.course)?.faculty_code);
    return !activeFacultiesList.some(f => f.code === fCode);
  });

  const testFacultyCourseTree = useMemo(() => {
    return activeFacultiesList.map(fac => {
      const facCourses = courses.filter(c => c.faculty === fac.id || c.faculty_id === fac.id || (c.faculty_code && fac.code && c.faculty_code.toLowerCase() === fac.code.toLowerCase()));
      const courseGroups = facCourses.map(course => {
        const courseTests = filteredTests.filter(t => {
          return t.course === course.id || t.course_code === course.code || (t.additional_courses && t.additional_courses.includes(course.id));
        });
        return { course, tests: courseTests };
      }).filter(cg => cg.tests.length > 0 || !searchQuery);

      const directFacTests = filteredTests.filter(t => {
        const fCode = t.faculty_code || (courses.find(c => c.id === t.course)?.faculty_code);
        return (fCode && fac.code && fCode.toLowerCase() === fac.code.toLowerCase()) || (t.faculty_id === fac.id);
      });

      const totalCourseTests = courseGroups.reduce((acc, cg) => acc + cg.tests.length, 0);
      const totalTests = Math.max(directFacTests.length, totalCourseTests);

      return {
        faculty: fac,
        courses: courseGroups,
        totalTests
      };
    }).filter(fg => fg.totalTests > 0 || !searchQuery);
  }, [activeFacultiesList, courses, filteredTests, searchQuery]);

  const isTestGateOff = clearanceGateSetting?.is_test_50_gate_enabled === false ||
    String(clearanceGateSetting?.is_test_50_gate_enabled) === 'false' ||
    user?.is_test_50_gate_enabled === false ||
    String(user?.is_test_50_gate_enabled) === 'false';
  const studentTuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
  const isStudentTestCleared = isTestGateOff || Boolean(user?.is_test_cleared) || (studentTuitionPaid >= 50.0) || Boolean(user?.is_temp_cleared);

  const TESTS_PER_PAGE = 20;
  const totalTestPages = Math.max(1, Math.ceil(filteredTests.length / TESTS_PER_PAGE));
  const safeTestPage = Math.min(testCatalogPage, totalTestPages);
  const paginatedFilteredTests = filteredTests.slice((safeTestPage - 1) * TESTS_PER_PAGE, safeTestPage * TESTS_PER_PAGE);

  const renderGroupedTestTree = () => {
    return (
      <div className="space-y-4">
        {testFacultyCourseTree.length === 0 && unassignedTests.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
            <span className="text-3xl block">📝</span>
            <p className="text-slate-700 font-bold text-sm">No tests found under assigned faculties &amp; courses</p>
          </div>
        ) : (
          <>
            {testFacultyCourseTree.map(fGroup => (
              <details key={fGroup.faculty.id} open className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden group">
                <summary className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between cursor-pointer font-bold text-slate-900 text-xs select-none">
                  <div className="flex items-center gap-2">
                    <span className="text-base">🏢</span>
                    <span>{fGroup.faculty.name} ({fGroup.faculty.code})</span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                    {fGroup.totalTests} Test{fGroup.totalTests === 1 ? '' : 's'}
                  </span>
                </summary>
                <div className="p-4 space-y-3.5">
                  {fGroup.courses.length === 0 ? (
                    <p className="text-slate-400 text-xs italic py-2">No course-specific tests scheduled in this faculty.</p>
                  ) : (
                    fGroup.courses.map(cGroup => (
                      <div key={cGroup.course.id} className="p-3.5 bg-slate-50/70 rounded-xl border border-slate-200 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <h4 className="font-extrabold text-xs text-slate-800 flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-brand-light/10 text-brand-dark font-mono text-[10px]">
                              {cGroup.course.code}
                            </span>
                            <span>{cGroup.course.name}</span>
                          </h4>
                          <span className="text-[10px] font-bold text-slate-500">
                            {cGroup.tests.length} Test{cGroup.tests.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {cGroup.tests.map(t => {
                            const myAttempt = attempts.find(a => a.test === t.id);
                            return (
                              <div key={t.id} className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2 text-xs">
                                <div className="flex items-start justify-between gap-1.5">
                                  <span className="font-bold text-slate-900 block truncate" title={t.title}>{t.title}</span>
                                  <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase shrink-0 ${t.is_published ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                    {t.is_published ? 'Published' : 'Draft'}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  Unit: <strong className="text-slate-700">{t.course_unit_name || 'N/A'}</strong> · Lecturer: {t.lecturer_name || 'N/A'}
                                </p>
                                <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10.5px]">
                                  <span className="text-slate-400">Duration: {t.duration_minutes}m · Pass: {t.pass_percentage}% · {t.academic_year || 'Current'}</span>
                                  {user?.role === 'student' ? (
                                    <div className="flex items-center gap-1.5">
                                      {myAttempt ? (
                                        myAttempt.status === 'completed' ? (
                                          <button
                                            type="button"
                                            onClick={() => handleViewStudentScorecard(myAttempt)}
                                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold rounded-lg transition-all shadow-xs cursor-pointer"
                                          >
                                            📊 Scorecard
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => router.push(`/dashboard/tests/${t.id}`)}
                                            className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold rounded-lg transition-all shadow-xs cursor-pointer"
                                          >
                                            ▶ Resume
                                          </button>
                                        )
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => startTest(t.id)}
                                          disabled={!t.is_active || t.questions_count === 0}
                                          className={`px-2.5 py-1 text-white text-[10px] font-bold rounded-lg shadow-xs transition-all disabled:opacity-50 cursor-pointer ${
                                            !isStudentTestCleared ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-light hover:bg-brand-medium'
                                          }`}
                                          title={!isStudentTestCleared ? '50% Tuition Clearance Required to sit for continuous assessment tests' : 'Launch Test'}
                                        >
                                          {!isStudentTestCleared ? '🔒 50% Req.' : '🚀 Launch'}
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {canBuildTest && (
                                        <button
                                          type="button"
                                          onClick={() => handleSelectTestForQuestions(t)}
                                          className="px-2 py-0.5 bg-brand-light/10 text-brand-dark hover:bg-brand-light/20 rounded font-bold cursor-pointer"
                                        >
                                          Builder
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedTestFilter(String(t.id));
                                          setActiveTab('analytics');
                                        }}
                                        className="px-2 py-0.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded font-bold cursor-pointer text-[10px]"
                                      >
                                        Submissions ({attempts.filter(a => a.test === t.id).length})
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </details>
            ))}
            {unassignedTests.length > 0 && (
              <details open className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden group">
                <summary className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between cursor-pointer font-bold text-slate-900 text-xs select-none">
                  <div className="flex items-center gap-2">
                    <span className="text-base">🌐</span>
                    <span>General &amp; Cross-Faculty Continuous Assessment Tests</span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800">
                    {unassignedTests.length} Test{unassignedTests.length === 1 ? '' : 's'}
                  </span>
                </summary>
                <div className="p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {unassignedTests.map(t => {
                      const myAttempt = attempts.find(a => a.test === t.id);
                      return (
                        <div key={t.id} className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2 text-xs">
                          <div className="flex items-start justify-between gap-1.5">
                            <span className="font-bold text-slate-900 block truncate" title={t.title}>{t.title}</span>
                            <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase shrink-0 ${t.is_published ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                              {t.is_published ? 'Published' : 'Draft'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Unit: <strong className="text-slate-700">{t.course_unit_name || 'N/A'}</strong> · Lecturer: {t.lecturer_name || 'N/A'}
                          </p>
                          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10.5px]">
                            <span className="text-slate-400">Duration: {t.duration_minutes}m · {t.academic_year || 'Current'}</span>
                            {user?.role === 'student' ? (
                              <div className="flex items-center gap-1.5">
                                {myAttempt ? (
                                  myAttempt.status === 'completed' ? (
                                    <button
                                      type="button"
                                      onClick={() => handleViewStudentScorecard(myAttempt)}
                                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold rounded-lg transition-all shadow-xs cursor-pointer"
                                    >
                                      📊 Scorecard
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => router.push(`/dashboard/tests/${t.id}`)}
                                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold rounded-lg transition-all shadow-xs cursor-pointer"
                                    >
                                      ▶ Resume
                                    </button>
                                  )
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startTest(t.id)}
                                    disabled={!t.is_active || t.questions_count === 0}
                                    className={`px-2.5 py-1 text-white text-[10px] font-bold rounded-lg shadow-xs transition-all disabled:opacity-50 cursor-pointer ${
                                      !isStudentTestCleared ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-light hover:bg-brand-medium'
                                    }`}
                                  >
                                    {!isStudentTestCleared ? '🔒 50% Req.' : '🚀 Launch'}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {canBuildTest && (
                                  <button
                                    type="button"
                                    onClick={() => handleSelectTestForQuestions(t)}
                                    className="px-2 py-0.5 bg-brand-light/10 text-brand-dark hover:bg-brand-light/20 rounded font-bold cursor-pointer"
                                  >
                                    Builder
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedTestFilter(String(t.id));
                                    setActiveTab('analytics');
                                  }}
                                  className="px-2 py-0.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded font-bold cursor-pointer text-[10px]"
                                >
                                  Submissions ({attempts.filter(a => a.test === t.id).length})
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </details>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-8 animate-fade-in w-full">
      
      {/* Header & Metrics */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-bold text-slate-850">CIU Continuous Assessment &amp; Test Portal</h2>
          <p className="text-slate-500 text-xs font-medium mt-0.5">Timed tests, automatic score release controls, live proctoring, and question banks.</p>
        </div>

        {/* Quick Metrics Bar & Proctoring Badge */}
        <div className="flex flex-wrap items-center gap-3">

          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${proctoringSetting.is_proctoring_enabled ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            <span className="w-2.5 h-2.5 rounded-full bg-red-600"></span>
            <span className="text-xs font-extrabold uppercase">
              {proctoringSetting.is_proctoring_enabled ? 'Proctoring: ACTIVE' : 'Proctoring: OFF'}
            </span>
            {isStrictAdmin && !isExecutiveReadOnly && (
              <button
                type="button"
                onClick={handleToggleProctoring}
                className="ml-2 px-2 py-0.5 bg-brand-dark text-white text-[10px] font-bold rounded hover:bg-brand-medium cursor-pointer"
              >
                Toggle
              </button>
            )}
          </div>

          {/* 3-Tab Violation Auto-Submission Switch */}
          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${proctoringSetting.auto_submit_on_tab_switch !== false ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            <span className={`w-2.5 h-2.5 rounded-full ${proctoringSetting.auto_submit_on_tab_switch !== false ? 'bg-amber-600' : 'bg-slate-400'}`}></span>
            <span className="text-xs font-extrabold uppercase">
              3-Tab Auto-Submit: {proctoringSetting.auto_submit_on_tab_switch !== false ? 'ON' : 'OFF'}
            </span>
            {isStrictAdmin && !isExecutiveReadOnly && (
              <button
                type="button"
                onClick={handleToggleTabSwitchAutoSubmit}
                className="ml-2 px-2 py-0.5 bg-brand-dark text-white text-[10px] font-bold rounded hover:bg-brand-medium cursor-pointer"
                title="Toggle whether 3 tab switches automatically submit the candidate test paper"
              >
                Toggle
              </button>
            )}
          </div>

          {/* View Mode Toggle: Flat Catalog vs Grouped by Faculty & Course */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setTestViewMode('flat')}
              className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${testViewMode === 'flat' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              📋 Flat Table
            </button>
            <button
              type="button"
              onClick={() => setTestViewMode('grouped')}
              className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${testViewMode === 'grouped' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              🏢 Grouped by Faculty &amp; Course
            </button>
          </div>

          <div className="green-card px-3.5 py-1.5 rounded-xl text-center">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Active Tests</span>
            <span className="text-sm font-extrabold text-brand-dark">{activeTestsCount}</span>
          </div>
          <div className="green-card px-3.5 py-1.5 rounded-xl text-center">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Submissions</span>
            <span className="text-sm font-extrabold text-brand-medium">{totalSubmissions}</span>
          </div>
          <div className="green-card px-3.5 py-1.5 rounded-xl text-center">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Pass Rate</span>
            <span className="text-sm font-extrabold text-emerald-600">{passRate}%</span>
          </div>
        </div>
      </div>

      {/* Alert Messages */}
      {errorMsg && (
        <div className="p-3 bg-red-50 border-l-4 border-red-500 rounded text-red-700 text-xs font-semibold animate-slide-up">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border-l-4 border-brand-emerald rounded text-brand-medium text-xs font-semibold animate-slide-up">
          {successMsg}
        </div>
      )}

      {/* Primary Navigation & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
        {/* Left: Section Tabs */}
        <div className="flex items-center space-x-2 sm:space-x-4 overflow-x-auto pb-1 sm:pb-0">
          <button
            onClick={() => setActiveTab('catalog')}
            className={`pb-3 text-xs font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${
              activeTab === 'catalog'
                ? 'border-brand-light text-brand-dark'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            <span>📋 Test Catalog</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              activeTab === 'catalog' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
            }`}>
              {filteredTests.length}
            </span>
          </button>

          {canBuildTest && (
            <button
              onClick={() => setActiveTab('builder')}
              className={`pb-3 text-xs font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${
                activeTab === 'builder'
                  ? 'border-brand-light text-brand-dark'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <span>🛠️ Test Builder & Studio</span>
              {selectedTest ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200 truncate max-w-[140px]">
                  {selectedTest.course_code || selectedTest.code || selectedTest.title}
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                  New
                </span>
              )}
            </button>
          )}

          {isStaff && (
            <button
              onClick={() => setActiveTab('analytics')}
              className={`pb-3 text-xs font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${
                activeTab === 'analytics'
                  ? 'border-brand-light text-brand-dark'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <span>📊 Submissions & Results</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === 'analytics' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
              }`}>
                {totalSubmissions}
              </span>
            </button>
          )}

          {isStaff && (
            <button
              type="button"
              onClick={() => setActiveTab('proctoring')}
              className={`pb-3 text-xs font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${
                activeTab === 'proctoring'
                  ? 'border-brand-light text-brand-dark'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <span>🎥 Live Proctoring</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === 'proctoring' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
              }`}>
                {liveProctorFeeds.length}
              </span>
            </button>
          )}

          {!isStaff && (
            <button
              onClick={() => setActiveTab('history')}
              className={`pb-3 text-xs font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${
                activeTab === 'history'
                  ? 'border-brand-light text-brand-dark'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <span>📈 My Performance</span>
            </button>
          )}
        </div>

        {/* Right: Quick Action Buttons */}
        <div className="flex items-center space-x-2 shrink-0">
          {canBuildTest && activeTab === 'catalog' && (
            <button
              type="button"
              onClick={handleStartNewTestBuilder}
              className="px-3.5 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center space-x-1.5 cursor-pointer"
              title="Create a new test paper from scratch in Test Builder"
            >
              <span>➕ Create New Test</span>
            </button>
          )}

          {activeTab === 'builder' && (
            <button
              type="button"
              onClick={() => setActiveTab('catalog')}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 transition-all flex items-center space-x-1.5 cursor-pointer"
              title="Return to the Test Catalog"
            >
              <span>← View Test Catalog</span>
            </button>
          )}
        </div>
      </div>

      {/* Catalog Filter Toolbar (Organized & Rendered ONLY for Catalog Tab) */}
      {activeTab === 'catalog' && (
        <div className="green-card p-4 rounded-2xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-100 pb-2.5">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                Filter & Search Catalog
              </span>
              <span className="text-[11px] text-slate-500 font-medium">
                ({filteredTests.length} tests matching)
              </span>
            </div>

            {hasActiveCatalogFilters && (
              <button
                type="button"
                onClick={handleResetCatalogFilters}
                className="text-xs font-bold text-red-600 hover:text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg transition-all flex items-center space-x-1 cursor-pointer"
              >
                <span>✕ Reset All Filters</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search bar */}
            <div className="flex items-center space-x-1.5">
              <input
                type="text"
                placeholder="Search tests, courses, lecturers..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs w-full sm:w-52 focus:outline-none focus:ring-1 focus:ring-brand-light"
              />
            </div>

            {/* Staff Faculty Filter */}
            {isStaff && (
              <div className="flex items-center space-x-1">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Faculty:</span>
                <select
                  value={selectedFacultyFilter}
                  onChange={(e) => {
                    setSelectedFacultyFilter(e.target.value);
                    setSelectedCourseFilter('');
                    setSelectedCourseUnitFilter('');
                  }}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Faculties ({activeFacultiesList.length})</option>
                  {activeFacultiesList.map((f) => (
                    <option key={f.id} value={f.code}>[{f.code}] {f.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Test Status Filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Status:</span>
              <select
                value={selectedTestStatusFilter}
                onChange={(e) => setSelectedTestStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Statuses</option>
                <option value="In Progress">🟢 In Progress</option>
                <option value="Scheduled">⏳ Scheduled</option>
                <option value="Ended">🔴 Ended</option>
              </select>
            </div>

            {/* Course filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Course:</span>
              <select
                value={selectedCourseFilter}
                onChange={(e) => {
                  setSelectedCourseFilter(e.target.value);
                  setSelectedCourseUnitFilter('');
                }}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-brand-light max-w-[180px] truncate"
              >
                <option value="">All Courses ({filteredCoursesDropdown.length})</option>
                {filteredCoursesDropdown.map((c) => (
                  <option key={c.id} value={c.id}>[{c.code}] {c.name}</option>
                ))}
              </select>
            </div>

            {/* Course Unit filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Unit:</span>
              <select
                value={selectedCourseUnitFilter}
                onChange={(e) => setSelectedCourseUnitFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-brand-light max-w-[180px] truncate"
              >
                <option value="">All Units ({filteredUnitsDropdown.length})</option>
                {filteredUnitsDropdown.map((u) => (
                  <option key={u.id} value={u.id}>[{u.code}] {u.name}</option>
                ))}
              </select>
            </div>

            {/* Category filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Type:</span>
              <select
                value={selectedCategoryFilter}
                onChange={(e) => setSelectedCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="">All Categories</option>
                <option value="quiz">Quiz</option>
                <option value="practice">Practice Test</option>
                <option value="unit_test">Unit Test</option>
                <option value="midterm">Midterm Test</option>
                <option value="assignment">Assignment Test</option>
              </select>
            </div>

            {/* Semester filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Sem:</span>
              <select
                value={selectedSemesterFilter}
                onChange={(e) => setSelectedSemesterFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Sems</option>
                <option value="1">Sem 1</option>
                <option value="2">Sem 2</option>
              </select>
            </div>

            {/* Academic Year filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Year:</span>
              <select
                value={selectedAcademicYearFilter}
                onChange={(e) => setSelectedAcademicYearFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Years</option>
                <option value="2026/2027">2026/2027</option>
                <option value="2025/2026">2025/2026</option>
                <option value="2024/2025">2024/2025</option>
              </select>
            </div>

            {/* Date filter */}
            <div className="flex items-center space-x-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">📅 Date:</span>
              <div className="flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2 py-0.5">
                <input
                  type="date"
                  value={selectedDateFilter}
                  onChange={(e) => setSelectedDateFilter(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
                  title="Filter tests by start, due, or creation date (Ugandan local time)"
                />
                {selectedDateFilter && (
                  <button
                    type="button"
                    onClick={() => setSelectedDateFilter('')}
                    className="ml-1 text-slate-400 hover:text-slate-600 font-bold text-xs cursor-pointer"
                    title="Clear date filter"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: CATALOG (Organized by Faculty for Staff) */}
      {activeTab === 'catalog' && (
        user.role === 'student' ? (
          /* Student Well-Presented High-Density Tests List View */
          <div className="space-y-4">
            
            {/* Student Clearance Status Banner */}
            {isTestGateOff ? (
              <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-100/50 p-4 rounded-2xl border border-blue-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center space-x-3">
                  <span className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center text-lg font-bold shadow-sm">
                    ✓
                  </span>
                  <div>
                    <h4 className="font-extrabold text-slate-850 text-xs uppercase tracking-wider flex items-center space-x-2">
                      <span>Tuition Clearance Gate (50%) Bypassed</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800 border border-blue-300">
                        Gate Turned Off by Admin
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-600 font-medium">
                      Tuition Clearance Gate (50%) has been turned OFF by Institutional Administration. You are permitted to attempt all continuous assessment tests.
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Assessment Gate</span>
                  <span className="font-extrabold text-xs text-blue-800 bg-white px-2.5 py-1 rounded-xl border border-blue-200 shadow-2xs inline-block">
                    Gate Disabled (Open)
                  </span>
                </div>
              </div>
            ) : isStudentTestCleared ? (
              <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-100/50 p-4 rounded-2xl border border-emerald-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center space-x-3">
                  <span className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-lg font-bold shadow-sm">
                    ✓
                  </span>
                  <div>
                    <h4 className="font-extrabold text-slate-850 text-xs uppercase tracking-wider flex items-center space-x-2">
                      <span>Tuition Clearance Gate (50%+ Cleared)</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                        Active & Eligible
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-600 font-medium">
                      {user?.clearance_source || (user?.is_temp_cleared ? 'Active Accounts Temporary Clearance' : (studentTuitionPaid >= 50.0 ? `Cleared via ${studentTuitionPaid}% Tuition Record` : 'Verified via CIU Cleared Students API (50% Tuition Gate)'))}. You are cleared to take all Continuous Assessment Tests.
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Assessment Gate</span>
                  <span className="font-extrabold text-xs text-emerald-800 bg-white px-2.5 py-1 rounded-xl border border-emerald-200 shadow-2xs inline-block">
                    50% Clearance Required
                  </span>
                </div>
              </div>
            ) : (
              <div className="bg-gradient-to-r from-amber-50 via-rose-50 to-amber-100/40 p-4 rounded-2xl border border-amber-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center space-x-3">
                  <span className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center text-lg font-bold shadow-sm">
                    ⚠️
                  </span>
                  <div>
                    <h4 className="font-extrabold text-slate-850 text-xs uppercase tracking-wider flex items-center space-x-2">
                      <span>50% Tuition Fee Clearance Required for Tests</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                        Action Required
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-600 font-medium">
                      To launch continuous assessment tests, you must have cleared at least 50% tuition via the CIU TESTS API or obtain an Accounts Temporary Clearance override.
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Tuition Gate</span>
                  <span className="font-extrabold text-xs text-amber-800 bg-white px-2.5 py-1 rounded-xl border border-amber-200 shadow-2xs inline-block">
                    50% Required
                  </span>
                </div>
              </div>
            )}

            {testViewMode === 'grouped' ? (
              loading ? (
                <TableSkeleton rows={8} cols={8} />
              ) : filteredTests.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                  <span className="text-3xl block">📝</span>
                  <p className="text-slate-700 font-bold text-sm">No tests match your active filter criteria</p>
                  <p className="text-slate-500 text-xs">There are currently no active tests scheduled for your units.</p>
                </div>
              ) : (
                renderGroupedTestTree()
              )
            ) : (
              <div className="space-y-4">
                {/* List Header Summary */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-center space-x-2">
                <span className="font-extrabold text-slate-800 uppercase tracking-wider">
                  Continuous Assessment Tests
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  {filteredTests.length} Tests
                </span>
              </div>
              <span className="text-slate-500 text-[11px]">
                Showing scheduled quizzes, midterms, and tests for your assigned course units.
              </span>
            </div>

            {/* High-Density Student Tests Table */}
            {loading ? (
              <TableSkeleton rows={6} cols={8} />
            ) : filteredTests.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                <span className="text-3xl block">📝</span>
                <p className="text-slate-700 font-bold text-sm">No tests match your active filter criteria</p>
                <p className="text-slate-500 text-xs">There are currently no active tests scheduled for your units.</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto custom-scrollbar">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                        <th className="px-4 py-3">Test Name & Category</th>
                        <th className="px-3 py-3">Course Unit</th>
                        <th className="px-3 py-3 text-center">Semester & Year</th>
                        <th className="px-3 py-3">Schedule (EAT)</th>
                        <th className="px-3 py-3 text-center">Duration & Pass</th>
                        <th className="px-3 py-3 text-center">Questions</th>
                        <th className="px-3 py-3 text-center">Status & Score</th>
                        <th className="px-4 py-3 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {paginatedFilteredTests.map((testItem) => {
                        const myAttempt = attempts.find(a => a.test === testItem.id);
                        const isExpanded = expandedTestIds.includes(testItem.id);
                        const studentTuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
                        const isTestCleared = isTestGateOff || (studentTuitionPaid >= 50.0) || Boolean(user?.is_test_cleared) || Boolean(user?.is_temp_cleared);

                        return (
                          <Fragment key={testItem.id}>
                            <tr
                              className={`transition-all ${
                                isExpanded
                                  ? 'bg-emerald-50/30 border-l-4 border-l-brand-light'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="px-4 py-3">
                                <div className="space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                                      {testItem.category.replace('_', ' ')}
                                    </span>
                                    {testItem.is_special && (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300">
                                        ⭐ SPECIAL
                                      </span>
                                    )}
                                    <span className="font-extrabold text-slate-900 leading-tight block">
                                      {testItem.title}
                                    </span>
                                  </div>
                                  <span className="text-[11px] text-slate-500 block">
                                    Lecturer: <strong className="text-slate-700">{testItem.lecturer_name || 'Assigned Lecturer'}</strong>
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                {testItem.course_unit_name ? (
                                  <div className="space-y-0.5">
                                    <span className="font-mono font-black text-xs text-brand-dark block">
                                      [{testItem.course_unit_code}]
                                    </span>
                                    <span className="text-xs font-bold text-slate-800 block leading-tight">
                                      {testItem.course_unit_name}
                                    </span>
                                    <span className="text-[10.5px] text-slate-500 block truncate max-w-[170px]">
                                      Prog: [{testItem.course_code}] {testItem.course_name}
                                    </span>
                                  </div>
                                ) : (
                                  <div className="space-y-0.5">
                                    <span className="font-mono font-bold text-brand-dark block">
                                      [{testItem.course_code}]
                                    </span>
                                    <span className="text-xs font-semibold text-slate-800 block truncate max-w-[170px]">
                                      {testItem.course_name}
                                    </span>
                                    <span className="text-[10px] text-slate-400 italic block">Core Program Level</span>
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-3 text-center">
                                <div className="flex flex-col items-center gap-1">
                                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-blue-50 text-blue-800 border border-blue-200 block whitespace-nowrap">
                                    {testItem.semester === 1 ? 'Semester 1' : testItem.semester === 2 ? 'Semester 2' : (testItem.course_unit_semester === 1 ? 'Semester 1' : testItem.course_unit_semester === 2 ? 'Semester 2' : 'All Semesters')}
                                  </span>
                                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 block whitespace-nowrap">
                                    {testItem.year_of_study ? `Year ${testItem.year_of_study}` : (testItem.course_unit_year ? `Year ${testItem.course_unit_year}` : 'All Years')}
                                  </span>
                                  {testItem.academic_year && testItem.academic_year !== 'All' && (
                                    <span className="text-[9.5px] text-slate-500 font-semibold">
                                      {testItem.academic_year}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-[11px]">
                                <div className="space-y-1">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-300" suppressHydrationWarning>
                                    🟢 Start: {formatUgandanTime(testItem.scheduled_start)}
                                  </span>
                                  {testItem.due_date && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-red-50 text-red-800 border border-red-300" suppressHydrationWarning>
                                      🔴 Stop: {formatUgandanTime(testItem.due_date)}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200 block">
                                  ⏱️ {testItem.duration_minutes}m
                                </span>
                                <span className="text-[10px] text-slate-500 font-semibold block mt-0.5">
                                  🎯 {testItem.pass_percentage}% Pass
                                </span>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <span className="font-bold text-slate-800 text-xs">
                                  ❓ {testItem.questions_count} Qs
                                </span>
                              </td>
                              <td className="px-3 py-3 text-center">
                                {myAttempt ? (
                                  myAttempt.completed_at ? (
                                    testItem.is_results_released ? (
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border block ${myAttempt.passed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                        {myAttempt.score}% ({myAttempt.passed ? 'PASSED' : 'FAILED'})
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 block">
                                        🔒 Results Withheld
                                      </span>
                                    )
                                  ) : (
                                    (testItem.due_date && new Date(testItem.due_date).getTime() < Date.now()) || testItem.status === 'Ended' ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 block">
                                        Submitted
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 block">
                                        🔄 In Progress
                                      </span>
                                    )
                                  )
                                ) : (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 block">
                                    Not Attempted
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-center">
                                <div className="flex items-center justify-center space-x-1.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandTest(testItem.id)}
                                    className={`px-2 py-1 text-[10px] font-bold rounded-lg border transition-all cursor-pointer ${
                                      isExpanded
                                        ? 'bg-brand-dark text-white border-brand-dark shadow-xs'
                                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                    title="Expand details preview"
                                  >
                                    <span>{isExpanded ? '▲ Hide' : '🔍 Preview'}</span>
                                  </button>

                                  {myAttempt ? (
                                    myAttempt.completed_at ? (
                                      testItem.is_results_released ? (
                                        <button
                                          onClick={() => setSelectedScorecardAttempt({ id: myAttempt.id, paperId: testItem.id, type: 'test', candidateName: user?.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user?.username })}
                                          className="px-2.5 py-1 bg-brand-light text-white text-[10px] font-bold rounded-lg hover:bg-brand-medium transition-all shadow-xs cursor-pointer"
                                        >
                                          Scorecard
                                        </button>
                                      ) : (
                                        <span className="text-[10px] text-slate-400 font-medium italic">Pending</span>
                                      )
                                    ) : (
                                      (testItem.due_date && new Date(testItem.due_date).getTime() < Date.now()) || testItem.status === 'Ended' ? (
                                        testItem.is_results_released ? (
                                          <button
                                            onClick={() => setSelectedScorecardAttempt({ id: myAttempt.id, paperId: testItem.id, type: 'test', candidateName: user?.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user?.username })}
                                            className="px-2.5 py-1 bg-brand-light text-white text-[10px] font-bold rounded-lg hover:bg-brand-medium transition-all shadow-xs cursor-pointer"
                                          >
                                            Scorecard
                                          </button>
                                        ) : (
                                          <span className="text-[10px] text-slate-400 font-medium italic">Pending</span>
                                        )
                                      ) : (
                                        <button
                                          onClick={() => router.push(`/dashboard/tests/${testItem.id}`)}
                                          className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold rounded-lg transition-all shadow-xs cursor-pointer"
                                        >
                                          Resume
                                        </button>
                                      )
                                    )
                                  ) : (
                                    <button
                                      onClick={() => startTestAttempt(testItem.id)}
                                      disabled={testItem.questions_count === 0}
                                      className={`px-2.5 py-1 text-white text-[10px] font-bold rounded-lg shadow-xs transition-all disabled:opacity-50 cursor-pointer ${
                                        !isTestCleared ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-light hover:bg-brand-medium'
                                      }`}
                                      title={!isTestCleared ? '50% Tuition Clearance Required to attempt continuous tests' : 'Launch Test'}
                                    >
                                      {!isTestCleared ? '🔒 50% Clearance Req.' : 'Launch'}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {/* Expand / Preview Drawer */}
                            {isExpanded && (
                              <tr className="bg-slate-50/70 border-b border-emerald-100 animate-fade-in">
                                <td colSpan={8} className="px-6 py-4">
                                  <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs space-y-3 text-xs">
                                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 pb-2">
                                      <div>
                                        <h5 className="font-extrabold text-slate-900 text-sm">
                                          {testItem.title}
                                        </h5>
                                        <p className="text-slate-600 text-[11px] font-medium">
                                          Course Unit: <strong className="text-brand-dark">[{testItem.course_unit_code || testItem.course_code}]</strong> {testItem.course_unit_name || testItem.course_name}
                                        </p>
                                        <p className="text-slate-500 text-[10.5px]">
                                          Semester: {testItem.semester === 1 ? 'Semester 1' : testItem.semester === 2 ? 'Semester 2' : 'All Semesters'} · Year: {testItem.year_of_study ? `Year ${testItem.year_of_study}` : (testItem.course_unit_year ? `Year ${testItem.course_unit_year}` : 'All Years')} · Academic Year: {testItem.academic_year || 'Current'}
                                        </p>
                                      </div>
                                      <span className="px-2.5 py-1 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                        Fee Gate: 50% Tuition Clearance (CIU TESTS API Gate)
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs">
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                                        <span className="font-bold text-slate-800">{testItem.duration_minutes} Minutes</span>
                                      </div>
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Pass Score</span>
                                        <span className="font-bold text-slate-800">{testItem.pass_percentage}%</span>
                                      </div>
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Allowed Attempts</span>
                                        <span className="font-bold text-slate-800">{testItem.allowed_attempts || 1} Attempt(s)</span>
                                      </div>
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Questions</span>
                                        <span className="font-bold text-slate-800">{testItem.questions_count}</span>
                                      </div>
                                    </div>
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
                {filteredTests.length > TESTS_PER_PAGE && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white border-t border-slate-200 text-xs">
                    <p className="text-slate-500 font-medium">
                      Showing <span className="font-bold text-slate-800">{((safeTestPage - 1) * TESTS_PER_PAGE) + 1}</span> to{' '}
                      <span className="font-bold text-slate-800">{Math.min(safeTestPage * TESTS_PER_PAGE, filteredTests.length)}</span> of{' '}
                      <span className="font-bold text-slate-800">{filteredTests.length}</span> tests
                    </p>
                    <div className="flex items-center space-x-1.5">
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(1)}
                        disabled={safeTestPage <= 1}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        « First
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(p => Math.max(1, p - 1))}
                        disabled={safeTestPage <= 1}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        ‹ Prev
                      </button>
                      <span className="px-2.5 py-1 bg-brand-light text-white font-extrabold rounded-lg">
                        Page {safeTestPage} of {totalTestPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(p => Math.min(totalTestPages, p + 1))}
                        disabled={safeTestPage >= totalTestPages}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Next ›
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(totalTestPages)}
                        disabled={safeTestPage >= totalTestPages}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Last »
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
              </div>
            )}
          </div>
        ) : (
          /* STAFF HIGH-DENSITY TESTS LIST FORMAT WITH BULK ACTIONS, EDIT, DELETE, AND EXPAND/PREVIEW */
          <div className="space-y-4">
            
            {/* Sticky Bulk Action Bar for Tests */}
            {selectedTestIds.length > 0 && !isExecutiveReadOnly && (
              <div className="sticky top-2 z-20 bg-gradient-to-r from-red-600 via-rose-600 to-red-700 text-white p-3.5 rounded-2xl shadow-xl border border-red-500/50 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
                <div className="flex items-center space-x-3">
                  <span className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center text-sm font-bold shadow-inner">
                    📝
                  </span>
                  <div>
                    <p className="text-xs font-black tracking-wide uppercase">
                      {selectedTestIds.length} Test{selectedTestIds.length > 1 ? 's' : ''} Selected
                    </p>
                    <p className="text-[11px] text-red-100 font-medium">
                      Manage selected Continuous Assessment Tests in bulk.
                    </p>
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => setSelectedTestIds([])}
                    className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all border border-white/20 cursor-pointer"
                  >
                    Deselect All
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkPublishTests(true)}
                    className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-black shadow-sm transition-all flex items-center space-x-1 cursor-pointer"
                  >
                    <span>🚀 Bulk Publish</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkPublishTests(false)}
                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-black shadow-sm transition-all flex items-center space-x-1 cursor-pointer"
                  >
                    <span>📁 Bulk Unpublish</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDeleteTests}
                    className="px-4 py-1.5 bg-white text-red-700 hover:bg-red-50 rounded-xl text-xs font-black shadow-md hover:shadow transition-all flex items-center space-x-1.5 cursor-pointer"
                  >
                    <span>🗑️ Delete Selected ({selectedTestIds.length})</span>
                  </button>
                </div>
              </div>
            )}

            {/* List Controls Summary */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-center space-x-2">
                <span className="font-extrabold text-slate-800 uppercase tracking-wider">
                  Continuous Assessment Tests Directory
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  {filteredTests.length} Tests
                </span>
              </div>
              <div className="flex items-center space-x-2">
                {!isExecutiveReadOnly && filteredTests.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleSelectAllTests}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all border border-slate-200 cursor-pointer"
                  >
                    {selectedTestIds.length >= filteredTests.length && filteredTests.length > 0
                      ? '✕ Deselect All'
                      : `☑️ Select All (${filteredTests.length})`}
                  </button>
                )}
                {canBuildTest && (
                  <button
                    type="button"
                    onClick={handleStartNewTestBuilder}
                    className="px-3.5 py-1.5 bg-brand-light hover:bg-brand-medium text-white rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer"
                    title="Launch Test Builder with a blank test form"
                  >
                    ➕ Create New Test
                  </button>
                )}
              </div>
            </div>

            {/* High-Density Tests List Table or Grouped by Faculty & Course */}
            {loading ? (
              <TableSkeleton rows={8} cols={9} />
            ) : filteredTests.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                <span className="text-3xl block">📝</span>
                <p className="text-slate-700 font-bold text-sm">No tests match your active filter criteria</p>
                <p className="text-slate-500 text-xs">Try selecting a different faculty or clearing your search term.</p>
              </div>
            ) : testViewMode === 'grouped' ? (
              renderGroupedTestTree()
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto custom-scrollbar">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                        {!isExecutiveReadOnly && (
                          <th className="px-3 py-3 w-10 text-center">
                            <input
                              type="checkbox"
                              checked={filteredTests.length > 0 && filteredTests.every(t => selectedTestIds.includes(t.id))}
                              onChange={handleToggleSelectAllTests}
                              className="w-4 h-4 text-red-600 rounded border-slate-300 focus:ring-red-400 cursor-pointer"
                              title="Select / deselect all filtered tests"
                            />
                          </th>
                        )}
                        <th className="px-4 py-3">Test Name & Category</th>
                        <th className="px-3 py-3">Course Unit</th>
                        <th className="px-3 py-3 text-center">Semester & Year</th>
                        <th className="px-3 py-3">Schedule (EAT)</th>
                        <th className="px-3 py-3 text-center">Duration & Pass</th>
                        <th className="px-3 py-3 text-center">Questions</th>
                        <th className="px-3 py-3 text-center">Status</th>
                        <th className="px-4 py-3 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {paginatedFilteredTests.map((testItem) => {
                        const isSelected = selectedTestIds.includes(testItem.id);
                        const isExpanded = expandedTestIds.includes(testItem.id);
                        const canManageThisTest = isAdmin || (isLecturer && (testItem.lecturer === user.id || testItem.lecturer_name === user.username));
                        const testAttemptsCount = attempts.filter(a => a.test === testItem.id).length;

                        return (
                          <Fragment key={testItem.id}>
                            <tr
                              className={`transition-all ${
                                isSelected
                                  ? 'bg-red-50/50 hover:bg-red-50/70 border-l-4 border-l-red-500'
                                  : isExpanded
                                  ? 'bg-emerald-50/30 border-l-4 border-l-brand-light'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              {!isExecutiveReadOnly && (
                                <td className="px-3 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    disabled={isLecturer && !canManageThisTest}
                                    onChange={() => handleToggleSelectTest(testItem.id)}
                                    className={`w-4 h-4 text-red-600 rounded border-slate-300 focus:ring-red-400 ${
                                      isLecturer && !canManageThisTest ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer'
                                    }`}
                                    title={
                                      isLecturer && !canManageThisTest
                                        ? 'You can only manage tests that you created'
                                        : `Select ${testItem.title}`
                                    }
                                  />
                                </td>
                              )}
                              <td className="px-4 py-3">
                                <div className="space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                                      {testItem.category.replace('_', ' ')}
                                    </span>
                                    {testItem.is_special && (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1 shadow-xs" title={`Special Assessment restricted to ${testItem.special_students?.length || 0} designated student(s)`}>
                                        ⭐ SPECIAL ({testItem.special_students?.length || 0})
                                      </span>
                                    )}
                                    <span className="font-extrabold text-slate-900 leading-tight block">
                                      {testItem.title}
                                    </span>
                                  </div>
                                  <span className="text-[11px] text-slate-500 block">
                                    Lecturer: <strong className="text-slate-700">{testItem.lecturer_name || 'Unassigned'}</strong>
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                {testItem.course_unit_name ? (
                                  <div className="space-y-0.5">
                                    <span className="font-mono font-black text-xs text-brand-dark block">
                                      [{testItem.course_unit_code}]
                                    </span>
                                    <span className="text-xs font-bold text-slate-800 block leading-tight">
                                      {testItem.course_unit_name}
                                    </span>
                                    <span className="text-[10.5px] text-slate-500 block truncate max-w-[170px]">
                                      Prog: [{testItem.course_code}] {testItem.course_name}
                                    </span>
                                  </div>
                                ) : (
                                  <div className="space-y-0.5">
                                    <span className="font-mono font-bold text-brand-dark block">
                                      [{testItem.course_code}]
                                    </span>
                                    <span className="text-xs font-semibold text-slate-800 block truncate max-w-[170px]">
                                      {testItem.course_name}
                                    </span>
                                    <span className="text-[10px] text-slate-400 italic block">Core Program Level</span>
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-3 text-center">
                                <div className="flex flex-col items-center gap-1">
                                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-blue-50 text-blue-800 border border-blue-200 block whitespace-nowrap">
                                    {testItem.semester === 1 ? 'Semester 1' : testItem.semester === 2 ? 'Semester 2' : (testItem.course_unit_semester === 1 ? 'Semester 1' : testItem.course_unit_semester === 2 ? 'Semester 2' : 'All Semesters')}
                                  </span>
                                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 block whitespace-nowrap">
                                    {testItem.year_of_study ? `Year ${testItem.year_of_study}` : (testItem.course_unit_year ? `Year ${testItem.course_unit_year}` : 'All Years')}
                                  </span>
                                  {testItem.academic_year && testItem.academic_year !== 'All' && (
                                    <span className="text-[9.5px] text-slate-500 font-semibold">
                                      {testItem.academic_year}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-[11px]">
                                <div className="space-y-1">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-300" suppressHydrationWarning>
                                    🟢 Start: {formatUgandanTime(testItem.scheduled_start)}
                                  </span>
                                  {testItem.due_date && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-red-50 text-red-800 border border-red-300" suppressHydrationWarning>
                                      🔴 Stop: {formatUgandanTime(testItem.due_date)}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200 block">
                                  ⏱️ {testItem.duration_minutes}m
                                </span>
                                <span className="text-[10px] text-slate-500 font-semibold block mt-0.5">
                                  🎯 {testItem.pass_percentage}% Pass
                                </span>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleSelectTestForQuestions(testItem)}
                                  className="px-2.5 py-1 bg-white hover:bg-emerald-50 text-brand-dark border border-emerald-300 font-black rounded-lg text-[10px] transition-all inline-flex items-center space-x-1 cursor-pointer shadow-xs"
                                  title="Open Question Studio in Test Builder for this test"
                                >
                                  <span>❓ {testItem.questions_count} Qs</span>
                                </button>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <div className="space-y-1">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-black border block ${
                                    (testItem.status === 'In Progress' || (!testItem.status && (!testItem.due_date || new Date(testItem.due_date) > new Date())))
                                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                      : testItem.status === 'Scheduled'
                                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                                      : 'bg-red-100 text-red-900 border-red-300'
                                  }`}>
                                    {testItem.status || 'Active'}
                                  </span>
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold border block ${testItem.is_published ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                                    {testItem.is_published ? 'PUBLISHED' : 'DRAFT'}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-center">
                                <div className="flex flex-wrap items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openLiveStudentsModal(testItem)}
                                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-300 text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                    title="View attempting students live status (Started, Pending, Submitted)"
                                  >
                                    <span>👥 Candidates</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandTest(testItem.id)}
                                    className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] text-[10.5px] font-bold rounded-xl border transition-all cursor-pointer shadow-2xs ${
                                      isExpanded
                                        ? 'bg-brand-dark text-white border-brand-dark'
                                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                    title="Expand details and management preview"
                                  >
                                    <span>{isExpanded ? '▲ Hide' : '🔍 Preview'}</span>
                                  </button>
                                  {!isExecutiveReadOnly && canManageThisTest && (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectTestForQuestions(testItem)}
                                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-brand-light hover:bg-brand-medium text-white border border-brand-light text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                      title="Open Test Builder & Question Studio for this test"
                                    >
                                      <span>🛠️ Studio</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handlePreviewScorecard(testItem)}
                                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                    title="Preview scorecard layout"
                                  >
                                    <span>👁️ Scorecard</span>
                                  </button>
                                  {!isExecutiveReadOnly && canManageThisTest && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEditTestModal(testItem)}
                                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10.5px] font-bold rounded-xl transition-all border border-emerald-200 cursor-pointer shadow-2xs"
                                        title="Edit test paper"
                                      >
                                        <span>⚙️ Edit</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteTest(testItem)}
                                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-red-50 hover:bg-red-100 text-red-700 text-[10.5px] font-bold rounded-xl transition-all border border-red-200 cursor-pointer shadow-2xs"
                                        title="Delete test paper"
                                      >
                                        <span>🗑️ Delete</span>
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadTestTxt(testItem)}
                                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                    title="Download Test Question Paper (.txt format)"
                                  >
                                    <span>📄 Export</span>
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {/* Expand / Preview Drawer */}
                            {isExpanded && (
                              <tr className="bg-slate-50/70 border-b border-emerald-100 animate-fade-in">
                                <td colSpan={!isExecutiveReadOnly ? 9 : 8} className="px-6 py-4">
                                  <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs space-y-3 text-xs">
                                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 pb-2.5">
                                      <div className="space-y-0.5">
                                        <h5 className="font-extrabold text-slate-900 text-sm flex items-center space-x-2">
                                          <span>{testItem.title}</span>
                                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                                            {testItem.questions_count} Questions · {testAttemptsCount} Submissions
                                          </span>
                                        </h5>
                                        <p className="text-slate-600 text-[11px] font-semibold">
                                          Course Unit: <strong className="text-brand-dark">[{testItem.course_unit_code || testItem.course_code}]</strong> {testItem.course_unit_name || testItem.course_name}
                                        </p>
                                        <p className="text-slate-500 text-[10.5px]">
                                          Semester: {testItem.semester === 1 ? 'Semester 1' : testItem.semester === 2 ? 'Semester 2' : 'All Semesters'} · Year: {testItem.year_of_study ? `Year ${testItem.year_of_study}` : (testItem.course_unit_year ? `Year ${testItem.course_unit_year}` : 'All Years')} · Academic Year: {testItem.academic_year || 'Current'} · Faculty: {testItem.faculty_code || 'N/A'}
                                        </p>
                                      </div>
                                      <div className="flex items-center space-x-1.5 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => handleDownloadTestTxt(testItem)}
                                          className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold rounded-xl text-xs transition-all cursor-pointer flex items-center gap-1"
                                          title="Download Test Question Paper in Aiken TXT format"
                                        >
                                          📄 Download TXT
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSelectedTestFilter(String(testItem.id));
                                            setActiveTab('analytics');
                                          }}
                                          className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold rounded-xl text-xs transition-all cursor-pointer"
                                        >
                                          📊 View Submissions ({testAttemptsCount})
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => downloadResultsCSV(testItem.id)}
                                          className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 font-bold rounded-xl text-xs transition-all cursor-pointer"
                                        >
                                          📥 Export CSV
                                        </button>
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs">
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Pass Requirement</span>
                                        <span className="font-bold text-slate-800">{testItem.pass_percentage}% Score</span>
                                      </div>
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Allowed Attempts</span>
                                        <span className="font-bold text-slate-800">{testItem.allowed_attempts || 1} Attempt(s)</span>
                                      </div>
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Tuition Fee Gate</span>
                                        <span className="font-bold text-emerald-700">50%+ Cleared (CIU TESTS API)</span>
                                      </div>
                                      <div>
                                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                                        <span className="font-bold text-slate-800">{testItem.duration_minutes} Minutes</span>
                                      </div>
                                    </div>

                                    {/* Action Shortcuts */}
                                    {!isExecutiveReadOnly && canManageThisTest && (
                                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                        <button
                                          type="button"
                                          onClick={() => handleTogglePublish(testItem)}
                                          className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                                            testItem.is_published
                                              ? 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100'
                                              : 'bg-brand-light text-white hover:bg-brand-medium'
                                          }`}
                                        >
                                          {testItem.is_published ? '📁 Unpublish Test' : '🚀 Publish Test'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleToggleResultsRelease(testItem)}
                                          className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                                            testItem.is_results_released
                                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                              : 'bg-emerald-600 text-white hover:bg-emerald-700'
                                          }`}
                                        >
                                          {testItem.is_results_released ? '🔒 Withhold Results' : '📢 Release Results to Students'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handlePreviewScorecard(testItem)}
                                          className="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-bold rounded-xl transition-all cursor-pointer"
                                        >
                                          👁️ Scorecard Preview
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleSelectTestForQuestions(testItem)}
                                          className="px-3 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer flex items-center space-x-1"
                                          title="Open Question Studio in Test Builder"
                                        >
                                          <span>🛠️ Question Studio ({testItem.questions_count || 0})</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenEditTestModal(testItem)}
                                          className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold rounded-xl transition-all border border-emerald-200 cursor-pointer"
                                        >
                                          ✏️ Edit Test Details
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteTest(testItem)}
                                          className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold rounded-xl transition-all border border-red-200 cursor-pointer"
                                        >
                                          🗑️ Delete Test
                                        </button>
                                      </div>
                                    )}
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
                {filteredTests.length > TESTS_PER_PAGE && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white border-t border-slate-200 text-xs">
                    <p className="text-slate-500 font-medium">
                      Showing <span className="font-bold text-slate-800">{((safeTestPage - 1) * TESTS_PER_PAGE) + 1}</span> to{' '}
                      <span className="font-bold text-slate-800">{Math.min(safeTestPage * TESTS_PER_PAGE, filteredTests.length)}</span> of{' '}
                      <span className="font-bold text-slate-800">{filteredTests.length}</span> tests
                    </p>
                    <div className="flex items-center space-x-1.5">
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(1)}
                        disabled={safeTestPage <= 1}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        « First
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(p => Math.max(1, p - 1))}
                        disabled={safeTestPage <= 1}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        ‹ Prev
                      </button>
                      <span className="px-2.5 py-1 bg-brand-light text-white font-extrabold rounded-lg">
                        Page {safeTestPage} of {totalTestPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(p => Math.min(totalTestPages, p + 1))}
                        disabled={safeTestPage >= totalTestPages}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Next ›
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestCatalogPage(totalTestPages)}
                        disabled={safeTestPage >= totalTestPages}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Last »
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      )}

      {/* TAB 2: TEST BUILDER & QUESTION EDITOR (Staff) */}
      {canBuildTest && activeTab === 'builder' && (
        <div className="space-y-6 animate-fade-in">
          {/* Test Builder & Studio Header Bar */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-brand-dark to-brand-light flex items-center justify-center text-white text-lg shadow-sm shrink-0">
                🛠️
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-black text-slate-900 tracking-tight">
                    Test Paper Builder &amp; Question Studio
                  </h2>
                  {selectedTest ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                      Managing: [{selectedTest.course_code}] {selectedTest.title}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                      Drafting New Paper
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedTest
                    ? `Authoring ${questions.length} questions for ${selectedTest.title} (${selectedTest.duration_minutes}m duration)`
                    : 'Fill out the form on the left to create a new Continuous Assessment Test, or choose an existing test to edit questions.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Test Switcher Dropdown */}
              <div className="flex items-center space-x-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-xs">
                <label htmlFor="studio-test-switcher" className="text-[11px] font-black text-slate-600 uppercase tracking-wider">
                  Test:
                </label>
                <select
                  id="studio-test-switcher"
                  value={selectedTest?.id || ''}
                  onChange={(e) => {
                    const tId = e.target.value;
                    if (!tId) {
                      handleStartNewTestBuilder();
                    } else {
                      const found = tests.find(t => String(t.id) === String(tId));
                      if (found) handleSelectTestForQuestions(found);
                    }
                  }}
                  className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer max-w-[190px] truncate"
                >
                  <option value="">➕ [Draft New Test Paper]</option>
                  {tests.map(t => (
                    <option key={t.id} value={t.id}>
                      [{t.course_code}] {t.title} ({t.questions_count || 0} Qs)
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleStartNewTestBuilder}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 transition-all cursor-pointer flex items-center space-x-1"
                title="Reset form to draft a new test paper from scratch"
              >
                <span>➕ Blank Form</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('catalog')}
                className="px-3 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer flex items-center space-x-1"
                title="Return to the Test Catalog"
              >
                <span>📋 Test Catalog</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Create Test Form */}
          <div className="green-card rounded-2xl p-6 space-y-4">
            <div className="border-b border-emerald-100 pb-2">
              <h3 className="text-sm font-bold text-slate-850 uppercase tracking-wider">Create New Test</h3>
            </div>

            <form onSubmit={handleCreateTest} className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-700 uppercase">Select Course Unit *</label>
                  {unitSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setUnitSearchQuery('')}
                      className="text-[10px] text-brand-dark hover:underline font-bold cursor-pointer"
                    >
                      Clear Filter ({filteredAssignedCourseUnits.length} found)
                    </button>
                  )}
                </div>
                <div className="mb-1.5 relative">
                  <input
                    type="text"
                    value={unitSearchQuery}
                    onChange={(e) => setUnitSearchQuery(e.target.value)}
                    placeholder="🔍 Filter units by code or name..."
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:ring-1 focus:ring-brand-light focus:border-brand-light shadow-2xs"
                  />
                </div>
                <select
                  value={selectedCourseUnit}
                  onChange={(e) => handleSelectCourseUnit(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="">{isAdmin ? '-- All Course Units (System Admin Default) --' : '-- Select Assigned Course Unit --'}</option>
                  {filteredAssignedCourseUnits.map((u) => (
                    <option key={u.id} value={u.id}>[{u.code}] {u.name} (Year {u.year_of_study || 1}, Sem {u.semester || 1})</option>
                  ))}
                </select>
                {unitSearchQuery && filteredAssignedCourseUnits.length === 0 && (
                  <p className="text-[10.5px] text-amber-700 mt-1 italic font-medium">No course units match &quot;{unitSearchQuery}&quot;.</p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Target Course Program(s) *</label>
                <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg p-2 bg-slate-50 space-y-1 text-xs">
                  {assignedCourses.map((c) => (
                    <label key={c.id} className="flex items-center space-x-2 font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={targetCourseIds.includes(String(c.id)) || targetCourseIds.includes(c.id) || selectedCourse === String(c.id)}
                        onChange={(e) => {
                          const idStr = String(c.id);
                          if (e.target.checked) {
                            setTargetCourseIds(prev => [...prev.filter(i => String(i) !== idStr), idStr]);
                            setSelectedCourse(idStr);
                          } else {
                            setTargetCourseIds(prev => prev.filter(i => String(i) !== idStr));
                          }
                        }}
                        className="rounded text-brand-light focus:ring-brand-light"
                      />
                      <span>[{c.code}] {c.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Target Year(s) of Study (1-4)</label>
                <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-2 border border-slate-200 rounded-lg text-xs font-bold text-slate-800">
                  {[1, 2, 3, 4].map((yr) => (
                    <label key={yr} className="flex items-center space-x-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={targetYears.includes(yr)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setTargetYears(prev => [...prev, yr]);
                            setYearOfStudy(yr);
                          } else {
                            setTargetYears(prev => prev.filter(y => y !== yr));
                          }
                        }}
                        className="rounded text-brand-light focus:ring-brand-light"
                      />
                      <span>Year {yr}</span>
                    </label>
                  ))}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => { setTargetYears([1, 2, 3, 4]); setYearOfStudy(0); }}
                      className="text-[10px] text-brand-medium hover:underline font-extrabold"
                    >
                      Select All Years
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Test Title *</label>
                <input
                  type="text"
                  placeholder="e.g. Unit Test 1: Data Structures"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-brand-light"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs"
                  >
                    <option value="quiz">Quiz</option>
                    <option value="practice">Practice Test</option>
                    <option value="unit_test">Unit Test</option>
                    <option value="midterm">Midterm Test</option>
                    <option value="assignment">Assignment Test</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Duration (Mins)</label>
                  <input
                    type="number"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Pass Mark %</label>
                  <input
                    type="number"
                    value={passPercentage}
                    onChange={(e) => setPassPercentage(e.target.value)}
                    className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Max Attempts</label>
                  <input
                    type="number"
                    value={allowedAttempts}
                    onChange={(e) => setAllowedAttempts(e.target.value)}
                    className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Target Semester</label>
                  <select
                    value={testSemester}
                    onChange={(e) => setTestSemester(e.target.value)}
                    className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs font-bold text-slate-800"
                  >
                    <option value="0">All Semesters (0)</option>
                    <option value="1">Semester 1</option>
                    <option value="2">Semester 2</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Academic Year</label>
                  <input
                    type="text"
                    placeholder="e.g. 2026/2027"
                    value={testAcademicYear}
                    onChange={(e) => setTestAcademicYear(e.target.value)}
                    className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs font-bold text-slate-800"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-bold text-slate-700 uppercase">Scheduled Start & Due Date</label>
                  <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    🕒 Ugandan Time (UTC+3, EAT)
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded-xl border-2 border-emerald-400 bg-emerald-50/30">
                    <label className="block text-[10px] text-emerald-800 font-extrabold mb-1 flex items-center space-x-1">
                      <span>🟢</span>
                      <span>Start Date & Time (EAT)</span>
                    </label>
                    <input
                      type="datetime-local"
                      min={mounted ? getUgandanNowDatetimeLocal() : undefined}
                      value={scheduledStart}
                      onChange={(e) => handleScheduledStartChange(e.target.value)}
                      className="w-full px-2 py-1.5 bg-white border border-emerald-300 rounded text-xs font-bold text-emerald-950 focus:ring-1 focus:ring-emerald-500"
                      suppressHydrationWarning
                    />
                  </div>
                  <div className="p-2 rounded-xl border-2 border-red-400 bg-red-50/30">
                    <label className="block text-[10px] text-red-800 font-extrabold mb-1 flex items-center space-x-1">
                      <span>🔴</span>
                      <span>Stop Date & Time (EAT)</span>
                    </label>
                    <input
                      type="datetime-local"
                      min={mounted ? (scheduledStart || getUgandanNowDatetimeLocal()) : undefined}
                      value={dueDate}
                      onChange={(e) => handleDueDateChange(e.target.value)}
                      className="w-full px-2 py-1.5 bg-white border border-red-300 rounded text-xs font-bold text-red-950 focus:ring-1 focus:ring-red-500"
                      suppressHydrationWarning
                    />
                  </div>
                </div>

                {/* Quick Date Presets */}
                <div className="flex flex-wrap items-center gap-1 pt-1">
                  <button
                    type="button"
                    onClick={() => setScheduledStart(getUgandanNowDatetimeLocal())}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-emerald-50 text-slate-700 text-[10px] font-bold rounded border border-slate-200 transition-all"
                  >
                    ⚡ Start Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setDate(d.getDate() + 1);
                      setDueDate(toUgandanDatetimeLocal(d.toISOString()));
                    }}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-emerald-50 text-slate-700 text-[10px] font-bold rounded border border-slate-200 transition-all"
                  >
                    📅 Due +1 Day
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setDate(d.getDate() + 7);
                      setDueDate(toUgandanDatetimeLocal(d.toISOString()));
                    }}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-emerald-50 text-slate-700 text-[10px] font-bold rounded border border-slate-200 transition-all"
                  >
                    📅 Due +7 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => { setScheduledStart(''); setDueDate(''); }}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-red-50 text-slate-600 text-[10px] font-bold rounded border border-slate-200 transition-all"
                  >
                    ❌ Clear
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Description & Instructions</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional notes for students..."
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                />
              </div>

              {/* Special Test Configuration */}
              <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl space-y-2.5">
                <label className="flex items-center space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isSpecialTest}
                    onChange={(e) => setIsSpecialTest(e.target.checked)}
                    className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                  />
                  <div className="text-xs">
                    <span className="font-extrabold text-amber-950 flex items-center gap-1.5">
                      <span>⭐ Special Test (Designated Students Only)</span>
                    </span>
                    <p className="text-[10px] text-amber-800">
                      Restrict this test paper specifically to designated enrolled students in this course unit (e.g. retakes, makeup tests).
                    </p>
                  </div>
                </label>

                {isSpecialTest && (
                  <div className="pt-2 border-t border-amber-200/60 space-y-2 animate-slide-up">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-amber-950 uppercase">
                        Authorized Enrolled Students ({specialStudentIds.length} Selected)
                      </label>
                      {enrolledStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (specialStudentIds.length === enrolledStudents.length) {
                              setSpecialStudentIds([]);
                            } else {
                              setSpecialStudentIds(enrolledStudents.map(s => s.id));
                            }
                          }}
                          className="text-[10px] text-amber-800 hover:text-amber-950 font-bold underline cursor-pointer"
                        >
                          {specialStudentIds.length === enrolledStudents.length ? 'Deselect All' : 'Select All'}
                        </button>
                      )}
                    </div>

                    {loadingEnrolledStudents ? (
                      <div className="py-3 text-center text-xs text-amber-800 font-medium">
                        <span className="inline-block animate-spin mr-1">⏳</span> Loading enrolled students...
                      </div>
                    ) : enrolledStudents.length === 0 ? (
                      <p className="text-[11px] text-amber-800 italic bg-white/60 p-2 rounded-lg border border-amber-100 text-center">
                        {selectedCourseUnit || selectedCourse
                          ? 'No enrolled students found for this unit/course.'
                          : 'Please select a Course Unit or Program above to load enrolled students.'}
                      </p>
                    ) : (
                      <>
                        <input
                          type="text"
                          placeholder="🔍 Search enrolled student name, reg no or username..."
                          value={specialStudentSearch}
                          onChange={(e) => setSpecialStudentSearch(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-white border border-amber-200 rounded-lg text-xs placeholder:text-amber-600/50 outline-none"
                        />
                        <div className="max-h-36 overflow-y-auto space-y-1 pr-1 custom-scrollbar bg-white/80 rounded-lg p-2 border border-amber-200/60">
                          {enrolledStudents
                            .filter(s => {
                              if (!specialStudentSearch.trim()) return true;
                              const term = specialStudentSearch.toLowerCase().trim();
                              const name = (s.name || '').toLowerCase();
                              const uname = (s.username || '').toLowerCase();
                              const reg = (s.reg_number || '').toLowerCase();
                              return name.includes(term) || uname.includes(term) || reg.includes(term);
                            })
                            .map(student => (
                              <label
                                key={student.id}
                                className={`flex items-center justify-between p-1.5 rounded text-xs cursor-pointer transition-all ${
                                  specialStudentIds.includes(student.id)
                                    ? 'bg-amber-100 text-amber-950 font-bold'
                                    : 'hover:bg-amber-50 text-slate-700'
                                }`}
                              >
                                <div className="flex items-center space-x-2 min-w-0 pr-2">
                                  <input
                                    type="checkbox"
                                    checked={specialStudentIds.includes(student.id)}
                                    onChange={() => {
                                      setSpecialStudentIds(prev =>
                                        prev.includes(student.id)
                                          ? prev.filter(id => id !== student.id)
                                          : [...prev, student.id]
                                      );
                                    }}
                                    className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                                  />
                                  <div className="truncate">
                                    <p className="text-[11px] font-bold truncate">{student.name} (@{student.username})</p>
                                    <p className="text-[9px] text-slate-400 font-mono">{student.reg_number || 'No Reg No'} · Yr {student.year_of_study}, Sem {student.semester}</p>
                                  </div>
                                </div>
                              </label>
                            ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-extrabold uppercase tracking-wide rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
              >
                <span>📝 Confirm & Save Test as Draft</span>
              </button>
            </form>
          </div>

          {/* Question Builder & Question Paper Scorecard Preview */}
          <div className="lg:col-span-2 green-card rounded-2xl p-6 space-y-4">
            {selectedTest ? (
              <div className="space-y-4">
                
                {/* Scorecard Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-100 pb-3">
                  <div>
                    <div className="flex items-center space-x-2">
                      <h3 className="text-sm font-bold text-slate-850 flex items-center space-x-2">
                        <span>📋 Question Paper Scorecard Preview & Editor</span>
                      </h3>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                        selectedTest.is_published
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-amber-100 text-amber-800 border-amber-300'
                      }`}>
                        {selectedTest.is_published ? '🚀 PUBLISHED' : '📝 DRAFT'}
                      </span>
                    </div>
                    <p className="text-xs text-brand-medium font-semibold mt-0.5">
                      Test: {selectedTest.title} ({selectedTest.course_code}) · Questions: {questions.length}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isExecutiveReadOnly && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await togglePublishTest(selectedTest.id);
                            setSelectedTest(prev => prev ? { ...prev, is_published: !prev.is_published } : null);
                          }}
                          className={`px-3 py-1.5 text-white text-xs font-extrabold rounded-lg shadow-sm transition-all flex items-center space-x-1 cursor-pointer ${
                            selectedTest.is_published
                              ? 'bg-amber-600 hover:bg-amber-700'
                              : 'bg-emerald-600 hover:bg-emerald-700'
                          }`}
                        >
                          <span>{selectedTest.is_published ? '📝 Unpublish to Draft' : '🚀 Publish Test'}</span>
                        </button>
                        <button
                          onClick={() => handleOpenEditTestModal(selectedTest)}
                          className="px-3 py-1.5 bg-brand-light text-white hover:bg-brand-medium text-xs font-bold rounded-lg shadow-sm transition-all flex items-center space-x-1"
                          title="Save and edit test dates, title, duration"
                        >
                          <span>💾 Save Details</span>
                        </button>
                        <button
                          onClick={() => {
                            setTxtMode('append');
                            setShowTxtModal(true);
                          }}
                          className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-lg transition-all shadow-sm flex items-center space-x-1"
                          title="Import questions from .txt Aiken file into this test"
                        >
                          <span>📄 Import .TXT</span>
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => setSelectedTest(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-600 font-semibold"
                    >
                      Close Editor
                    </button>
                  </div>
                </div>

                {/* Scorecard Questions Preview */}
                <div className="space-y-3 max-h-96 overflow-y-auto custom-scrollbar pr-1">
                  {questions.length === 0 ? (
                    <div className="py-8 text-center text-slate-400 text-xs font-medium bg-slate-50 rounded-xl border border-dashed border-slate-200">
                      No questions added to this test yet. Click &quot;📄 Import .TXT&quot; or fill the form below.
                    </div>
                  ) : (
                    questions.map((q, idx) => (
                      <div key={q.id} className="p-4 bg-white rounded-2xl border border-emerald-200/80 shadow-sm space-y-2.5">
                        <div className="flex justify-between items-start border-b border-slate-100 pb-2">
                          <div className="flex items-center space-x-2">
                            <span className="px-2 py-0.5 rounded-full bg-brand-light text-white font-black text-xs flex items-center justify-center shadow-xs">
                              Q{q.question_number || idx + 1}
                            </span>
                            {q.section && (
                              <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-800 border border-purple-200 font-extrabold text-[10.5px]">
                                Sec {q.section}
                              </span>
                            )}
                            <span className="font-bold text-slate-850 text-xs">{q.question_text}</span>
                          </div>
                          <div className="flex items-center space-x-2 shrink-0">
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10px] font-extrabold border border-emerald-200 uppercase">
                              {q.question_type.toUpperCase()} · {q.points} Pts
                            </span>
                            {!isExecutiveReadOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingQuestionId(q.id);
                                  setQNumber(q.question_number || String(idx + 1));
                                  setQSection(q.section || 'A');
                                  setQText(q.question_text || '');
                                  setQType(q.question_type || 'mcq');
                                  setPoints(q.points ?? 1);
                                  setOptA(q.option_a || '');
                                  setOptB(q.option_b || '');
                                  setOptC(q.option_c || '');
                                  setOptD(q.option_d || '');
                                  setCorrectAnswer(q.correct_answer || 'A');
                                  setExplanation(q.explanation || '');
                                }}
                                className="inline-flex items-center justify-center gap-1 px-2.5 py-1 min-w-[68px] bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[10.5px] font-extrabold rounded-lg transition-all cursor-pointer shadow-2xs"
                                title="Edit question number, section, or content"
                              >
                                <span>✏️ Edit</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Options A, B, C, D Scorecard Display */}
                        {q.question_type === 'mcq' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                            <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_answer === 'A' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                              <span><strong className="text-slate-900 mr-1.5">A:</strong> {q.option_a}</span>
                              {q.correct_answer === 'A' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                            </div>

                            <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_answer === 'B' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                              <span><strong className="text-slate-900 mr-1.5">B:</strong> {q.option_b}</span>
                              {q.correct_answer === 'B' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                            </div>

                            <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_answer === 'C' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                              <span><strong className="text-slate-900 mr-1.5">C:</strong> {q.option_c}</span>
                              {q.correct_answer === 'C' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                            </div>

                            <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_answer === 'D' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                              <span><strong className="text-slate-900 mr-1.5">D:</strong> {q.option_d}</span>
                              {q.correct_answer === 'D' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                            </div>
                          </div>
                        )}

                        {q.question_type !== 'mcq' && (
                          <div className="p-2 bg-emerald-50 rounded-xl border border-emerald-200 text-xs font-bold text-emerald-900">
                            Answer Key: {q.correct_answer}
                          </div>
                        )}

                        {q.explanation && (
                          <p className="text-[11px] text-slate-500 italic bg-slate-50 p-2 rounded-lg border border-slate-100">
                            💡 Explanation: {q.explanation}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {/* Add / Edit Question Form */}
                {!isExecutiveReadOnly && (
                  <form onSubmit={handleAddQuestion} className="space-y-3 pt-3 border-t border-slate-100 text-xs">
                    {editingQuestionId && (
                      <div className="flex items-center justify-between p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs font-bold">
                        <span>✏️ Editing Question {qNumber ? `Q${qNumber}` : `#${editingQuestionId}`}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQuestionId(null);
                            setQNumber('');
                            setQSection('A');
                            setQText('');
                            setOptA('');
                            setOptB('');
                            setOptC('');
                            setOptD('');
                            setCorrectAnswer('A');
                            setExplanation('');
                          }}
                          className="px-2.5 py-1 bg-amber-200 hover:bg-amber-300 text-amber-950 rounded-lg text-[11px] font-extrabold cursor-pointer transition"
                        >
                          Cancel Edit
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Section</label>
                        <input
                          type="text"
                          placeholder="e.g. A, B, C"
                          value={qSection}
                          onChange={(e) => setQSection(e.target.value.toUpperCase())}
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold uppercase"
                          maxLength={10}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Question Number</label>
                        <input
                          type="text"
                          placeholder="e.g. 1, 2a, 3"
                          value={qNumber}
                          onChange={(e) => setQNumber(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                          maxLength={20}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Question Prompt</label>
                      <textarea
                        rows={2}
                        value={qText}
                        onChange={(e) => setQText(e.target.value)}
                        placeholder="Type question prompt..."
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Question Type</label>
                        <select value={qType} onChange={(e) => setQType(e.target.value)} className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold">
                          <option value="mcq">Multiple Choice</option>
                          <option value="tf">True / False</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Points</label>
                        <input type="number" step="0.5" value={points} onChange={(e) => setPoints(e.target.value)} className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold" />
                      </div>
                    </div>

                    {qType === 'mcq' && (
                      <div className="grid grid-cols-2 gap-2">
                        <input type="text" placeholder="Option A" value={optA} onChange={(e) => setOptA(e.target.value)} className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs font-medium" required />
                        <input type="text" placeholder="Option B" value={optB} onChange={(e) => setOptB(e.target.value)} className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs font-medium" required />
                        <input type="text" placeholder="Option C" value={optC} onChange={(e) => setOptC(e.target.value)} className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs font-medium" required />
                        <input type="text" placeholder="Option D" value={optD} onChange={(e) => setOptD(e.target.value)} className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs font-medium" required />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Correct Answer / Key</label>
                      <input type="text" placeholder="e.g. A, B, C, D, True, or False" value={correctAnswer} onChange={(e) => setCorrectAnswer(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold" required />
                    </div>

                    <button type="submit" disabled={submitting} className={`w-full py-2.5 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer ${editingQuestionId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-light hover:bg-brand-medium'}`}>
                      {editingQuestionId ? '💾 Update Test Question' : 'Add Question to Test Paper'}
                    </button>
                  </form>
                )}

              </div>
            ) : (
              <div className="p-8 text-center space-y-6">
                <div className="max-w-md mx-auto space-y-3">
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-50 text-brand-dark flex items-center justify-center text-2xl border border-emerald-200 shadow-xs">
                    📝
                  </div>
                  <h4 className="text-base font-extrabold text-slate-850">
                    Question Studio Ready
                  </h4>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    No test paper is currently loaded into the question studio. Create a new test paper using the form on the left or select an existing draft below to start adding questions.
                  </p>
                </div>

                {/* Workflow Guidance Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg mx-auto text-left text-xs">
                  <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-xs space-y-1">
                    <span className="font-extrabold text-slate-800 flex items-center space-x-1.5">
                      <span>1️⃣</span>
                      <span>Draft on Left</span>
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Configure title, unit, academic year (2026/2027), and schedule. Click <strong>Save Test Paper</strong> to launch question authoring.
                    </p>
                  </div>
                  <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-xs space-y-1">
                    <span className="font-extrabold text-slate-800 flex items-center space-x-1.5">
                      <span>2️⃣</span>
                      <span>Import .TXT in Editor</span>
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Have an Aiken formatted file? Use <strong>Import .TXT</strong> inside the Question Editor to parse and attach questions instantly.
                    </p>
                  </div>
                </div>

                {/* Quick Select Existing Tests */}
                {tests.length > 0 && (
                  <div className="pt-4 border-t border-emerald-100 max-w-xl mx-auto space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-slate-700 uppercase tracking-wider text-[11px]">
                        Quick Load Existing Test Papers ({tests.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('catalog')}
                        className="text-brand-dark hover:underline font-bold text-[11px] cursor-pointer"
                      >
                        Browse all in Catalog →
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                      {tests.slice(0, 4).map((testItem) => (
                        <div
                          key={testItem.id}
                          className="p-3 bg-white hover:bg-emerald-50/50 rounded-xl border border-slate-200 hover:border-emerald-300 transition-all shadow-xs flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-slate-800 text-xs block truncate">
                              {testItem.title}
                            </span>
                            <span className="text-[10px] font-mono text-brand-dark block">
                              [{testItem.course_code}] · {testItem.questions_count || 0} Questions
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSelectTestForQuestions(testItem)}
                            className="px-2.5 py-1 bg-brand-light hover:bg-brand-medium text-white text-[10px] font-bold rounded-lg transition-all shadow-xs shrink-0 cursor-pointer"
                          >
                            🛠️ Load
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

        </div>
      </div>
    )}

      {/* TAB 3: SUBMISSIONS ANALYTICS (Staff) */}
      {isStaff && activeTab === 'analytics' && (
        <div className="space-y-6 animate-fade-in">
          
          {/* Active Filter Banner when navigated from catalog card */}
          {selectedTestFilter !== 'All' && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center space-x-2 text-xs font-bold text-emerald-950">
                <span>📌 Filtered Submissions for Test:</span>
                <span className="bg-emerald-700 text-white px-2.5 py-1 rounded-lg">
                  {tests.find(t => String(t.id) === String(selectedTestFilter))?.title || `Test #${selectedTestFilter}`}
                </span>
              </div>
              <button
                onClick={() => setSelectedTestFilter('All')}
                className="text-xs text-emerald-800 hover:text-emerald-950 font-bold bg-white px-3 py-1.5 rounded-xl border border-emerald-300 shadow-sm transition-all self-start sm:self-auto"
              >
                ✕ Clear Filter (Show All Tests)
              </button>
            </div>
          )}

          {/* Summary Analytics Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Submissions</span>
              <span className="text-2xl font-black text-slate-850 mt-1 block">{subTotalCount}</span>
            </div>
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Passed Attempts</span>
              <span className="text-2xl font-black text-emerald-700 mt-1 block">{subPassedCount}</span>
            </div>
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Pass Rate Percentage</span>
              <span className="text-2xl font-black text-brand-dark mt-1 block">{subPassRate}%</span>
            </div>
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Class Average Score</span>
              <span className="text-2xl font-black text-purple-700 mt-1 block">{subAvgScore}%</span>
            </div>
          </div>

          {/* Filter Toolbar & Data Table */}
          <div className="green-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-emerald-100 pb-3">
              <h3 className="text-sm font-extrabold text-slate-850 uppercase tracking-wider">
                Student Assessment Attempt Audit ({filteredSubmissions.length})
              </h3>
              
              {(selectedTestFilter !== 'All' || selectedCourseSubFilter !== 'All' || selectedTestFacultySubFilter !== 'All' || selectedTestUnitSubFilter !== 'All' || selectedTestAcadSubFilter !== 'All' || selectedStatusFilter !== 'All' || submissionSearch) && (
                <button
                  onClick={() => {
                    setSelectedTestFilter('All');
                    setSelectedCourseSubFilter('All');
                    setSelectedTestFacultySubFilter('All');
                    setSelectedTestUnitSubFilter('All');
                    setSelectedTestAcadSubFilter('All');
                    setSelectedStatusFilter('All');
                    setSubmissionSearch('');
                  }}
                  className="text-xs font-bold text-red-600 hover:text-red-700 bg-red-50 border border-red-200 px-3 py-1 rounded-lg transition-all cursor-pointer"
                >
                  ✕ Reset All Filters
                </button>
              )}
            </div>

            {/* Filter Dropdowns & Search Input */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Faculty</label>
                <select
                  value={selectedTestFacultySubFilter}
                  onChange={(e) => {
                    setSelectedTestFacultySubFilter(e.target.value);
                    setSelectedCourseSubFilter('All');
                    setSelectedTestUnitSubFilter('All');
                  }}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Faculties ({faculties.length})</option>
                  {faculties.map(f => (
                    <option key={f.id} value={f.code || f.id}>{f.name} ({f.code})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Course Program</label>
                <select
                  value={selectedCourseSubFilter}
                  onChange={(e) => {
                    setSelectedCourseSubFilter(e.target.value);
                    setSelectedTestUnitSubFilter('All');
                  }}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Courses ({filteredSubCourses.length})</option>
                  {filteredSubCourses.map(c => (
                    <option key={c.id} value={c.code}>[{c.code}] {c.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Course Unit</label>
                <select
                  value={selectedTestUnitSubFilter}
                  onChange={(e) => setSelectedTestUnitSubFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Units ({filteredSubUnits.length})</option>
                  {filteredSubUnits.map(u => (
                    <option key={u.id} value={u.code || u.id}>[{u.code}] {u.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Academic Year</label>
                <select
                  value={selectedTestAcadSubFilter}
                  onChange={(e) => setSelectedTestAcadSubFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Years</option>
                  <option value="2026/2027">2026/2027</option>
                  <option value="2025/2026">2025/2026</option>
                  <option value="2024/2025">2024/2025</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Test Paper</label>
                <select
                  value={selectedTestFilter}
                  onChange={(e) => setSelectedTestFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Papers ({tests.length})</option>
                  {tests.map(t => (
                    <option key={t.id} value={t.id}>[{t.course_code}] {t.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Grade Status</label>
                <select
                  value={selectedStatusFilter}
                  onChange={(e) => setSelectedStatusFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Attempts</option>
                  <option value="ungraded">Ungraded Only</option>
                  <option value="passed">Passed Only</option>
                  <option value="failed">Failed Only</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Search Student</label>
                <input
                  type="text"
                  placeholder="Student name, reg no..."
                  value={submissionSearch}
                  onChange={(e) => setSubmissionSearch(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-medium rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-brand-light"
                />
              </div>
            </div>

            {filteredSubmissions.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs font-semibold bg-slate-50 rounded-xl border border-dashed border-slate-200">
                No student test attempt submissions match your selected filter criteria.
              </div>
            ) : (
              (() => {
                const totalSubPages = Math.max(1, Math.ceil(filteredSubmissions.length / subPageSize));
                const safeSubPage = Math.min(Math.max(1, subPage), totalSubPages);
                const paginatedSubmissions = filteredSubmissions.slice((safeSubPage - 1) * subPageSize, safeSubPage * subPageSize);

                return (
                  <>
                    <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold text-[11px]">
                            <th className="px-4 py-3">Student Name &amp; Reg No</th>
                            <th className="px-4 py-3">Test Paper Title</th>
                            <th className="px-3 py-3 text-center">Score %</th>
                            <th className="px-3 py-3 text-center">Status</th>
                            <th className="px-3 py-3">Student Started (EAT)</th>
                            <th className="px-3 py-3">Submitted At (EAT)</th>
                            <th className="px-3 py-3 text-center">Submission Type</th>
                            <th className="px-3 py-3 text-center">Proctoring Logs</th>
                            <th className="px-4 py-3 text-right">Scorecard Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedSubmissions.map((att) => {
                            const isUngraded = att.is_graded === false;
                            const passMark = Number(att.pass_mark ?? att.pass_percentage ?? 50.0);
                            const isPassed = !isUngraded && (att.passed !== undefined && att.passed !== null ? Boolean(att.passed) : (att.score || 0) >= passMark);
                            const canGradeTest = ['lecturer', 'admin', 'platform_coordinator', 'dean', 'faculty_admin'].includes(user?.role);
                            return (
                            <tr key={att.id} className="hover:bg-slate-50/80 transition-all">
                              <td className="px-4 py-3">
                                <p className="font-extrabold text-slate-850">{att.student_name || att.student_username}</p>
                                <div className="flex items-center space-x-1.5 mt-0.5">
                                  <span className="text-[10px] text-slate-500 font-mono font-bold">{att.student_reg_number || `@${att.student_username}`}</span>
                                  {att.year_of_study && (
                                    <span className="text-[9px] bg-slate-100 px-1 py-0.5 rounded text-slate-600 font-bold border border-slate-200">
                                      Yr {att.year_of_study}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <p className="font-bold text-slate-800">{att.test_title}</p>
                                <span className="text-[10px] font-bold text-brand-medium">Course: {att.test_course_code}</span>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <div className={`font-black text-sm ${isUngraded ? 'text-amber-800' : 'text-slate-850'}`}>
                                  {att.score !== null && att.score !== undefined ? `${att.score}%` : 'N/A'}
                                </div>
                                {Number(att.total_points || 0) > 0 && (
                                  <div className="text-[10px] font-bold text-slate-500 whitespace-nowrap">
                                    {att.earned_points}/{att.total_points} pts{isUngraded ? ' (Draft)' : ''}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-3 text-center">
                                {isUngraded ? (
                                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border bg-amber-50 text-amber-800 border-amber-300 whitespace-nowrap">
                                    ⏳ UNGRADED
                                  </span>
                                ) : (
                                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${isPassed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                    {isPassed ? 'PASSED' : 'FAILED'}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-3 text-slate-600 font-medium text-[11px] whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 font-mono text-[10.5px]" suppressHydrationWarning>
                                  🟢 {formatUgandanTime(att.started_at || att.start_time)}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-slate-600 font-medium text-[11px] whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 font-mono text-[10.5px]" suppressHydrationWarning>
                                  🔴 {att.completed_at || att.submission_time ? formatUgandanTime(att.completed_at || att.submission_time) : <span className="text-amber-600 font-bold">In Progress</span>}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-center whitespace-nowrap">
                                {renderSubmissionTypeBadge(att.submission_type, att.auto_submitted_reason, att.completed_at)}
                              </td>
                              <td className="px-3 py-3 text-center">
                                <div className="flex flex-col items-center gap-1">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${att.tab_switches_count > 0 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-600'}`}>
                                    {att.tab_switches_count > 0 ? `⚠️ ${att.tab_switches_count} Switches` : 'Clean'}
                                  </span>
                                  {(att.proctoring_summary?.has_proctoring_violation || (att.camera_violation_count || 0) > 0 || ['camera_off', 'camera_blocked', 'face_not_visible'].includes((att.camera_state || '').toLowerCase())) && (
                                    <span className="px-2 py-0.5 rounded text-[9.5px] font-black bg-red-100 text-red-800 border border-red-300" title={att.proctoring_summary?.grading_advisory || 'Proctoring camera violation logged'}>
                                      {att.camera_state === 'camera_blocked'
                                        ? `🚫 Cam Blocked (${Number(att.proctoring_summary?.camera_blocked_incidents ?? 0)})`
                                        : att.camera_state === 'face_not_visible'
                                          ? `👤 No Face (${Number(att.proctoring_summary?.face_not_visible_incidents ?? 0)})`
                                          : `📷 Cam Off (${Number(att.proctoring_summary?.camera_off_incidents ?? att.proctoring_summary?.total_camera_violations ?? att.camera_violation_count ?? 0)})`}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="flex items-center justify-end space-x-1.5">
                                  {isAdmin && att.completed_at && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenReattemptModal(att)}
                                      className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold rounded-lg text-xs transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1 shadow-xs"
                                      title="Allow student to reattempt this test after a false submission while test is active"
                                    >
                                      <span>🔄</span>
                                      <span>Allow Reattempt</span>
                                    </button>
                                  )}
                                  {canGradeTest && att.completed_at && (
                                    <button
                                      type="button"
                                      onClick={() => setGradingTestAttempt(att)}
                                      className={`px-2.5 py-1.5 text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${
                                        isUngraded
                                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      }`}
                                      title="Grade or review candidate's test answers and proctoring logs"
                                    >
                                      <span>✍️</span>
                                      <span>{isUngraded ? 'Grade' : 'Grade / Review'}</span>
                                    </button>
                                  )}
                                  <button
                                    onClick={() => setSelectedScorecardAttempt({ id: att.id, paperId: att.test, type: 'test', candidateName: att.student_name })}
                                    className="px-3 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap"
                                  >
                                    📋 View Scorecard
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Submissions Pagination Controls Bar */}
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 text-xs text-slate-500 font-semibold border-t border-slate-100">
                      <div className="flex items-center space-x-2">
                        <span>Showing {(safeSubPage - 1) * subPageSize + 1} - {Math.min(safeSubPage * subPageSize, filteredSubmissions.length)} of {filteredSubmissions.length} submissions</span>
                        <select
                          value={subPageSize}
                          onChange={(e) => { setSubPageSize(Number(e.target.value)); setSubPage(1); }}
                          className="bg-slate-50 border border-slate-200 rounded text-xs px-2 py-1 font-bold text-slate-700"
                        >
                          <option value={10}>10 per page</option>
                          <option value={20}>20 per page</option>
                          <option value={50}>50 per page</option>
                        </select>
                      </div>

                      <div className="flex items-center space-x-1.5">
                        <button
                          onClick={() => setSubPage(1)}
                          disabled={safeSubPage <= 1}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          « First
                        </button>
                        <button
                          onClick={() => setSubPage(prev => Math.max(1, prev - 1))}
                          disabled={safeSubPage <= 1}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          ‹ Prev
                        </button>
                        <span className="px-3 py-1 font-bold text-slate-800">
                          Page {safeSubPage} of {totalSubPages}
                        </span>
                        <button
                          onClick={() => setSubPage(prev => Math.min(totalSubPages, prev + 1))}
                          disabled={safeSubPage >= totalSubPages}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          Next ›
                        </button>
                        <button
                          onClick={() => setSubPage(totalSubPages)}
                          disabled={safeSubPage >= totalSubPages}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          Last »
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* TAB 4: LIVE PROCTORING MONITOR (Staff - Lecturers, Deans, Admins) */}
      {isStaff && activeTab === 'proctoring' && (
        <div className="space-y-6 animate-fade-in">
          <div className="green-card p-5 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border border-emerald-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <h3 className="font-extrabold text-slate-900 text-base">🎥 Live Assessment Proctoring Monitor</h3>
              </div>
              <p className="text-slate-500 text-xs mt-0.5">
                Real-time webcam frames and anti-cheating browser tab-switch alerts for candidates attempting continuous tests and examinations. Scoped to your authorized course units &amp; faculties.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fetchLiveProctorFeeds(proctorFilterType, proctorSearch)}
                className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
              >
                <span>{loadingProctorFeeds ? '🔄' : '⚡'}</span>
                <span>{loadingProctorFeeds ? 'Refreshing...' : 'Refresh Now'}</span>
              </button>
            </div>
          </div>

          {/* View Switcher: Live Feeds vs Stored Database Snapshots Archive (With Prune Dates) */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2.5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setProctorSubView('live')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                  proctorSubView === 'live'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                🎥 Live Feeds ({liveProctorFeeds.length})
              </button>
              <button
                type="button"
                onClick={() => setProctorSubView('archive')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                  proctorSubView === 'archive'
                    ? 'bg-brand-dark text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                🗄️ Stored Database Snapshots (With Prune Dates)
              </button>
            </div>
            <span className="text-[11px] text-slate-500 font-medium px-2">
              {proctorSubView === 'archive'
                ? 'Browse and inspect individual stored snapshots, prune dates, and evidence.'
                : 'Active streams from the last 30 minutes.'}
            </span>
          </div>

          {/* Export & Download Proctoring Screenshots & Logs */}
          <ProctoringExportBar faculties={faculties} tests={tests} defaultType="TEST" />

          {proctorSubView === 'archive' ? (
            <ProctoringSnapshotArchive
              faculties={faculties}
              tests={tests}
              defaultType="TEST"
              userRole={user?.role}
              isSuperuser={Boolean(user?.is_superuser)}
            />
          ) : (
            <>
          {/* Assessment Filter Pills and Search Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Filter Assessment:</span>
              <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setProctorFilterType('ALL');
                    fetchLiveProctorFeeds('ALL', proctorSearch);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    proctorFilterType === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Active ({liveProctorFeeds.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProctorFilterType('TEST');
                    fetchLiveProctorFeeds('TEST', proctorSearch);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    proctorFilterType === 'TEST' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🧪 Continuous Tests
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProctorFilterType('EXAM');
                    fetchLiveProctorFeeds('EXAM', proctorSearch);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    proctorFilterType === 'EXAM' ? 'bg-purple-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📝 Examinations
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Search candidate name, reg, unit..."
                value={proctorSearch}
                onChange={(e) => setProctorSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') fetchLiveProctorFeeds(proctorFilterType, proctorSearch);
                }}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-light w-56"
              />
            </div>
          </div>

          {/* Feeds Grid */}
          {liveProctorFeeds.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {liveProctorFeeds.map((feed) => (
                <div key={feed.id} className="green-card rounded-2xl p-4 space-y-3 border border-slate-200 shadow-sm flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="relative aspect-video bg-black rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
                      {feed.image_data ? (
                        <img src={feed.image_data} alt={feed.student_name} className="w-full h-full object-cover" />
                      ) : (
                        <div className="flex flex-col items-center justify-center text-center px-3 space-y-1">
                          <span className="text-2xl">📷</span>
                          <div className="text-red-400 text-[11px] font-black uppercase">Camera Off (Violation)</div>
                        </div>
                      )}
                      {(!feed.is_camera_active || ['camera_off', 'camera_blocked', 'face_not_visible'].includes((feed.camera_state || '').toLowerCase())) && (
                        <div className="absolute bottom-2 left-2 right-2 px-2 py-1 rounded bg-red-600/95 text-white text-[9.5px] font-black uppercase text-center shadow">
                          {feed.camera_state === 'camera_blocked'
                            ? '🚫 Camera Blocked / Covered'
                            : feed.camera_state === 'face_not_visible'
                              ? '👤 Face Not Visible / Turned Away'
                              : '🚨 Camera Off Violation'}
                        </div>
                      )}
                      <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/70 backdrop-blur text-white text-[10px] font-bold flex items-center space-x-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                        <span>LIVE</span>
                      </div>
                      <div className="absolute top-2 right-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shadow-xs ${
                          feed.assessment_type === 'Exam'
                            ? 'bg-purple-600 text-white'
                            : 'bg-blue-600 text-white'
                        }`}>
                          {feed.assessment_type === 'Exam' ? '📝 EXAM' : '🧪 TEST'}
                        </span>
                      </div>
                    </div>

                    <div className="flex justify-between items-start gap-2">
                      <div>
                        <h4 className="font-bold text-slate-900 text-xs leading-tight">{feed.student_name}</h4>
                        <p className="text-[10px] font-mono text-brand-medium font-bold">{feed.student_reg_number}</p>
                      </div>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                        feed.tab_switches_count >= 3
                          ? 'bg-red-50 text-red-700 border-red-200 animate-pulse'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}>
                        {feed.tab_switches_count >= 3 ? '⚠️ ' : '✓ '}Tabs: {feed.tab_switches_count}
                      </span>
                    </div>

                    {/* Categorized assessment information */}
                    <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-[11px] space-y-1">
                      <p className="font-extrabold text-slate-800 truncate" title={feed.category_title || feed.assessment_title}>
                        {feed.category_title || feed.assessment_title}
                      </p>
                      {feed.course_unit_name && (
                        <p className="text-[10px] text-brand-dark font-bold">
                          Unit: [{feed.course_unit_code}] {feed.course_unit_name}
                        </p>
                      )}
                      <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5">
                        <span>Faculty: <strong>{feed.faculty_code || 'CIU'}</strong></span>
                        {feed.duration_minutes && <span>Duration: <strong>{feed.duration_minutes}m</strong></span>}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleOpenProctorModal(feed.student, feed.student_name, 'warning')}
                      className="flex-1 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[10px] font-bold rounded-lg border border-amber-200 transition-all cursor-pointer"
                    >
                      ⚠️ Warn
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenProctorModal(feed.student, feed.student_name, 'terminate')}
                      className="flex-1 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold rounded-lg border border-red-200 transition-all cursor-pointer"
                    >
                      🛑 Terminate
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-16 text-center bg-white rounded-3xl border border-slate-200 text-slate-500 text-xs space-y-2">
              <div className="text-3xl">📡</div>
              <div className="font-bold text-slate-800">No Live Candidate Feeds Currently Streaming</div>
              <p className="max-w-md mx-auto text-slate-500">
                When candidates launch tests or examinations for your courses and units, their real-time surveillance frames and browser activity logs will appear here automatically.
              </p>
              <button
                type="button"
                onClick={() => fetchLiveProctorFeeds(proctorFilterType, proctorSearch)}
                className="mt-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-sm transition-all cursor-pointer"
              >
                Refresh Active Streams
              </button>
            </div>
          )}
            </>
          )}
        </div>
      )}

      {/* MODAL: EDIT TEST (Staff) */}
      {editingTestModal && !isExecutiveReadOnly && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-4xl lg:max-w-5xl w-full p-6 md:p-7 space-y-4 shadow-2xl border border-emerald-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600">
                  📝
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-850">Edit Test Paper Details</h3>
                  <p className="text-slate-500 text-xs">Update duration, pass marks, target semester, schedule, and candidate restrictions.</p>
                </div>
              </div>
              <button onClick={() => setEditingTestModal(null)} className="text-slate-400 hover:text-slate-600 font-bold p-1 cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleSaveEditTest} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                
                {/* Left Column: Timing, Pass Mark & Duration */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center space-x-2 border-b border-slate-200/60 pb-2">
                    <span className="text-sm">⏱️</span>
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">Schedule &amp; Assessment Setup</h4>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Test Title *</label>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1">Duration (Mins) *</label>
                      <input
                        type="number"
                        value={editDuration}
                        onChange={(e) => setEditDuration(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1">Pass Mark % *</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.5"
                        value={editPassPercentage}
                        onChange={(e) => setEditPassPercentage(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Target Semester</label>
                      <select
                        value={editSemester}
                        onChange={(e) => setEditSemester(e.target.value)}
                        className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      >
                        <option value="0">All Semesters (0)</option>
                        <option value="1">Semester 1</option>
                        <option value="2">Semester 2</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Year of Study</label>
                      <select
                        value={editYearOfStudy}
                        onChange={(e) => setEditYearOfStudy(e.target.value)}
                        className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      >
                        <option value="0">All Years (0)</option>
                        <option value="1">Year 1</option>
                        <option value="2">Year 2</option>
                        <option value="3">Year 3</option>
                        <option value="4">Year 4</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Academic Year</label>
                      <select
                        value={editAcademicYear}
                        onChange={(e) => setEditAcademicYear(e.target.value)}
                        className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      >
                        <option value="2026/2027">2026/2027</option>
                        <option value="2025/2026">2025/2026</option>
                        <option value="2024/2025">2024/2025</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2.5 rounded-xl border-2 border-emerald-400 bg-white shadow-2xs">
                      <label className="block text-[10px] text-emerald-800 font-extrabold mb-1 flex items-center space-x-1">
                        <span>🟢</span>
                        <span>Start Date & Time (EAT)</span>
                      </label>
                      <input
                        type="datetime-local"
                        min={mounted ? getUgandanNowDatetimeLocal() : undefined}
                        value={editScheduledStart}
                        onChange={(e) => handleEditScheduledStartChange(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-emerald-300 rounded-lg text-xs font-bold text-emerald-950 focus:ring-1 focus:ring-emerald-500"
                        suppressHydrationWarning
                      />
                    </div>
                    <div className="p-2.5 rounded-xl border-2 border-red-400 bg-white shadow-2xs">
                      <label className="block text-[10px] text-red-800 font-extrabold mb-1 flex items-center space-x-1">
                        <span>🔴</span>
                        <span>Stop Date & Time (EAT)</span>
                      </label>
                      <input
                        type="datetime-local"
                        min={mounted ? (editScheduledStart || getUgandanNowDatetimeLocal()) : undefined}
                        value={editDueDate}
                        onChange={(e) => handleEditDueDateChange(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-red-300 rounded-lg text-xs font-bold text-red-950 focus:ring-1 focus:ring-red-500"
                        suppressHydrationWarning
                      />
                    </div>
                  </div>
                </div>

                {/* Right Column: Special Test Configuration & Enrolled Students */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center space-x-2 border-b border-slate-200/60 pb-2">
                    <span className="text-sm">⭐</span>
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">Candidate Access &amp; Special Tests</h4>
                  </div>

                  <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2.5">
                    <label className="flex items-center space-x-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editTestIsSpecial}
                        onChange={(e) => setEditTestIsSpecial(e.target.checked)}
                        className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer h-4 w-4"
                      />
                      <div className="text-xs">
                        <span className="font-extrabold text-amber-950 flex items-center gap-1.5">
                          <span>Special Test (Designated Students Only)</span>
                        </span>
                        <p className="text-[10px] text-amber-800">
                          Restrict this test paper specifically to designated candidates (e.g. retakes, makeup tests).
                        </p>
                      </div>
                    </label>

                    {editTestIsSpecial ? (
                      <div className="pt-2 border-t border-amber-200/60 space-y-2 animate-slide-up">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-amber-950 uppercase">
                            Authorized Students ({editTestSpecialStudents.length} Selected)
                          </label>
                          {editEnrolledStudents.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                if (editTestSpecialStudents.length === editEnrolledStudents.length) {
                                  setEditTestSpecialStudents([]);
                                } else {
                                  setEditTestSpecialStudents(editEnrolledStudents.map(s => s.id));
                                }
                              }}
                              className="text-[10px] text-amber-800 hover:text-amber-950 font-bold underline cursor-pointer"
                            >
                              {editTestSpecialStudents.length === editEnrolledStudents.length ? 'Deselect All' : 'Select All'}
                            </button>
                          )}
                        </div>

                        {loadingEditEnrolledStudents ? (
                          <div className="py-2 text-center text-xs text-amber-800 font-medium">
                            <span className="inline-block animate-spin mr-1">⏳</span> Loading enrolled students...
                          </div>
                        ) : editEnrolledStudents.length === 0 ? (
                          <p className="text-[11px] text-amber-800 italic bg-white/60 p-2 rounded-lg border border-amber-100 text-center">
                            No enrolled students found for this unit/course.
                          </p>
                        ) : (
                          <>
                            <input
                              type="text"
                              placeholder="🔍 Search enrolled student name, reg no or username..."
                              value={editTestStudentSearch}
                              onChange={(e) => setEditTestStudentSearch(e.target.value)}
                              className="w-full px-2.5 py-1.5 bg-white border border-amber-200 rounded-lg text-xs placeholder:text-amber-600/50 outline-none"
                            />
                            <div className="max-h-36 overflow-y-auto space-y-1 pr-1 custom-scrollbar bg-white rounded-lg p-2 border border-amber-200/60">
                              {editEnrolledStudents
                                .filter(s => {
                                  if (!editTestStudentSearch.trim()) return true;
                                  const term = editTestStudentSearch.toLowerCase().trim();
                                  const name = (s.name || '').toLowerCase();
                                  const uname = (s.username || '').toLowerCase();
                                  const reg = (s.reg_number || '').toLowerCase();
                                  return name.includes(term) || uname.includes(term) || reg.includes(term);
                                })
                                .map(student => (
                                  <label
                                    key={student.id}
                                    className={`flex items-center justify-between p-1.5 rounded text-xs cursor-pointer transition-all ${
                                      editTestSpecialStudents.includes(student.id)
                                        ? 'bg-amber-100 text-amber-950 font-bold'
                                        : 'hover:bg-amber-50 text-slate-700'
                                    }`}
                                  >
                                    <div className="flex items-center space-x-2 min-w-0 pr-2">
                                      <input
                                        type="checkbox"
                                        checked={editTestSpecialStudents.includes(student.id)}
                                        onChange={() => {
                                          setEditTestSpecialStudents(prev =>
                                            prev.includes(student.id)
                                              ? prev.filter(id => id !== student.id)
                                              : [...prev, student.id]
                                          );
                                        }}
                                        className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                                      />
                                      <div className="truncate">
                                        <p className="text-[11px] font-bold truncate">{student.name} (@{student.username})</p>
                                        <p className="text-[9px] text-slate-400 font-mono">{student.reg_number || 'No Reg No'} · Yr {student.year_of_study}, Sem {student.semester}</p>
                                      </div>
                                    </div>
                                  </label>
                                ))}
                            </div>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="p-2 bg-white/70 rounded-lg border border-amber-200/50 text-[11px] text-amber-900 leading-relaxed">
                        ✓ Standard Paper: Accessible to all active students enrolled in the assigned course and unit.
                      </div>
                    )}
                  </div>
                </div>

              </div>

              {/* Symmetrical Action Buttons */}
              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingTestModal(null)}
                  className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer text-center"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-md transition-all cursor-pointer text-center"
                >
                  {submitting ? 'Saving Changes...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: FEE GATE ALERT */}
      {showFeeGateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-amber-200 text-center">
            <div className="w-14 h-14 bg-amber-50 text-amber-600 border border-amber-200 rounded-full flex items-center justify-center mx-auto text-2xl">
              ⚠️
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-850 uppercase">Tuition Fee Gate Access Notice</h3>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">{feeGateMessage}</p>
            </div>
            <button
              onClick={() => setShowFeeGateModal(false)}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl shadow-md"
            >
              Understand & Acknowledge
            </button>
          </div>
        </div>
      )}

      {/* SCORE CARD LAYOUT PREVIEW MODAL */}
      {scorecardPreviewData && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 md:p-8 space-y-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto custom-scrollbar">
            
            {/* Header Banner */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider bg-purple-100 text-purple-800 border border-purple-200 px-3 py-1 rounded-full">
                  📋 Score Card Layout Preview (Lecturer / Admin Draft View)
                </span>
                <h3 className="text-xl font-black text-slate-850 mt-2">{scorecardPreviewData.title}</h3>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Course: {scorecardPreviewData.course_code} ({scorecardPreviewData.course_name}) · Category: {scorecardPreviewData.category_display}
                </p>
              </div>
              <button
                onClick={() => setScorecardPreviewData(null)}
                className="text-slate-400 hover:text-slate-600 font-extrabold text-xl p-1"
              >
                ✕
              </button>
            </div>

            {/* Scorecard Header Card Simulation */}
            <div className={`rounded-2xl p-6 text-white text-center space-y-3 ${scorecardPreviewData.is_published ? 'bg-gradient-to-r from-emerald-900 to-slate-900' : 'bg-gradient-to-r from-amber-950 to-slate-900'}`}>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${scorecardPreviewData.is_published ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}`}>
                  {scorecardPreviewData.is_published ? '🟢 PUBLISHED (Visible to Students)' : '🟡 DRAFT (Unpublished - Hidden from Students)'}
                </span>
                {scorecardPreviewData.is_special && (
                  <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-amber-400 text-slate-950 border border-amber-300 flex items-center gap-1 shadow-sm">
                    ⭐ SPECIAL ASSESSMENT ({scorecardPreviewData.special_students?.length || 0} designated candidates)
                  </span>
                )}
              </div>
              
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-black/20 p-4 rounded-xl border border-white/10 text-xs mt-4">
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Pass Target</span>
                  <span className="font-extrabold text-emerald-300">{scorecardPreviewData.pass_percentage ?? scorecardPreviewData.pass_mark ?? 50}%</span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Duration</span>
                  <span className="font-extrabold text-white">{scorecardPreviewData.duration_minutes} Mins</span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Questions</span>
                  <span className="font-extrabold text-white">{scorecardPreviewData.total_questions} Questions</span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Target Year</span>
                  <span className="font-extrabold text-amber-300">{scorecardPreviewData.year_of_study === 0 ? 'All Years' : `Year ${scorecardPreviewData.year_of_study}`}</span>
                </div>
              </div>
            </div>

            {/* Simulated Candidate Identity & Audit Banner Preview */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
                <div className="flex items-center space-x-2">
                  <span className="text-[10px] font-black uppercase text-brand-dark bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                    Scorecard Layout Preview: Candidate Header & Audit Verification
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                  <span>✅</span>
                  <span>Manual Submission</span>
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                <div>
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Candidate Full Name</span>
                  <span className="font-extrabold text-slate-850 block">Sarah Namubiru (Sample)</span>
                </div>
                <div>
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Registration Number</span>
                  <span className="font-mono font-bold text-brand-dark block">CIU/2026/BIT/042</span>
                </div>
                <div>
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Student Started (EAT)</span>
                  <span className="font-mono text-slate-700 block">🟢 13 Oct 2026, 09:00 EAT</span>
                </div>
                <div>
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Submitted At (EAT)</span>
                  <span className="font-mono text-slate-700 block">🔴 13 Oct 2026, 09:45 EAT</span>
                </div>
              </div>
            </div>

            {/* Questions Breakdown & Editing */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">Scorecard Answer Key & Questions Editor</h4>
                
                {!isExecutiveReadOnly && canBuildTest && (
                  <button
                    onClick={() => {
                      setEditingQId(null);
                      setQEditForm({
                        question_text: '',
                        question_type: 'mcq',
                        option_a: '',
                        option_b: '',
                        option_c: '',
                        option_d: '',
                        correct_answer: 'A',
                        points: 1.0,
                        explanation: ''
                      });
                      setShowScorecardAddQ(true);
                    }}
                    className="px-3 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                  >
                    ➕ Add Question to Score Card
                  </button>
                )}
              </div>

              {/* Add New Question Form */}
              {showScorecardAddQ && (
                <div className="p-4 bg-purple-50/70 border-2 border-purple-200 rounded-2xl space-y-3 animate-fade-in text-xs">
                  <h5 className="font-extrabold text-purple-950 uppercase text-xs">Add New Question to Score Card</h5>
                  
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Section</label>
                      <input
                        type="text"
                        placeholder="e.g. A, B, C"
                        value={qEditForm.section || 'A'}
                        onChange={(e) => setQEditForm({ ...qEditForm, section: e.target.value.toUpperCase() })}
                        className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-bold uppercase"
                        maxLength={10}
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Question Number</label>
                      <input
                        type="text"
                        placeholder="e.g. 1, 2a, 3"
                        value={qEditForm.question_number || ''}
                        onChange={(e) => setQEditForm({ ...qEditForm, question_number: e.target.value })}
                        className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-bold"
                        maxLength={20}
                      />
                    </div>
                  </div>

                  <textarea
                    placeholder="Type question text..."
                    value={qEditForm.question_text}
                    onChange={(e) => setQEditForm({ ...qEditForm, question_text: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-purple-200 rounded-xl"
                    rows={2}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Option A"
                      value={qEditForm.option_a}
                      onChange={(e) => setQEditForm({ ...qEditForm, option_a: e.target.value })}
                      className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Option B"
                      value={qEditForm.option_b}
                      onChange={(e) => setQEditForm({ ...qEditForm, option_b: e.target.value })}
                      className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Option C"
                      value={qEditForm.option_c}
                      onChange={(e) => setQEditForm({ ...qEditForm, option_c: e.target.value })}
                      className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Option D"
                      value={qEditForm.option_d}
                      onChange={(e) => setQEditForm({ ...qEditForm, option_d: e.target.value })}
                      className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Correct Option</label>
                      <select
                        value={qEditForm.correct_answer}
                        onChange={(e) => setQEditForm({ ...qEditForm, correct_answer: e.target.value })}
                        className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-bold"
                      >
                        <option value="A">Option A</option>
                        <option value="B">Option B</option>
                        <option value="C">Option C</option>
                        <option value="D">Option D</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Points</label>
                      <input
                        type="number"
                        step="0.5"
                        value={qEditForm.points}
                        onChange={(e) => setQEditForm({ ...qEditForm, points: parseFloat(e.target.value) })}
                        className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-bold"
                      />
                    </div>
                  </div>

                  <textarea
                    placeholder="Lecturer explanation (optional)..."
                    value={qEditForm.explanation}
                    onChange={(e) => setQEditForm({ ...qEditForm, explanation: e.target.value })}
                    className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                    rows={1}
                  />

                  <div className="flex space-x-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSaveScorecardQuestion(scorecardPreviewData.id)}
                      className="px-4 py-1.5 bg-brand-light text-white font-bold rounded-xl text-xs"
                    >
                      💾 Save Question
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowScorecardAddQ(false)}
                      className="px-3 py-1.5 bg-slate-200 text-slate-700 font-bold rounded-xl text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              
              {(!scorecardPreviewData.questions || scorecardPreviewData.questions.length === 0) ? (
                <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-slate-500 text-xs italic">
                  No questions added to this test yet. Click &quot;Add Question to Score Card&quot; above to set questions.
                </div>
              ) : (
                <div className="space-y-4">
                  {scorecardPreviewData.questions.map((q, idx) => {
                    const isEditing = editingQId === q.id;

                    if (isEditing) {
                      return (
                        <div key={q.id} className="p-4 bg-amber-50/80 border-2 border-amber-300 rounded-2xl space-y-3 text-xs animate-fade-in">
                          <div className="flex items-center justify-between font-extrabold text-amber-950">
                            <span>Editing Question {qEditForm.question_number ? `Q${qEditForm.question_number}` : `Q${idx + 1}`}</span>
                            <button onClick={() => setEditingQId(null)} className="text-slate-500 hover:text-slate-800">✕</button>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Section</label>
                              <input
                                type="text"
                                placeholder="e.g. A, B, C"
                                value={qEditForm.section || 'A'}
                                onChange={(e) => setQEditForm({ ...qEditForm, section: e.target.value.toUpperCase() })}
                                className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-xl font-bold uppercase"
                                maxLength={10}
                              />
                            </div>
                            <div>
                              <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Question Number</label>
                              <input
                                type="text"
                                placeholder="e.g. 1, 2a, 3"
                                value={qEditForm.question_number || ''}
                                onChange={(e) => setQEditForm({ ...qEditForm, question_number: e.target.value })}
                                className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-xl font-bold"
                                maxLength={20}
                              />
                            </div>
                          </div>

                          <textarea
                            value={qEditForm.question_text}
                            onChange={(e) => setQEditForm({ ...qEditForm, question_text: e.target.value })}
                            className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl font-bold"
                            rows={2}
                          />

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="Option A"
                              value={qEditForm.option_a}
                              onChange={(e) => setQEditForm({ ...qEditForm, option_a: e.target.value })}
                              className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                            />
                            <input
                              type="text"
                              placeholder="Option B"
                              value={qEditForm.option_b}
                              onChange={(e) => setQEditForm({ ...qEditForm, option_b: e.target.value })}
                              className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                            />
                            <input
                              type="text"
                              placeholder="Option C"
                              value={qEditForm.option_c}
                              onChange={(e) => setQEditForm({ ...qEditForm, option_c: e.target.value })}
                              className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                            />
                            <input
                              type="text"
                              placeholder="Option D"
                              value={qEditForm.option_d}
                              onChange={(e) => setQEditForm({ ...qEditForm, option_d: e.target.value })}
                              className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                            />
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Correct Option</label>
                              <select
                                value={qEditForm.correct_answer}
                                onChange={(e) => setQEditForm({ ...qEditForm, correct_answer: e.target.value })}
                                className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-xl font-bold"
                              >
                                <option value="A">Option A</option>
                                <option value="B">Option B</option>
                                <option value="C">Option C</option>
                                <option value="D">Option D</option>
                              </select>
                            </div>

                            <div>
                              <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Points</label>
                              <input
                                type="number"
                                step="0.5"
                                value={qEditForm.points}
                                onChange={(e) => setQEditForm({ ...qEditForm, points: parseFloat(e.target.value) })}
                                className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-xl font-bold"
                              />
                            </div>
                          </div>

                          <textarea
                            placeholder="Lecturer explanation..."
                            value={qEditForm.explanation}
                            onChange={(e) => setQEditForm({ ...qEditForm, explanation: e.target.value })}
                            className="w-full px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                            rows={1}
                          />

                          <div className="flex items-center justify-between pt-1">
                            <div className="flex space-x-2">
                              <button
                                type="button"
                                onClick={() => handleSaveScorecardQuestion(scorecardPreviewData.id, q.id)}
                                className="px-4 py-1.5 bg-emerald-600 text-white font-bold rounded-xl text-xs"
                              >
                                💾 Save Changes
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingQId(null)}
                                className="px-3 py-1.5 bg-slate-200 text-slate-700 font-bold rounded-xl text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteScorecardQuestion(scorecardPreviewData.id, q.id)}
                              className="px-3 py-1.5 bg-red-100 text-red-700 hover:bg-red-200 font-bold rounded-xl text-xs"
                            >
                              🗑️ Delete Question
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={q.id || idx} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-full bg-brand-light text-white font-black text-xs">
                              Q{q.question_number || idx + 1}
                            </span>
                            {q.section && (
                              <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-800 border border-purple-200 font-extrabold text-[10.5px]">
                                Sec {q.section}
                              </span>
                            )}
                            <span className="font-bold text-slate-800 text-xs">
                              {q.question_text}
                            </span>
                          </div>
                          
                          <div className="flex items-center space-x-2 shrink-0">
                            <span className="text-[10px] font-bold bg-white text-slate-600 px-2 py-0.5 rounded border border-slate-200">
                              {q.points || 1} Point(s)
                            </span>

                            {!isExecutiveReadOnly && canBuildTest && (
                              <button
                                onClick={() => {
                                  setEditingQId(q.id);
                                  setShowScorecardAddQ(false);
                                  setQEditForm({
                                    section: q.section || 'A',
                                    question_number: q.question_number || String(idx + 1),
                                    order_index: q.order_index ?? idx,
                                    question_text: q.question_text || '',
                                    question_type: q.question_type || 'mcq',
                                    option_a: q.option_a || '',
                                    option_b: q.option_b || '',
                                    option_c: q.option_c || '',
                                    option_d: q.option_d || '',
                                    correct_answer: q.correct_answer || 'A',
                                    points: q.points || 1.0,
                                    explanation: q.explanation || ''
                                  });
                                }}
                                className="inline-flex items-center justify-center gap-1 px-2.5 py-1 min-w-[68px] bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[10.5px] font-extrabold rounded-lg transition-all cursor-pointer shadow-2xs"
                                title="Edit question number, section, or content"
                              >
                                <span>✏️ Edit</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {q.question_type === 'mcq' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-medium">
                            {['A', 'B', 'C', 'D'].map((optKey) => {
                              const optText = q[`option_${optKey.toLowerCase()}`];
                              const isCorrect = String(q.correct_answer).toUpperCase() === optKey;
                              if (!optText) return null;
                              return (
                                <div key={optKey} className={`p-2.5 rounded-xl border flex items-center space-x-2 ${isCorrect ? 'bg-emerald-100/80 border-emerald-300 text-emerald-950 font-bold' : 'bg-white border-slate-200 text-slate-700'}`}>
                                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${isCorrect ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'}`}>
                                    {optKey}
                                  </span>
                                  <span>{optText}</span>
                                  {isCorrect && <span className="ml-auto text-xs text-emerald-700 font-bold">✓ Official Key</span>}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {q.explanation && (
                          <p className="text-[11px] text-slate-600 italic bg-white p-2.5 rounded-xl border border-slate-200">
                            💡 <strong>Lecturer Explanation:</strong> {q.explanation}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer Actions */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setScorecardPreviewData(null)}
                  className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer"
                >
                  Close Preview
                </button>
                <button
                  onClick={() => handleDownloadTestTxt(scorecardPreviewData)}
                  className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                  title="Download Test Paper in Aiken TXT Format"
                >
                  <span>📄 Download TXT Paper</span>
                </button>
              </div>

              {!isExecutiveReadOnly && (
                <button
                  onClick={async () => {
                    await handleTogglePublish(scorecardPreviewData);
                    const updated = await api.get(`/tests/${scorecardPreviewData.id}/preview_scorecard/`);
                    setScorecardPreviewData(updated);
                  }}
                  className={`px-5 py-2 text-xs font-bold rounded-xl transition-all shadow-sm ${scorecardPreviewData.is_published ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                >
                  {scorecardPreviewData.is_published ? 'Unpublish Test' : 'Publish Test Now'}
                </button>
              )}
            </div>

          </div>
        </div>
      )}

      {/* MODAL: AIKEN TXT IMPORT & TRANSLATION */}
      {showTxtModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-4xl lg:max-w-5xl w-full p-6 md:p-7 space-y-4 shadow-2xl border border-teal-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-teal-50 border border-teal-200 text-teal-700">
                  📄
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-850">
                    {txtMode === 'append' ? `Import Questions into "${selectedTest?.title}"` : 'Translate .TXT File into Test Paper'}
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">Standard Aiken Format Parser (Questions, Options A-D, ANSWER: X)</p>
                </div>
              </div>
              <button onClick={() => setShowTxtModal(false)} className="text-slate-400 hover:text-slate-600 font-bold p-1 cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleUploadTxtTest} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                
                {/* Left Column: Scope, Metadata & Syntax Guide */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl space-y-1.5 text-teal-900">
                    <p className="font-bold flex items-center justify-between">
                      <span>Aiken Format Structure:</span>
                      <span className="text-[10px] bg-teal-100 text-teal-800 px-2 py-0.5 rounded font-extrabold">Instant Auto-Translation</span>
                    </p>
                    <div className="font-mono text-[10.5px] bg-white p-2 rounded-lg border border-teal-200 text-slate-700 leading-relaxed">
                      Question text goes here on line 1<br/>
                      A. First option<br/>
                      B. Second option<br/>
                      C. Third option<br/>
                      D. Fourth option<br/>
                      ANSWER: B
                    </div>
                  </div>

                  {txtMode === 'new' && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[11px] font-bold text-slate-700 uppercase">Target Course Unit *</label>
                            <span className="text-[10px] text-slate-400 font-semibold">{filteredTxtCourseUnits.length} available</span>
                          </div>
                          <input
                            type="text"
                            placeholder="🔍 Filter unit..."
                            value={txtUnitSearchQuery}
                            onChange={(e) => setTxtUnitSearchQuery(e.target.value)}
                            className="w-full px-2 py-1 mb-1 bg-white border border-slate-200 rounded text-[11px] placeholder:text-slate-400 focus:ring-1 focus:ring-brand-light"
                          />
                          <select
                            value={txtCourseUnit}
                            onChange={(e) => setTxtCourseUnit(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                            required
                          >
                            <option value="">-- Select Course Unit --</option>
                            {filteredTxtCourseUnits.map(u => (
                              <option key={u.id} value={u.id}>[{u.code}] {u.name}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Category</label>
                          <select
                            value={txtCategory}
                            onChange={(e) => setTxtCategory(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                          >
                            <option value="unit_test">Unit Test</option>
                            <option value="quiz">Quiz</option>
                            <option value="practice">Practice Test</option>
                            <option value="midterm">Midterm Test</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Test Title *</label>
                        <input
                          type="text"
                          placeholder="e.g. Neurology Clinical Assessment Test"
                          value={txtTitle}
                          onChange={(e) => setTxtTitle(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
                          required
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Duration (mins)</label>
                          <input
                            type="number"
                            value={txtDuration}
                            onChange={(e) => setTxtDuration(e.target.value)}
                            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Start Time (EAT)</label>
                          <input
                            type="datetime-local"
                            value={txtScheduledStart}
                            onChange={(e) => setTxtScheduledStart(e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Due Date (EAT)</label>
                          <input
                            type="datetime-local"
                            value={txtDueDate}
                            onChange={(e) => setTxtDueDate(e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Column: File Upload or Direct Paste */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">1. Select .txt File (e.g. neuro.txt)</label>
                    <input
                      type="file"
                      accept=".txt"
                      onChange={(e) => setTxtFile(e.target.files[0])}
                      className="w-full text-xs text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-teal-50 file:text-teal-800 hover:file:bg-teal-100 cursor-pointer"
                    />
                  </div>

                  <div className="relative flex py-0.5 items-center">
                    <div className="flex-grow border-t border-slate-200"></div>
                    <span className="flex-shrink mx-3 text-slate-400 text-[10px] uppercase font-bold">Or Paste Aiken Content Directly</span>
                    <div className="flex-grow border-t border-slate-200"></div>
                  </div>

                  <div>
                    <textarea
                      rows={txtMode === 'new' ? 7 : 10}
                      value={txtText}
                      onChange={(e) => setTxtText(e.target.value)}
                      placeholder="Paste question text, options A-D, and ANSWER: X here..."
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono text-[11px] resize-none"
                    />
                  </div>
                </div>

              </div>

              {/* Symmetrical Action Buttons with Template Download */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={downloadSampleAiken}
                  className="text-teal-700 hover:text-teal-800 text-[11px] font-bold underline flex items-center space-x-1 cursor-pointer"
                >
                  <span>📥 Download Sample Aiken .txt</span>
                </button>

                <div className="grid grid-cols-2 gap-3 sm:w-auto min-w-[280px]">
                  <button
                    type="button"
                    onClick={() => setShowTxtModal(false)}
                    className="py-2.5 px-4 bg-slate-100 text-slate-600 font-bold rounded-xl hover:bg-slate-200 transition-all text-center cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="py-2.5 px-4 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50 transition-all text-center cursor-pointer"
                  >
                    {submitting ? 'Translating...' : txtMode === 'append' ? 'Translate & Append' : 'Translate & Create Test'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: LIVE ATTEMPTING STUDENTS MONITOR */}
      {liveStudentsModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <span className="text-xl">👥</span>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Candidate Monitoring: {liveStudentsModal.test?.title}
                  </h3>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase border ${
                    liveStudentsModal.data?.test_status === 'In Progress'
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      : liveStudentsModal.data?.test_status === 'Scheduled'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-red-100 text-red-900 border-red-300'
                  }`}>
                    {liveStudentsModal.data?.test_status || 'Assessment'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  Course: <strong className="text-slate-700">[{liveStudentsModal.test?.course_code}]</strong> {liveStudentsModal.test?.course_name} · Lecturer: {liveStudentsModal.test?.lecturer_name || 'Assigned Lecturer'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeLiveStudentsModal}
                className="w-8 h-8 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center text-sm font-bold transition-all cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Metrics & Filter Bar */}
            <div className="p-5 border-b border-slate-100 space-y-4">
              {/* Counts */}
              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="bg-slate-100/70 p-3 rounded-2xl border border-slate-200">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Candidates</span>
                  <span className="text-lg font-black text-slate-900">{liveStudentsModal.data?.counts?.total ?? '...'}</span>
                </div>
                <div className="bg-blue-50 p-3 rounded-2xl border border-blue-200">
                  <span className="text-[10px] font-bold text-blue-700 uppercase block">🟢 Started / Taking</span>
                  <span className="text-lg font-black text-blue-900">{liveStudentsModal.data?.counts?.started ?? '...'}</span>
                </div>
                <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-200">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase block">✅ Submitted</span>
                  <span className="text-lg font-black text-emerald-900">{liveStudentsModal.data?.counts?.submitted ?? '...'}</span>
                </div>
                <div className="bg-amber-50 p-3 rounded-2xl border border-amber-200">
                  <span className="text-[10px] font-bold text-amber-700 uppercase block">⏳ Pending</span>
                  <span className="text-lg font-black text-amber-900">{liveStudentsModal.data?.counts?.pending ?? '...'}</span>
                </div>
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center space-x-2">
                  <span className="text-xs font-bold text-slate-500">Status:</span>
                  {['All', 'Started', 'Pending', 'Submitted'].map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setLiveStudentsModal(prev => ({ ...prev, statusFilter: st }))}
                      className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        liveStudentsModal.statusFilter === st
                          ? 'bg-brand-dark text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="flex items-center space-x-3">
                  <div className="flex items-center space-x-1">
                    <span className="text-xs font-bold text-slate-500">Group By:</span>
                    <select
                      value={liveStudentsModal.groupBy}
                      onChange={(e) => setLiveStudentsModal(prev => ({ ...prev, groupBy: e.target.value }))}
                      className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="none">None</option>
                      <option value="faculty">Faculty</option>
                      <option value="course_unit">Course Unit</option>
                    </select>
                  </div>

                  <input
                    type="text"
                    placeholder="Search candidate name or reg no..."
                    value={liveStudentsModal.search}
                    onChange={(e) => setLiveStudentsModal(prev => ({ ...prev, search: e.target.value }))}
                    className="px-3 py-1 bg-slate-50 border border-slate-200 rounded-xl text-xs w-56 focus:outline-none focus:ring-1 focus:ring-brand-light"
                  />
                </div>
              </div>
            </div>

            {/* Students List / Grouped View */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4 custom-scrollbar">
              {liveStudentsModal.loading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="w-8 h-8 border-4 border-brand-light/20 border-t-brand-light rounded-full animate-spin"></div>
                </div>
              ) : (
                (() => {
                  let filtered = (liveStudentsModal.data?.students || []).filter(s => {
                    if (liveStudentsModal.statusFilter !== 'All' && s.status !== liveStudentsModal.statusFilter) return false;
                    if (liveStudentsModal.search) {
                      const q = liveStudentsModal.search.toLowerCase();
                      const matchName = (s.student_name || '').toLowerCase().includes(q);
                      const matchReg = (s.reg_number || '').toLowerCase().includes(q);
                      if (!matchName && !matchReg) return false;
                    }
                    return true;
                  });

                  if (filtered.length === 0) {
                    return (
                      <div className="text-center py-12 text-slate-500 font-semibold text-xs">
                        No candidate records found matching current status filter.
                      </div>
                    );
                  }

                  // Render grouped or flat table
                  const renderTable = (items) => (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                          <th className="px-3 py-2.5">Candidate Details</th>
                          <th className="px-3 py-2.5">Faculty & Unit</th>
                          <th className="px-3 py-2.5 text-center">Status</th>
                          <th className="px-3 py-2.5">Start Time (EAT)</th>
                          <th className="px-3 py-2.5">Submission (EAT)</th>
                          <th className="px-3 py-2.5 text-center">Score</th>
                          <th className="px-3 py-2.5 text-center">Tab Switches</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {items.map(std => (
                          <tr key={std.student_id} className="hover:bg-slate-50/70 transition-all">
                            <td className="px-3 py-2.5">
                              <span className="font-bold text-slate-900 block">{std.student_name}</span>
                              <span className="font-mono text-[11px] text-slate-500 font-bold block">{std.reg_number || 'No Reg No'}</span>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="text-slate-800 font-semibold block">{std.faculty || 'General'}</span>
                              <span className="text-[10px] text-slate-500 block">{std.course_unit || 'Assigned Unit'}</span>
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                                std.status === 'Submitted'
                                  ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                  : std.status === 'Started'
                                  ? 'bg-blue-100 text-blue-900 border-blue-300 animate-pulse'
                                  : 'bg-amber-100 text-amber-900 border-amber-300'
                              }`}>
                                {std.status}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-[11px] font-mono text-slate-700" suppressHydrationWarning>
                              {std.started_at ? (std.started_at_eat || formatUgandanTime(std.started_at)) : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-[11px] font-mono text-slate-700" suppressHydrationWarning>
                              {std.completed_at ? (
                                <div>
                                  <span suppressHydrationWarning>{std.completed_at_eat || formatUgandanTime(std.completed_at)}</span>
                                  <div className="mt-0.5">
                                    {renderSubmissionTypeBadge(std.submission_type, std.auto_submitted_reason || std.auto_reason, std.completed_at)}
                                  </div>
                                </div>
                              ) : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-center font-bold">
                              {std.score !== null && std.score !== undefined ? `${std.score}%` : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <span className={`font-mono font-bold text-xs ${std.tab_switches > 0 ? 'text-red-600' : 'text-slate-600'}`}>
                                {std.tab_switches || 0}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );

                  if (liveStudentsModal.groupBy === 'faculty') {
                    const groups = {};
                    filtered.forEach(s => {
                      const f = s.faculty || 'General Faculty';
                      if (!groups[f]) groups[f] = [];
                      groups[f].push(s);
                    });
                    return Object.entries(groups).map(([facName, sList]) => (
                      <div key={facName} className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                        <div className="bg-slate-100 px-4 py-2 font-extrabold text-xs text-slate-800 flex items-center justify-between">
                          <span>🏛️ {facName}</span>
                          <span className="bg-white px-2 py-0.5 rounded text-[10px] text-slate-700 border border-slate-200">{sList.length} Students</span>
                        </div>
                        {renderTable(sList)}
                      </div>
                    ));
                  }

                  if (liveStudentsModal.groupBy === 'course_unit') {
                    const groups = {};
                    filtered.forEach(s => {
                      const u = s.course_unit || 'Default Unit';
                      if (!groups[u]) groups[u] = [];
                      groups[u].push(s);
                    });
                    return Object.entries(groups).map(([uName, sList]) => (
                      <div key={uName} className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                        <div className="bg-slate-100 px-4 py-2 font-extrabold text-xs text-slate-800 flex items-center justify-between">
                          <span>📚 {uName}</span>
                          <span className="bg-white px-2 py-0.5 rounded text-[10px] text-slate-700 border border-slate-200">{sList.length} Students</span>
                        </div>
                        {renderTable(sList)}
                      </div>
                    ));
                  }

                  return (
                    <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                      {renderTable(filtered)}
                    </div>
                  );
                })()
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 flex items-center justify-between bg-slate-50/50">
              <span className="text-[11px] text-slate-500 font-medium">
                🕒 All start and completion timestamps rendered strictly in Ugandan Time (EAT, UTC+3)
              </span>
              <button
                type="button"
                onClick={closeLiveStudentsModal}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow cursor-pointer"
              >
                Close Monitor
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Universal Fluid Confirmation Modal */}
      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        onClose={closeConfirm}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        description={confirmModal.description}
        confirmText={confirmModal.confirmText}
        cancelText={confirmModal.cancelText}
        variant={confirmModal.variant}
        icon={confirmModal.icon}
        loading={confirmModal.loading}
      />

      {/* Interactive Official Scorecard Pop-up Modal (No Page Reload) */}
      <ScorecardModal
        isOpen={Boolean(selectedScorecardAttempt)}
        onClose={() => setSelectedScorecardAttempt(null)}
        attemptId={selectedScorecardAttempt?.id}
        paperId={selectedScorecardAttempt?.paperId}
        type="test"
        candidateName={selectedScorecardAttempt?.candidateName}
      />

      {/* MODAL: PROCTOR WARNING / TERMINATION ACTION */}
      {proctorModal.isOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center space-x-3">
              <span className="text-3xl">{proctorModal.actionType === 'terminate' ? '🛑' : '⚠️'}</span>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {proctorModal.actionType === 'terminate' ? 'Terminate Assessment Attempt' : 'Issue Proctoring Warning'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">Candidate: {proctorModal.studentName}</p>
              </div>
            </div>
            <form onSubmit={handleConfirmProctorAction} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Message to Candidate:</label>
                <textarea
                  rows={3}
                  value={proctorModal.message}
                  onChange={(e) => setProctorModal(prev => ({ ...prev, message: e.target.value }))}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-brand-light"
                  required
                />
              </div>
              <div className="flex items-center justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProctorModal(prev => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={proctorModal.loading}
                  className={`px-4 py-2 text-white font-bold rounded-xl shadow cursor-pointer ${
                    proctorModal.actionType === 'terminate' ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {proctorModal.loading ? 'Dispatching...' : proctorModal.actionType === 'terminate' ? 'Confirm Termination' : 'Send Warning'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ALLOW REATTEMPT FOR FALSE SUBMISSION (SYSTEM ADMIN ONLY) */}
      {reattemptModal.isOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700">🔄</span>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">Allow Assessment Reattempt</h3>
                  <p className="text-xs text-slate-500 font-medium">System Admin Override for False Submissions</p>
                </div>
              </div>
              <button
                type="button"
                disabled={reattemptModal.loading}
                onClick={() => setReattemptModal(prev => ({ ...prev, isOpen: false }))}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-3.5 space-y-1.5 text-xs text-slate-700">
              <p>Candidate: <strong className="text-slate-900">{reattemptModal.candidateName}</strong></p>
              <p>Test: <strong className="text-slate-900">[{reattemptModal.courseCode}] {reattemptModal.paperTitle}</strong></p>
              {reattemptModal.submissionTime && (
                <p>Submitted At: <strong className="text-slate-900 font-mono">{formatUgandanTime(reattemptModal.submissionTime)}</strong></p>
              )}
              {reattemptModal.autoSubmittedReason && (
                <p className="text-amber-900">Trigger: <em>{reattemptModal.autoSubmittedReason}</em></p>
              )}
              <p className="text-[11px] text-slate-500 pt-1 border-t border-amber-200/60">
                Reopening restores the attempt to &ldquo;In Progress&rdquo;, clears tab-switch lockdowns, refunds lockout time, and allows the candidate to resume while the assessment window is active.
              </p>
            </div>

            <form onSubmit={handleConfirmReattempt} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">
                  Additional Time Extension (Minutes, optional):
                </label>
                <input
                  type="number"
                  min="0"
                  max="180"
                  value={reattemptModal.additionalMinutes}
                  onChange={(e) => setReattemptModal(prev => ({ ...prev, additionalMinutes: Math.max(0, parseInt(e.target.value) || 0) }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-850 focus:bg-white focus:ring-1 focus:ring-brand-light"
                  placeholder="0 (defaults to refunding locked-out duration)"
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reattemptModal.resetAnswers}
                    onChange={(e) => setReattemptModal(prev => ({ ...prev, resetAnswers: e.target.checked }))}
                    className="w-4 h-4 rounded border-slate-300 text-brand-dark focus:ring-brand-light"
                  />
                  <span className="text-slate-700 font-semibold">Reset candidate answers (Leave unchecked to preserve saved progress)</span>
                </label>

                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reattemptModal.force}
                    onChange={(e) => setReattemptModal(prev => ({ ...prev, force: e.target.checked }))}
                    className="w-4 h-4 rounded border-slate-300 text-brand-dark focus:ring-brand-light"
                  />
                  <span className="text-slate-700 font-semibold">Force override if scheduled test deadline has passed</span>
                </label>
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={reattemptModal.loading}
                  onClick={() => setReattemptModal(prev => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reattemptModal.loading}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                >
                  {reattemptModal.loading ? (
                    <span>Reopening Attempt...</span>
                  ) : (
                    <>
                      <span>🔄</span>
                      <span>Allow Reattempt &amp; Reopen</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unified Test Grading Modal (Logs Tab first + Flashing Answers Tab + Live Point Summation) */}
      {gradingTestAttempt && (
        <AssessmentGradingModal
          attempt={gradingTestAttempt}
          type="test"
          onClose={() => setGradingTestAttempt(null)}
          onSaved={(updatedAttempt) => {
            setSuccessMsg(
              `Final test grade saved for ${updatedAttempt?.student_name || gradingTestAttempt.student_name || gradingTestAttempt.student_username}: ${updatedAttempt?.earned_points ?? ''}${updatedAttempt?.total_points ? `/${updatedAttempt.total_points} pts — ` : ''}${updatedAttempt?.score}% (${updatedAttempt?.passed ? 'PASSED' : 'FAILED'})`
            );
            setAttempts((prev) =>
              prev.map((a) => (a.id === updatedAttempt?.id ? { ...a, ...updatedAttempt } : a))
            );
            setGradingTestAttempt(null);
          }}
        />
      )}

    </div>
  );
}
