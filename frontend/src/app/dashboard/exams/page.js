'use client';

import { useState, useEffect, Fragment } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api, getApiBaseUrl, downloadProtectedFile, formatUgandanTime, getUgandanISOString, toUgandanDatetimeLocal, getUgandanNowDatetimeLocal } from '@/lib/api';
import { useRouter } from 'next/navigation';
import ConfirmationModal from '@/components/ConfirmationModal';
import ScorecardModal from '@/components/ScorecardModal';
import { TableSkeleton, GridSkeleton } from '@/components/PortalSkeletons';

export default function ExamsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [exams, setExams] = useState([]);
  const [courses, setCourses] = useState([]);
  const [courseUnits, setCourseUnits] = useState([]);
  const [lecturers, setLecturers] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [allAttempts, setAllAttempts] = useState([]);
  const [examTimetables, setExamTimetables] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [examCatalogPage, setExamCatalogPage] = useState(1);
  const [proctoringSetting, setProctoringSetting] = useState({ is_proctoring_enabled: true });
  const [loading, setLoading] = useState(true);
  const [selectedScorecardAttempt, setSelectedScorecardAttempt] = useState(null);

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

  // Active Tab: 'exams', 'timetables', 'submissions'
  const [activeTab, setActiveTab] = useState('exams');
  const [selectedFacultyFilter, setSelectedFacultyFilter] = useState('All');
  const [selectedCourseFilter, setSelectedCourseFilter] = useState('All');
  const [selectedCourseUnitFilter, setSelectedCourseUnitFilter] = useState('All');
  const [selectedExamStatusFilter, setSelectedExamStatusFilter] = useState('All');
  const [selectedSemesterFilter, setSelectedSemesterFilter] = useState('All');
  const [selectedAcademicYearFilter, setSelectedAcademicYearFilter] = useState('All');
  const [selectedDateFilter, setSelectedDateFilter] = useState('');

  // Bulk Actions & Expansion State for Exams
  const [selectedExamIds, setSelectedExamIds] = useState([]);
  const [expandedExamIds, setExpandedExamIds] = useState([]);

  const toggleExpandExam = (examId) => {
    setExpandedExamIds(prev =>
      prev.includes(examId) ? prev.filter(id => id !== examId) : [...prev, examId]
    );
  };

  const handleToggleSelectExam = (examId) => {
    if (isLecturer) {
      const examObj = exams.find(e => e.id === examId);
      if (examObj && examObj.lecturer !== user?.id && examObj.lecturer_name !== user?.username) {
        setErrorMsg('Permission Denied: You can only select and manage exams that you created.');
        return;
      }
    }
    setSelectedExamIds(prev =>
      prev.includes(examId) ? prev.filter(id => id !== examId) : [...prev, examId]
    );
  };

  const handleToggleSelectAllExams = () => {
    const selectableExams = isLecturer
      ? examsFiltered.filter(e => (e.lecturer === user?.id || e.lecturer_name === user?.username) && !e.is_approved_by_dean)
      : examsFiltered;
    if (selectedExamIds.length >= selectableExams.length && selectableExams.length > 0) {
      setSelectedExamIds([]);
    } else {
      setSelectedExamIds(selectableExams.map(e => e.id));
    }
  };

  const handleBulkDeleteExams = () => {
    if (selectedExamIds.length === 0) return;
    const count = selectedExamIds.length;
    showConfirm({
      title: 'Bulk Delete Examination Papers',
      description: `Are you sure you want to permanently delete ${count} selected exam paper(s)? All student attempts, scores, and questions will be permanently removed.`,
      confirmText: `Delete ${count} Exams`,
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          const res = await api.post('/exams/bulk_delete/', { exam_ids: selectedExamIds });
          setSuccessMsg(res?.detail || `Deleted ${count} examinations successfully.`);
          setSelectedExamIds([]);
          closeConfirm();
          loadExamData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete selected exams.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleBulkPublishExams = async (publishStatus) => {
    if (selectedExamIds.length === 0) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/exams/bulk_publish/', {
        exam_ids: selectedExamIds,
        is_published: publishStatus
      });
      setSuccessMsg(res?.detail || `Successfully ${publishStatus ? 'published' : 'unpublished'} selected exams.`);
      setSelectedExamIds([]);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to update publication status.');
    }
  };

  const [examSearchQuery, setExamSearchQuery] = useState('');

  // Submissions Tab Filter & Pagination States (Exams)
  const [selectedExamFilter, setSelectedExamFilter] = useState('All');
  const [selectedExamCourseSubFilter, setSelectedExamCourseSubFilter] = useState('All');
  const [selectedSubStatusFilter, setSelectedSubStatusFilter] = useState('All');
  const [examSubmissionSearch, setExamSubmissionSearch] = useState('');
  const [examSubPage, setExamSubPage] = useState(1);
  const [examSubPageSize, setExamSubPageSize] = useState(10);

  // Fee Gate Alert Modal
  const [showFeeGateModal, setShowFeeGateModal] = useState(false);
  const [feeGateMessage, setFeeGateMessage] = useState('');

  // Form states (Lecturer create Exam)
  const [examTitle, setExamTitle] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [targetCourseIds, setTargetCourseIds] = useState([]);
  const [targetYears, setTargetYears] = useState([]);
  const [selectedCourseUnit, setSelectedCourseUnit] = useState('');
  const [unitSearchQuery, setUnitSearchQuery] = useState('');
  const [targetCourseUnitIds, setTargetCourseUnitIds] = useState([]);
  const [duration, setDuration] = useState(60);
  const [examYearOfStudy, setExamYearOfStudy] = useState(0); // 0 = All Years, 1-4 = Year X
  const [scheduledStart, setScheduledStart] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [examSemester, setExamSemester] = useState('0');
  const [examAcademicYear, setExamAcademicYear] = useState('2026/2027');

  // Edit Exam Modal State
  const [editingExamModal, setEditingExamModal] = useState(null);
  const [editExamTitle, setEditExamTitle] = useState('');
  const [editExamDuration, setEditExamDuration] = useState(60);
  const [editExamScheduledStart, setEditExamScheduledStart] = useState('');
  const [editExamDueDate, setEditExamDueDate] = useState('');
  const [editExamSemester, setEditExamSemester] = useState('0');
  const [editExamYearOfStudy, setEditExamYearOfStudy] = useState('0');
  const [editExamAcademicYear, setEditExamAcademicYear] = useState('2026/2027');
  const [editAdditionalCourseUnits, setEditAdditionalCourseUnits] = useState([]);
  const [editExamIsActive, setEditExamIsActive] = useState(true);

  // Live Attempting Students Modal State
  const [liveStudentsModal, setLiveStudentsModal] = useState({
    isOpen: false,
    exam: null,
    loading: false,
    data: null,
    statusFilter: 'All',
    search: '',
    groupBy: 'none'
  });

  const openLiveStudentsModal = async (examItem) => {
    setLiveStudentsModal({
      isOpen: true,
      exam: examItem,
      loading: true,
      data: null,
      statusFilter: 'All',
      search: '',
      groupBy: 'none'
    });
    try {
      const data = await api.get(`/exams/${examItem.id}/live_students/`);
      setLiveStudentsModal(prev => ({ ...prev, loading: false, data }));
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to load live student data.');
      setLiveStudentsModal(prev => ({ ...prev, loading: false }));
    }
  };

  const closeLiveStudentsModal = () => {
    setLiveStudentsModal(prev => ({ ...prev, isOpen: false, exam: null, data: null }));
  };

  // Manage Questions states (Lecturer/Staff)
  const [selectedExam, setSelectedExam] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [qText, setQText] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctOpt, setCorrectOpt] = useState('A');

  // Form state (Academic Registrar Exam Timetable)
  const [showTimetableModal, setShowTimetableModal] = useState(false);
  const [ttFormData, setTtFormData] = useState({
    faculty: '',
    course: '',
    course_unit: '',
    title: '',
    exam_date: '',
    start_time: '09:00',
    end_time: '12:00',
    venue: 'Main Examination Hall',
    invigilator: ''
  });

  // UI notifications
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Scorecard Preview Modal State
  const [examScorecardPreviewData, setExamScorecardPreviewData] = useState(null);
  const [editingExamQId, setEditingExamQId] = useState(null);
  const [showExamAddQ, setShowExamAddQ] = useState(false);
  const [examQEditForm, setExamQEditForm] = useState({
    question_type: 'mcq',
    question_text: '',
    points: 1.0,
    guidelines: '',
    option_a: '',
    option_b: '',
    option_c: '',
    option_d: '',
    correct_option: 'A'
  });

  // Structured Questions Grading Modal State (Lecturers & Authorized Users)
  const [gradingAttempt, setGradingAttempt] = useState(null);
  const [gradingQuestions, setGradingQuestions] = useState([]);
  const [gradingForm, setGradingForm] = useState({ grades: {}, feedback: '' });
  const [gradingLoading, setGradingLoading] = useState(false);

  // Aiken TXT Upload Modal State
  const [showExamTxtModal, setShowExamTxtModal] = useState(false);
  const [examTxtMode, setExamTxtMode] = useState('new'); // 'new' | 'append'
  const [examTxtFile, setExamTxtFile] = useState(null);
  const [examTxtText, setExamTxtText] = useState('');
  const [examTxtTitle, setExamTxtTitle] = useState('');
  const [examTxtCourseUnit, setExamTxtCourseUnit] = useState('');
  const [examTxtUnitSearchQuery, setExamTxtUnitSearchQuery] = useState('');
  const [examTxtDuration, setExamTxtDuration] = useState(120);
  const [examTxtType, setExamTxtType] = useState('final');
  const [examTxtScheduledStart, setExamTxtScheduledStart] = useState('');
  const [examTxtDueDate, setExamTxtDueDate] = useState('');

  // Special Exam State & Enrolled Students
  const [isSpecialExam, setIsSpecialExam] = useState(false);
  const [specialStudentIds, setSpecialStudentIds] = useState([]);
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [loadingEnrolledStudents, setLoadingEnrolledStudents] = useState(false);
  const [specialStudentSearch, setSpecialStudentSearch] = useState('');
  const [editExamIsSpecial, setEditExamIsSpecial] = useState(false);
  const [editExamSpecialStudents, setEditExamSpecialStudents] = useState([]);
  const [editEnrolledStudents, setEditEnrolledStudents] = useState([]);
  const [loadingEditEnrolledStudents, setLoadingEditEnrolledStudents] = useState(false);
  const [editSpecialStudentSearch, setEditSpecialStudentSearch] = useState('');

  const isAdmin = user?.role === 'admin' || user?.role === 'platform_coordinator';
  const isRegistrarOrStaff = ['registrar', 'admin', 'platform_coordinator'].includes(user?.role);
  const isExecutiveReadOnly = ['dvc', 'vc', 'dean'].includes(user?.role);
  const isStaff = ['lecturer', 'admin', 'platform_coordinator', 'faculty_admin', 'registrar', 'dean', 'dvc', 'vc'].includes(user?.role);
  const isLecturer = user?.role === 'lecturer';
  const canBuildExam = ['lecturer', 'admin', 'platform_coordinator'].includes(user?.role) && !['faculty_admin', 'dean', 'registrar', 'dvc', 'vc'].includes(user?.role);

  useEffect(() => {
    loadExamData();
  }, []);

  useEffect(() => {
    setExamCatalogPage(1);
  }, [examSearchQuery, selectedCourseFilter, selectedCourseUnitFilter, selectedExamStatusFilter, selectedFacultyFilter, selectedSemesterFilter, selectedAcademicYearFilter]);

  async function loadExamData() {
    try {
      setLoading(true);
      const [examsData, coursesData, unitsData, attemptsData, timetablesData, facsData, usersData, procData] = await Promise.all([
        api.get('/exams/').catch(() => []),
        api.get('/courses/').catch(() => []),
        api.get('/course-units/').catch(() => []),
        api.get('/attempts/').catch(() => []),
        api.get('/exam-timetables/').catch(() => []),
        api.get('/faculties/').catch(() => []),
        user?.role !== 'student' ? api.get('/admin/users/?role=lecturer').catch(() => []) : Promise.resolve([]),
        api.get('/proctoring-settings/').catch(() => ({ is_proctoring_enabled: true }))
      ]);

      setExams(examsData || []);
      setCourses(coursesData || []);
      setCourseUnits(unitsData || []);
      setExamTimetables(timetablesData || []);
      setFaculties(facsData || []);
      setLecturers((usersData || []).filter(u => u.role === 'lecturer'));
      setProctoringSetting(procData || { is_proctoring_enabled: true });
      
      if (user.role === 'student') {
        setAttempts(attemptsData || []);
      } else {
        setAllAttempts(attemptsData || []);
      }

      if (facsData.length > 0 && !ttFormData.faculty) {
        setTtFormData(prev => ({ ...prev, faculty: facsData[0].id }));
      }
    } catch (err) {
      setErrorMsg('Failed to load exams data.');
    } finally {
      setLoading(false);
    }
  }

  // Load enrolled students for draft special exam
  useEffect(() => {
    async function loadEnrolledStudents() {
      if (!isSpecialExam) return;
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
        console.error("Error loading enrolled students:", err);
      } finally {
        setLoadingEnrolledStudents(false);
      }
    }
    loadEnrolledStudents();
  }, [isSpecialExam, selectedCourseUnit, selectedCourse]);

  // Load enrolled students for edit special exam modal
  useEffect(() => {
    async function loadEditEnrolledStudents() {
      if (!editingExamModal || !editExamIsSpecial) return;
      setLoadingEditEnrolledStudents(true);
      try {
        let endpoint = '';
        if (editingExamModal.course_unit) {
          endpoint = `/course-units/${editingExamModal.course_unit}/enrolled_students/`;
        } else if (editingExamModal.course) {
          endpoint = `/courses/${editingExamModal.course}/enrolled_students/`;
        }
        if (endpoint) {
          const res = await api.get(endpoint);
          setEditEnrolledStudents(res || []);
        }
      } catch (err) {
        console.error("Error loading enrolled students for edit exam:", err);
      } finally {
        setLoadingEditEnrolledStudents(false);
      }
    }
    loadEditEnrolledStudents();
  }, [editingExamModal, editExamIsSpecial]);

  const handleDownloadExamTxt = async (examItem) => {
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
      const res = await fetch(`${baseUrl}/exams/${examItem.id}/export_txt/`, {
        headers: authHeader ? { 'Authorization': authHeader } : {}
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || 'Failed to download exam question paper in TXT format.');
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const cleanTitle = (examItem.title || 'Exam').replace(/[^a-zA-Z0-9_-]/g, '_');
      a.download = `${examItem.course_code || 'CIU'}_${cleanTitle}_Exam.txt`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      setSuccessMsg(`Downloaded "${examItem.title}" question paper in TXT format.`);
    } catch (err) {
      setErrorMsg(err.message || 'Error downloading exam in TXT format.');
    }
  };

  // Filter assigned courses and course units based on user role
  const assignedCourses = isLecturer
    ? courses.filter(c =>
        (user?.assigned_courses || []).includes(c.id) ||
        (user?.assigned_course_codes || []).includes(c.code) ||
        courseUnits.some(u => (u.course_code === c.code || u.course === c.id) && (u.lecturer_details?.some(l => l.id === user.id) || u.lecturers?.includes(user.id))) ||
        (user?.assigned_faculties || []).includes(c.faculty) ||
        (user?.faculty && (c.faculty === user.faculty || String(c.faculty) === String(user.faculty)))
      )
    : user?.role === 'student'
    ? courses.filter(c => (user?.assigned_courses || []).includes(c.id) || (user?.assigned_course_codes || []).includes(c.code) || (!user?.assigned_courses?.length && (c.faculty === user?.faculty || c.faculty_code === user?.faculty_code)))
    : courses;

  const studentYear = user?.year_of_study || 1;
  const studentSem = user?.semester || 1;

  const assignedCourseUnits = isLecturer
    ? courseUnits.filter(u =>
        u.lecturer_details?.some(l => l.id === user.id) ||
        u.lecturers?.includes(user.id) ||
        (assignedCourses || []).some(c => c.code === u.course_code || c.id === u.course)
      )
    : isAdmin
    ? courseUnits
    : user?.role === 'student'
    ? courseUnits.filter(u =>
        (assignedCourses || []).some(c => c.code === u.course_code || c.id === u.course) &&
        (u.year_of_study === studentYear || u.year_of_study === 0 || !u.year_of_study) &&
        (u.semester === studentSem || u.semester === 0 || !u.semester)
      )
    : courseUnits.filter(u => (assignedCourses || []).some(c => c.code === u.course_code || c.id === u.course));

  const filteredAssignedCourseUnits = assignedCourseUnits.filter(u => {
    if (!unitSearchQuery.trim()) return true;
    const q = unitSearchQuery.toLowerCase().trim();
    return (u.code || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q);
  });

  const filteredTxtCourseUnits = assignedCourseUnits.filter(u => {
    if (!examTxtUnitSearchQuery.trim()) return true;
    const q = examTxtUnitSearchQuery.toLowerCase().trim();
    return (u.code || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q);
  });

  const scopedFaculties = isLecturer
    ? faculties.filter(f =>
        (user?.assigned_faculties || []).includes(f.id) ||
        (user?.assigned_faculty_details || []).some(fd => fd.id === f.id || fd.code === f.code) ||
        (assignedCourses || []).some(c => c.faculty === f.id || c.faculty_code === f.code) ||
        (user?.faculty && (f.id === user.faculty || String(f.id) === String(user.faculty))) ||
        (user?.faculty_code && f.code === user.faculty_code)
      )
    : user?.role === 'student'
    ? faculties.filter(f =>
        (user?.faculty && (f.id === user.faculty || String(f.id) === String(user.faculty))) ||
        (user?.faculty_code && f.code === user.faculty_code) ||
        (user?.assigned_faculties || []).includes(f.id) ||
        (user?.assigned_faculty_details || []).some(fd => fd.id === f.id || fd.code === f.code) ||
        (assignedCourses || []).some(c => c.faculty === f.id || c.faculty_code === f.code)
      )
    : faculties;

  // Filtered Exam Submissions Logic
  const filteredExamSubmissions = (isStaff ? allAttempts : attempts).filter((att) => {
    if (selectedExamFilter !== 'All' && String(att.exam) !== String(selectedExamFilter)) return false;
    if (selectedExamCourseSubFilter !== 'All' && String(att.exam_course_id || att.course) !== String(selectedExamCourseSubFilter) && att.exam_course_code !== selectedExamCourseSubFilter) return false;
    const isPassed = (att.score || 0) >= 50.0;
    if (selectedSubStatusFilter === 'passed' && !isPassed) return false;
    if (selectedSubStatusFilter === 'failed' && isPassed) return false;
    if (examSubmissionSearch) {
      const q = examSubmissionSearch.toLowerCase();
      const sName = (att.student_name || '').toLowerCase();
      const sUser = (att.student_username || '').toLowerCase();
      const sReg = (att.student_reg_number || '').toLowerCase();
      const eTitle = (att.exam_title || '').toLowerCase();
      if (!sName.includes(q) && !sUser.includes(q) && !sReg.includes(q) && !eTitle.includes(q)) return false;
    }
    return true;
  });

  const examSubTotalCount = filteredExamSubmissions.length;
  const examSubPassedCount = filteredExamSubmissions.filter(a => (a.score || 0) >= 50.0).length;
  const examSubPassRate = examSubTotalCount > 0 ? ((examSubPassedCount / examSubTotalCount) * 100).toFixed(1) : '0.0';
  const examSubAvgScore = examSubTotalCount > 0 ? (filteredExamSubmissions.reduce((acc, a) => acc + (a.score || 0), 0) / examSubTotalCount).toFixed(1) : '0.0';

  const handleSelectCourseUnit = (unitId) => {
    setSelectedCourseUnit(unitId);
    if (unitId) {
      const u = courseUnits.find(item => item.id === parseInt(unitId));
      if (u) {
        const parentC = courses.find(c => c.code === u.course_code || c.id === u.course);
        if (parentC) setSelectedCourse(parentC.id);
        if (u.year_of_study) setExamYearOfStudy(u.year_of_study);
        if (u.semester) setExamSemester(String(u.semester));
        if (u.name) {
          setExamTitle(prev => {
            const trimmed = prev.trim();
            if (!trimmed) return `Final Exam - ${u.name}`;
            if (!trimmed.toLowerCase().includes(u.name.toLowerCase())) {
              return `${trimmed} - ${u.name}`;
            }
            return prev;
          });
        }
      }
    }
  };

  const handleToggleProctoring = async () => {
    if (isExecutiveReadOnly) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-settings/toggle/');
      setSuccessMsg(res.detail);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle proctoring.');
    }
  };

  const handleDeleteExam = (examItem) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && examItem.lecturer !== user?.id && examItem.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only delete exams that you created.');
      return;
    }
    if (isLecturer && examItem.is_approved_by_dean) {
      setErrorMsg('Permission Denied: Approved exams cannot be deleted by the lecturer.');
      return;
    }
    showConfirm({
      title: 'Delete Exam Paper',
      description: `Are you sure you want to delete "${examItem.title || 'this exam'}"? All scheduled slots and student attempts tied to this exam will be permanently removed.`,
      confirmText: 'Delete Exam',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          await api.delete(`/exams/${examItem.id}/`);
          setSuccessMsg('Exam paper deleted successfully.');
          if (selectedExam?.id === examItem.id) setSelectedExam(null);
          closeConfirm();
          loadExamData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete exam paper.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleOpenEditExamModal = (exam) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && exam.lecturer !== user?.id && exam.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only edit exams that you created.');
      return;
    }
    if (isLecturer && exam.is_approved_by_dean) {
      setErrorMsg('Permission Denied: Approved exams cannot be edited by the lecturer.');
      return;
    }
    setEditingExamModal(exam);
    setEditExamTitle(exam.title);
    setEditExamDuration(exam.duration_minutes || 60);
    setEditExamScheduledStart(toUgandanDatetimeLocal(exam.scheduled_start));
    setEditExamDueDate(toUgandanDatetimeLocal(exam.due_date));
    setEditExamSemester(String(exam.semester ?? 0));
    setEditExamYearOfStudy(String(exam.year_of_study ?? 0));
    setEditExamAcademicYear(exam.academic_year || '2026/2027');
    setEditExamIsActive(exam.is_active);
    setEditAdditionalCourseUnits(exam.additional_course_units || []);
    setEditExamIsSpecial(exam.is_special || false);
    setEditExamSpecialStudents(exam.special_students || []);
  };

  const handleSaveEditExam = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly || !editingExamModal) return;
    if (isLecturer && editingExamModal.is_approved_by_dean) {
      setErrorMsg('Permission Denied: Approved exams cannot be edited by the lecturer.');
      return;
    }
    if (editExamScheduledStart && new Date(editExamScheduledStart).getTime() < Date.now() - 60000) {
      setErrorMsg('Validation Error: Exam start date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
      return;
    }
    if (editExamDueDate) {
      if (new Date(editExamDueDate).getTime() < Date.now() - 60000) {
        setErrorMsg('Validation Error: Exam stop date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
        return;
      }
      if (editExamScheduledStart && new Date(editExamDueDate).getTime() <= new Date(editExamScheduledStart).getTime()) {
        setErrorMsg('Validation Error: Stop date & time must be strictly after the start date & time.');
        return;
      }
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        title: editExamTitle,
        duration_minutes: parseInt(editExamDuration),
        is_active: editExamIsActive,
        scheduled_start: getUgandanISOString(editExamScheduledStart),
        due_date: getUgandanISOString(editExamDueDate),
        semester: parseInt(editExamSemester || 0),
        year_of_study: parseInt(editExamYearOfStudy || 0),
        academic_year: (editExamAcademicYear || '2026/2027').trim(),
        additional_course_units: [],
        is_special: editExamIsSpecial,
        special_students: editExamIsSpecial ? editExamSpecialStudents.map(id => parseInt(id)) : []
      };

      await api.patch(`/exams/${editingExamModal.id}/`, payload);
      setSuccessMsg(`Exam paper '${editExamTitle}' updated successfully!`);
      setEditingExamModal(null);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update exam paper.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleExamPublish = async (examItem) => {
    if (isExecutiveReadOnly) return;
    if (isLecturer && examItem.lecturer !== user?.id && examItem.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only publish or unpublish exams that you created.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/exams/${examItem.id}/publish/`);
      setSuccessMsg(res.detail);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle exam publish status.');
    }
  };

  const handlePreviewExamScorecard = async (examItem) => {
    try {
      const data = await api.get(`/exams/${examItem.id}/preview_scorecard/`);
      setExamScorecardPreviewData(data);
      setEditingExamQId(null);
      setShowExamAddQ(false);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load exam scorecard preview.');
    }
  };

  const handleSaveExamScorecardQuestion = async (examId, qId = null) => {
    if (isLecturer && examScorecardPreviewData) {
      if (examScorecardPreviewData.lecturer !== user?.id && examScorecardPreviewData.lecturer_name !== user?.username) {
        setErrorMsg('Permission Denied: You can only edit questions on exams that you created.');
        return;
      }
      if (examScorecardPreviewData.is_approved_by_dean) {
        setErrorMsg('Permission Denied: Approved exams cannot be modified by the lecturer.');
        return;
      }
    }

    if (!examQEditForm.question_text?.trim()) {
      setErrorMsg('Question text is required.');
      return;
    }

    const isStructured = examQEditForm.question_type === 'structured';
    if (!isStructured && (!examQEditForm.option_a?.trim() || !examQEditForm.option_b?.trim())) {
      setErrorMsg('Option A and Option B are required for Multiple Choice questions.');
      return;
    }

    const payload = {
      question_type: isStructured ? 'structured' : 'mcq',
      question_text: examQEditForm.question_text.trim(),
      points: parseFloat(examQEditForm.points || 1.0),
      guidelines: (examQEditForm.guidelines || '').trim(),
      option_a: isStructured ? '' : (examQEditForm.option_a || '').trim(),
      option_b: isStructured ? '' : (examQEditForm.option_b || '').trim(),
      option_c: isStructured ? '' : (examQEditForm.option_c || '').trim(),
      option_d: isStructured ? '' : (examQEditForm.option_d || '').trim(),
      correct_option: isStructured ? '' : (examQEditForm.correct_option || 'A')
    };

    try {
      if (qId) {
        await api.patch(`/exam-questions/${qId}/`, payload);
        setSuccessMsg('Exam question updated successfully!');
      } else {
        await api.post(`/exams/${examId}/questions/`, payload);
        setSuccessMsg('New question added to exam scorecard!');
      }
      setEditingExamQId(null);
      setShowExamAddQ(false);
      const updated = await api.get(`/exams/${examId}/preview_scorecard/`);
      setExamScorecardPreviewData(updated);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save exam question.');
    }
  };

  const handleDeleteExamScorecardQuestion = (examId, qId) => {
    if (isLecturer && examScorecardPreviewData) {
      if (examScorecardPreviewData.lecturer !== user?.id && examScorecardPreviewData.lecturer_name !== user?.username) {
        setErrorMsg('Permission Denied: You can only delete questions from exams that you created.');
        return;
      }
      if (examScorecardPreviewData.is_approved_by_dean) {
        setErrorMsg('Permission Denied: Approved exams cannot be modified by the lecturer.');
        return;
      }
    }
    showConfirm({
      title: 'Delete Question',
      description: 'Are you sure you want to delete this question from the exam paper?',
      confirmText: 'Delete Question',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        try {
          await api.delete(`/exam-questions/${qId}/`);
          setSuccessMsg('Question deleted from exam scorecard.');
          const updated = await api.get(`/exams/${examId}/preview_scorecard/`);
          setExamScorecardPreviewData(updated);
          closeConfirm();
          loadExamData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete question.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleCreateExam = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly || !canBuildExam) return;
    const finalCourseIds = targetCourseIds.length > 0 ? targetCourseIds : (selectedCourse ? [parseInt(selectedCourse)] : []);
    if (!examTitle || (finalCourseIds.length === 0 && !selectedCourseUnit)) {
      setErrorMsg('Please enter an exam title, course unit, and course program(s).');
      return;
    }
    if (!isAdmin && examYearOfStudy === 0 && !selectedCourseUnit) {
      setErrorMsg('Only System Administrators can set exams for All Course Units & All Years (Year 0). Please select an assigned course unit.');
      return;
    }
    if (scheduledStart && new Date(scheduledStart).getTime() < Date.now() - 60000) {
      setErrorMsg('Validation Error: Exam start date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
      return;
    }
    if (dueDate) {
      if (new Date(dueDate).getTime() < Date.now() - 60000) {
        setErrorMsg('Validation Error: Exam stop date & time cannot be in the past. Ugandan time (EAT) is strictly enforced.');
        return;
      }
      if (scheduledStart && new Date(dueDate).getTime() <= new Date(scheduledStart).getTime()) {
        setErrorMsg('Validation Error: Stop date & time must be strictly after the start date & time.');
        return;
      }
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      let finalTitle = examTitle.trim();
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
        duration_minutes: parseInt(duration),
        year_of_study: parseInt(examYearOfStudy),
        target_years: targetYears.length > 0 ? targetYears.map(y => parseInt(y)) : [parseInt(examYearOfStudy || 1)],
        semester: parseInt(examSemester || 0),
        academic_year: examAcademicYear || '2026/2027',
        is_active: true,
        scheduled_start: getUgandanISOString(scheduledStart),
        due_date: getUgandanISOString(dueDate),
        is_special: isSpecialExam,
        special_students: isSpecialExam ? specialStudentIds.map(id => parseInt(id)) : []
      };

      const created = await api.post('/exams/', payload);
      setSuccessMsg('Exam paper(s) created successfully! Manage questions below.');
      setExamTitle('');
      setSelectedCourse('');
      setTargetCourseIds([]);
      setTargetYears([]);
      setSelectedCourseUnit('');
      setTargetCourseUnitIds([]);
      setScheduledStart('');
      setDueDate('');
      setExamSemester('0');
      setExamAcademicYear('2026/2027');
      setIsSpecialExam(false);
      setSpecialStudentIds([]);
      loadExamData();
      if (created && !Array.isArray(created)) setSelectedExam(created);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create exam paper.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadTxtExam = async (e) => {
    e.preventDefault();
    if (!examTxtFile && !examTxtText.trim()) {
      setErrorMsg('Please select a .txt file or paste Aiken formatted text.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const formData = new FormData();
      if (examTxtFile) {
        formData.append('file', examTxtFile);
      } else {
        formData.append('txt_text', examTxtText);
      }

      if (examTxtMode === 'append' && selectedExam) {
        if (isLecturer && selectedExam.lecturer !== user?.id && selectedExam.lecturer_name !== user?.username) {
          setErrorMsg('Permission Denied: You can only import questions into exams that you created.');
          setSubmitting(false);
          return;
        }
        if (isLecturer && selectedExam.is_approved_by_dean) {
          setErrorMsg('Permission Denied: Approved exams cannot be modified by the lecturer.');
          setSubmitting(false);
          return;
        }
        const res = await api.post(`/exams/${selectedExam.id}/import_txt_questions/`, formData);
        setSuccessMsg(res.detail || `Successfully imported ${res.questions_imported || 0} questions into exam paper!`);
        setShowExamTxtModal(false);
        setExamTxtFile(null);
        setExamTxtText('');
        const qData = await api.get(`/exams/${selectedExam.id}/questions/`);
        setQuestions(qData || []);
        loadExamData();
      } else {
        if (!examTxtCourseUnit) {
          setErrorMsg('Please select a Course Unit for the new examination.');
          setSubmitting(false);
          return;
        }
        let txtTitle = (examTxtTitle || 'Aiken Imported Examination').trim();
        const cuObj = courseUnits.find(u => String(u.id) === String(examTxtCourseUnit));
        if (cuObj && cuObj.name && !txtTitle.toLowerCase().includes(cuObj.name.toLowerCase())) {
          txtTitle = `${txtTitle} - ${cuObj.name}`;
        }
        formData.append('title', txtTitle);
        formData.append('course_unit', examTxtCourseUnit);
        formData.append('exam_type', examTxtType);
        formData.append('duration_minutes', examTxtDuration);
        formData.append('semester', examSemester || '0');
        formData.append('academic_year', examAcademicYear || '2026/2027');
        if (examTxtScheduledStart) formData.append('scheduled_start', examTxtScheduledStart);
        if (examTxtDueDate) formData.append('due_date', examTxtDueDate);

        const res = await api.post('/exams/create_from_txt/', formData);
        setSuccessMsg(res.detail || `Examination "${res.title}" created with ${res.questions_count || 0} questions!`);
        setShowExamTxtModal(false);
        setExamTxtFile(null);
        setExamTxtText('');
        loadExamData();
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to import .txt exam paper. Check formatting.');
    } finally {
      setSubmitting(false);
    }
  };

  const downloadSampleAikenExam = () => {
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
    a.download = 'sample_neuro_aiken.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  const handleSelectExamForQuestions = async (exam) => {
    setSelectedExam(exam);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const qData = await api.get(`/exams/${exam.id}/questions/`);
      setQuestions(qData || []);
    } catch (err) {
      setErrorMsg('Failed to load questions for selected exam.');
    }
  };

  const handleAddQuestion = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly) return;
    if (isLecturer && selectedExam?.lecturer !== user?.id && selectedExam?.lecturer_name !== user?.username) {
      setErrorMsg('Permission Denied: You can only add questions to exams that you created.');
      return;
    }
    if (isLecturer && selectedExam?.is_approved_by_dean) {
      setErrorMsg('Permission Denied: Approved exams cannot be modified by the lecturer.');
      return;
    }
    if (!qText || !optA || !optB || !optC || !optD) {
      setErrorMsg('All question text and options A, B, C, D are required.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      await api.post(`/exams/${selectedExam.id}/questions/`, {
        question_text: qText,
        option_a: optA,
        option_b: optB,
        option_c: optC,
        option_d: optD,
        correct_option: correctOpt
      });
      setSuccessMsg('Question added successfully!');
      setQText('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');

      const qData = await api.get(`/exams/${selectedExam.id}/questions/`);
      setQuestions(qData || []);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to add question.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReleaseExamResults = async (examId) => {
    if (isExecutiveReadOnly) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/exams/${examId}/release_results/`);
      setSuccessMsg(res.detail);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Results release toggle failed.');
    }
  };

  const handleOpenGradingModal = async (att) => {
    setErrorMsg('');
    setSuccessMsg('');
    setGradingAttempt(att);
    setGradingLoading(true);
    try {
      const examIdToFetch = att.exam || att.exam_id;
      const qData = await api.get(`/exams/${examIdToFetch}/questions/`);
      setGradingQuestions(qData || []);

      const existingGrades = att.structured_grades || {};
      const initialGrades = {};
      (qData || []).forEach(q => {
        if (q.question_type === 'structured') {
          const prev = existingGrades[String(q.id)];
          const pts = (prev && typeof prev === 'object') ? prev.points_awarded : (typeof prev === 'number' ? prev : 0);
          const comm = (prev && typeof prev === 'object') ? prev.comment : '';
          initialGrades[String(q.id)] = {
            points_awarded: pts ?? 0,
            comment: comm || '',
            max_points: q.points || 1.0
          };
        }
      });
      setGradingForm({
        grades: initialGrades,
        feedback: existingGrades.general_feedback || ''
      });
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load exam questions for grading.');
    } finally {
      setGradingLoading(false);
    }
  };

  const handleSubmitStructuredGrades = async () => {
    if (!gradingAttempt) return;
    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/attempts/${gradingAttempt.id}/grade_structured/`, gradingForm);
      setSuccessMsg(`Successfully evaluated structured questions for candidate ${gradingAttempt.student_name || gradingAttempt.student_username}! Final Score: ${res.score}%`);
      setGradingAttempt(null);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to save structured grades.');
    } finally {
      setSubmitting(false);
    }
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

  const handleCreateExamTimetable = async (e) => {
    e.preventDefault();
    if (isExecutiveReadOnly) return;
    if (!ttFormData.faculty || !ttFormData.course || !ttFormData.title || !ttFormData.exam_date) {
      setErrorMsg('Faculty, Course, Title, and Exam Date are required.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      await api.post('/exam-timetables/', {
        faculty: parseInt(ttFormData.faculty),
        course: parseInt(ttFormData.course),
        course_unit: ttFormData.course_unit ? parseInt(ttFormData.course_unit) : null,
        title: ttFormData.title,
        exam_date: ttFormData.exam_date,
        start_time: ttFormData.start_time.length === 5 ? `${ttFormData.start_time}:00` : ttFormData.start_time,
        end_time: ttFormData.end_time.length === 5 ? `${ttFormData.end_time}:00` : ttFormData.end_time,
        venue: ttFormData.venue,
        invigilator: ttFormData.invigilator ? parseInt(ttFormData.invigilator) : null
      });
      setSuccessMsg('Exam timetable entry published successfully!');
      setShowTimetableModal(false);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to publish exam timetable slot.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteExamTimetable = (id) => {
    if (isExecutiveReadOnly) return;
    showConfirm({
      title: 'Delete Exam Timetable Slot',
      description: 'Are you sure you want to delete this exam timetable slot?',
      confirmText: 'Delete Slot',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        try {
          await api.delete(`/exam-timetables/${id}/`);
          setSuccessMsg('Exam timetable entry removed.');
          closeConfirm();
          loadExamData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to remove exam timetable entry.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const startExam = async (examId) => {
    setErrorMsg('');
    
    // Tuition Fee Gate Check: Must have 100% full tuition clearance (EXAMS API, active Temp Override, or manual >= 100%)!
    const tuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
    const isExamCleared = Boolean(user?.is_exam_cleared) || (tuitionPaid >= 100.0) || Boolean(user?.is_temp_cleared && (user?.temp_clearance_info?.clearance_type === 'both' || user?.temp_clearance_info?.clearance_type === 'exams' || !user?.temp_clearance_info));
    
    if (user?.role === 'student' && !isExamCleared) {
      setFeeGateMessage(`Exam Access Barred: 100% tuition clearance or CIU Cleared Students API verification is required to sit for final examinations. Your current clearance level is ${tuitionPaid}%. Please visit the Bursar / Finance Office to clear your outstanding fees balance.`);
      setShowFeeGateModal(true);
      return;
    }

    try {
      await api.post(`/exams/${examId}/start_attempt/`);
      router.push(`/dashboard/exams/${examId}`);
    } catch (err) {
      if (err.message && err.message.includes('100%')) {
        setFeeGateMessage(err.message);
        setShowFeeGateModal(true);
      } else {
        setErrorMsg(err.message || 'Failed to start exam.');
      }
    }
  };

  const downloadResultsCSV = (examId) => {
    downloadProtectedFile(`/exams/${examId}/export_csv/`);
  };

  // Group Exams under Scoped Faculties for Staff & Students
  const activeFacultiesList = isLecturer || user?.role === 'student' ? scopedFaculties : faculties;
  
  const examsFiltered = exams.filter(e => {
    const fCode = e.faculty_code || (courses.find(c => c.id === e.course)?.faculty_code);
    if (user?.role === 'student') {
      const assignedIds = user?.assigned_courses || [];
      const assignedCodes = user?.assigned_course_codes || [];
      const isDesignatedSpecial = e.is_special && (
        (e.special_students && e.special_students.includes(user.id)) ||
        (e.special_students_details && e.special_students_details.some(s => s.id === user.id))
      );

      if (!isDesignatedSpecial && (assignedIds.length > 0 || assignedCodes.length > 0)) {
        const matchesPrimaryOrExtra =
          assignedIds.includes(e.course) ||
          assignedCodes.includes(e.course_code) ||
          (e.course_unit_course && assignedIds.includes(e.course_unit_course)) ||
          (e.course_unit_course_code && assignedCodes.includes(e.course_unit_course_code)) ||
          (e.additional_courses && e.additional_courses.some(id => assignedIds.includes(id))) ||
          (e.additional_course_details && e.additional_course_details.some(cd => assignedIds.includes(cd.id) || assignedCodes.includes(cd.code))) ||
          (e.additional_course_unit_details && e.additional_course_unit_details.some(ud => assignedIds.includes(ud.course_id) || assignedCodes.includes(ud.course_code)));
        if (!matchesPrimaryOrExtra) return false;
      }
    }
    if (selectedFacultyFilter !== 'All') {
      if (fCode !== selectedFacultyFilter) return false;
    }
    if (selectedCourseFilter !== 'All') {
      const matchesCourse = e.course_code === selectedCourseFilter ||
        String(e.course) === String(selectedCourseFilter) ||
        (e.additional_courses && e.additional_courses.includes(parseInt(selectedCourseFilter)));
      if (!matchesCourse) return false;
    }
    if (selectedCourseUnitFilter !== 'All') {
      const uId = parseInt(selectedCourseUnitFilter);
      const matchesUnit = e.course_unit === uId || (e.additional_course_units && e.additional_course_units.includes(uId));
      if (!matchesUnit) return false;
    }
    if (selectedExamStatusFilter !== 'All') {
      const s = e.status || (
        e.due_date && new Date(e.due_date).getTime() < Date.now() ? 'Ended' :
        e.scheduled_start && new Date(e.scheduled_start).getTime() > Date.now() ? 'Scheduled' : 'In Progress'
      );
      if (s.toLowerCase() !== selectedExamStatusFilter.toLowerCase()) return false;
    }
    if (selectedSemesterFilter !== 'All') {
      const semNum = parseInt(selectedSemesterFilter);
      if (e.semester !== 0 && e.semester !== semNum && e.course_unit_semester !== semNum) {
        return false;
      }
    }
    if (selectedAcademicYearFilter !== 'All') {
      if (e.academic_year && e.academic_year !== 'All' && e.academic_year.toLowerCase() !== selectedAcademicYearFilter.toLowerCase()) {
        return false;
      }
    }
    if (selectedDateFilter) {
      const getUgandanDateOnly = (dStr) => {
        if (!dStr) return null;
        try {
          return new Date(dStr).toLocaleDateString('en-CA', { timeZone: 'Africa/Kampala' });
        } catch (err) {
          return null;
        }
      };
      const startDate = getUgandanDateOnly(e.scheduled_start);
      const dueDate = getUgandanDateOnly(e.due_date);
      const createdDate = getUgandanDateOnly(e.created_at);
      if (startDate !== selectedDateFilter && dueDate !== selectedDateFilter && createdDate !== selectedDateFilter) {
        return false;
      }
    }
    if (examSearchQuery && examSearchQuery.trim()) {
      const q = examSearchQuery.toLowerCase().trim();
      const matchTitle = e.title?.toLowerCase().includes(q);
      const matchCourse = e.course_code?.toLowerCase().includes(q);
      const matchLecturer = e.lecturer_name?.toLowerCase().includes(q);
      if (!matchTitle && !matchCourse && !matchLecturer) return false;
    }
    return true;
  });

  const facultyGroups = activeFacultiesList.map(fac => {
    const facExams = examsFiltered.filter(e => {
      const fCode = e.faculty_code || (courses.find(c => c.id === e.course)?.faculty_code);
      return fCode === fac.code;
    });
    return { faculty: fac, exams: facExams };
  });

  const unassignedExams = examsFiltered.filter(e => {
    const fCode = e.faculty_code || (courses.find(c => c.id === e.course)?.faculty_code);
    return !activeFacultiesList.some(f => f.code === fCode);
  });

  const studentTuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
  const isStudentExamCleared = Boolean(user?.is_exam_cleared) || (studentTuitionPaid >= 100.0) || Boolean(user?.is_temp_cleared && (user?.temp_clearance_info?.clearance_type === 'both' || user?.temp_clearance_info?.clearance_type === 'exams' || !user?.temp_clearance_info));

  const EXAMS_PER_PAGE = 20;
  const totalExamPages = Math.max(1, Math.ceil(examsFiltered.length / EXAMS_PER_PAGE));
  const safeExamPage = Math.min(examCatalogPage, totalExamPages);
  const paginatedFilteredExams = examsFiltered.slice((safeExamPage - 1) * EXAMS_PER_PAGE, safeExamPage * EXAMS_PER_PAGE);

  return (
    <div className="space-y-8 animate-fade-in max-w-6xl mx-auto">
      
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-bold text-slate-800">CIU Final Examination & Proctoring Center</h2>
          <p className="text-slate-500 text-xs font-medium">Academic Registrar timetables, faculty exam papers, live anti-cheat proctoring, and fee gates.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">

          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${proctoringSetting.is_proctoring_enabled ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            <span className="w-2.5 h-2.5 rounded-full bg-red-600"></span>
            <span className="text-xs font-extrabold uppercase">
              {proctoringSetting.is_proctoring_enabled ? 'Live Proctoring: ACTIVE' : 'Live Proctoring: OFF'}
            </span>
            {isAdmin && !isExecutiveReadOnly && (
              <button
                onClick={handleToggleProctoring}
                className="ml-2 px-2 py-0.5 bg-brand-dark text-white text-[10px] font-bold rounded hover:bg-brand-medium"
              >
                Toggle
              </button>
            )}
          </div>

          {isRegistrarOrStaff && !isExecutiveReadOnly && (
            <button
              onClick={() => setShowTimetableModal(true)}
              className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all"
            >
              + Publish Exam Timetable Slot
            </button>
          )}

          <div className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-xs text-emerald-800 font-bold uppercase">
            {user.role === 'faculty_admin' ? 'Faculty Secretary' : user.role.replace('_', ' ')}
          </div>
        </div>
      </div>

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

      {/* Navigation Tabs & Faculty Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
        <div className="flex space-x-4">
          <button
            onClick={() => setActiveTab('exams')}
            className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'exams' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
          >
            📝 Examination Papers ({exams.length})
          </button>
          <button
            onClick={() => setActiveTab('timetables')}
            className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'timetables' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
          >
            📅 Academic Registrar Exam Timetable ({examTimetables.length})
          </button>
          {isStaff && (
            <button
              onClick={() => setActiveTab('submissions')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'submissions' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              📊 Exam Submissions ({allAttempts.length})
            </button>
          )}
        </div>

        {/* Exam Filters Toolbar (Available for both Staff & Students) */}
        {activeTab === 'exams' && (
          <div className="flex flex-wrap items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-emerald-200/80 shadow-sm">
            {/* Search */}
            <div className="flex items-center space-x-1.5">
              <input
                type="text"
                placeholder="Search exams, courses, lecturers..."
                value={examSearchQuery}
                onChange={(e) => setExamSearchQuery(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light w-44"
              />
            </div>

            {isStaff && (
              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Faculty:</span>
                <select
                  value={['lecturer', 'student', 'faculty_admin', 'dean'].includes(user?.role) && (user?.faculty_code || user?.faculty) ? (user?.faculty_code || (typeof user?.faculty === 'object' ? user?.faculty?.code : String(user?.faculty))) : selectedFacultyFilter}
                  disabled={['lecturer', 'student', 'faculty_admin', 'dean'].includes(user?.role) && Boolean(user?.faculty_code || user?.faculty)}
                  onChange={(e) => setSelectedFacultyFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light disabled:opacity-85"
                >
                  <option value="All">All Faculties ({activeFacultiesList.length})</option>
                  {activeFacultiesList.map(f => (
                    <option key={f.id} value={f.code}>[{f.code}] {f.name}</option>
                  ))}
                </select>
                {['lecturer', 'student', 'faculty_admin', 'dean'].includes(user?.role) && (user?.faculty_code || user?.faculty) && (
                  <span className="text-[10px] text-amber-700 font-bold">🔒 Locked to Faculty</span>
                )}
              </div>
            )}

            {/* Exam Status Filter */}
            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Status:</span>
              <select
                value={selectedExamStatusFilter}
                onChange={(e) => setSelectedExamStatusFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Statuses</option>
                <option value="In Progress">🟢 In Progress</option>
                <option value="Scheduled">⏳ Scheduled</option>
                <option value="Ended">🔴 Ended</option>
              </select>
            </div>

            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Course:</span>
              <select
                value={selectedCourseFilter}
                onChange={(e) => setSelectedCourseFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Courses ({assignedCourses.length})</option>
                {assignedCourses.map(c => (
                  <option key={c.id} value={c.code}>[{c.code}] {c.name}</option>
                ))}
              </select>
            </div>

            {/* Course Unit Filter */}
            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Unit:</span>
              <select
                value={selectedCourseUnitFilter}
                onChange={(e) => setSelectedCourseUnitFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Units ({assignedCourseUnits.length})</option>
                {assignedCourseUnits.map(u => (
                  <option key={u.id} value={u.id}>[{u.code}] {u.name}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Semester:</span>
              <select
                value={selectedSemesterFilter}
                onChange={(e) => setSelectedSemesterFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Semesters</option>
                <option value="1">Semester 1</option>
                <option value="2">Semester 2</option>
              </select>
            </div>

            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Year:</span>
              <select
                value={selectedAcademicYearFilter}
                onChange={(e) => setSelectedAcademicYearFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
              >
                <option value="All">All Years</option>
                <option value="2026/2027">2026/2027</option>
                <option value="2025/2026">2025/2026</option>
                <option value="2024/2025">2024/2025</option>
              </select>
            </div>

            {/* Date filter */}
            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">📅 Date:</span>
              <div className="flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2 py-0.5">
                <input
                  type="date"
                  value={selectedDateFilter}
                  onChange={(e) => setSelectedDateFilter(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
                  title="Filter exams by start, due, or creation date (Ugandan local time)"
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
        )}
      </div>

      {/* TAB 1: EXAM PAPERS & MANAGEMENT */}
      {activeTab === 'exams' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Main List Organized Under Faculties */}
          <div className="lg:col-span-2 space-y-6">
            
            {user.role === 'student' ? (
              /* Student Well-Presented High-Density Exams List View */
              <div className="space-y-4">
                
                {/* Student Clearance Status Banner */}
                {isStudentExamCleared ? (
                  <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-100/50 p-4 rounded-2xl border border-emerald-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="flex items-center space-x-3">
                      <span className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-lg font-bold shadow-sm">
                        ✓
                      </span>
                      <div>
                        <h4 className="font-extrabold text-slate-850 text-xs uppercase tracking-wider flex items-center space-x-2">
                          <span>100% Tuition Fee Clearance Gate Satisfied</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                            Eligible for Final Exams
                          </span>
                        </h4>
                        <p className="text-[11px] text-slate-600 font-medium">
                          {user?.clearance_source || (user?.is_temp_cleared ? 'Active Accounts Temporary Clearance' : (studentTuitionPaid >= 100.0 ? `Cleared via ${studentTuitionPaid}% Tuition Record` : 'Verified via CIU Cleared Students API (100% Exams Gate)'))}. You are fully cleared to sit for University Final Examinations.
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Exams Clearance Gate</span>
                      <span className="font-extrabold text-xs text-emerald-800 bg-white px-2.5 py-1 rounded-xl border border-emerald-200 shadow-2xs inline-block">
                        100% Full Clearance
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-gradient-to-r from-rose-50 via-amber-50 to-rose-100/40 p-4 rounded-2xl border border-rose-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="flex items-center space-x-3">
                      <span className="w-10 h-10 rounded-2xl bg-rose-600 text-white flex items-center justify-center text-lg font-bold shadow-sm">
                        🔒
                      </span>
                      <div>
                        <h4 className="font-extrabold text-slate-850 text-xs uppercase tracking-wider flex items-center space-x-2">
                          <span>100% Tuition Fee Clearance Required for Final Exams</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                            Fee Gate Locked
                          </span>
                        </h4>
                        <p className="text-[11px] text-slate-600 font-medium">
                          Final exams require 100% full tuition clearance via the CIU EXAMS API or active Accounts Temporary Clearance override. Students with 50% clearance via the TESTS API are permitted to take tests only.
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Final Exams Gate</span>
                      <span className="font-extrabold text-xs text-rose-800 bg-white px-2.5 py-1 rounded-xl border border-rose-200 shadow-2xs inline-block">
                        100% Required
                      </span>
                    </div>
                  </div>
                )}

                {(() => {
                  const studentFacCode = user?.faculty_code;
                  const studentExams = exams.filter(e => {
                    if (!studentFacCode) return true;
                    const fCode = e.faculty_code || (courses.find(c => c.id === e.course)?.faculty_code);
                    return !fCode || fCode === studentFacCode;
                  });
                  const studentTotalPages = Math.max(1, Math.ceil(studentExams.length / EXAMS_PER_PAGE));
                  const studentSafePage = Math.min(examCatalogPage, studentTotalPages);
                  const paginatedStudentExams = studentExams.slice((studentSafePage - 1) * EXAMS_PER_PAGE, studentSafePage * EXAMS_PER_PAGE);

                  return (
                    <>
                      {/* List Controls Summary */}
                      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                        <div className="flex items-center space-x-2">
                          <span className="font-extrabold text-slate-800 uppercase tracking-wider">
                            Scheduled Examination Papers
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            {studentExams.length} Exams
                          </span>
                        </div>
                        <span className="text-slate-500 text-[11px]">
                          Official final examination papers for your enrolled program and units.
                        </span>
                      </div>

                      {/* High-Density Student Exams Table */}
                      {loading ? (
                        <TableSkeleton rows={6} cols={8} />
                      ) : studentExams.length === 0 ? (
                        <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                          <span className="text-3xl block">📋</span>
                          <p className="text-slate-700 font-bold text-sm">No examination papers scheduled</p>
                          <p className="text-slate-500 text-xs">No active examination papers scheduled for {user?.faculty_name || (user?.assigned_courses?.length ? 'your enrolled courses' : 'your profile')}.</p>
                        </div>
                      ) : (
                        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                          <div className="overflow-x-auto custom-scrollbar">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead>
                                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                                  <th className="px-4 py-3">Exam Name & Type</th>
                                  <th className="px-3 py-3">Course Unit</th>
                                  <th className="px-3 py-3 text-center">Semester & Year</th>
                                  <th className="px-3 py-3">Schedule (EAT)</th>
                                  <th className="px-3 py-3 text-center">Duration</th>
                                  <th className="px-3 py-3 text-center">Questions</th>
                                  <th className="px-3 py-3 text-center">Approval & Status</th>
                                  <th className="px-4 py-3 text-center">Actions</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 text-slate-700">
                                {paginatedStudentExams.map((examItem) => {
                                  const myAttempt = attempts.find(a => a.exam === examItem.id);
                                  const isExpanded = expandedExamIds.includes(examItem.id);
                                  const isApproved = Boolean(examItem.is_approved_by_dean);
                                  const studentTuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
                                  const isExamCleared = (studentTuitionPaid >= 100.0) || Boolean(user?.is_exam_cleared) || Boolean(user?.is_temp_cleared && (user?.temp_clearance_info?.clearance_type === 'both' || user?.temp_clearance_info?.clearance_type === 'exams' || !user?.temp_clearance_info));

                                  return (
                                    <Fragment key={examItem.id}>
                                      <tr
                                        className={`transition-all ${
                                          isExpanded
                                            ? 'bg-emerald-50/30 border-l-4 border-l-brand-light'
                                            : 'hover:bg-slate-50'
                                        }`}
                                      >
                                        <td className="px-4 py-3">
                                          <div className="space-y-0.5">
                                            <div className="flex items-center space-x-1.5">
                                              <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                                                {examItem.exam_type ? examItem.exam_type.replace('_', ' ') : 'Final'}
                                              </span>
                                              {examItem.is_special && (
                                                <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300">
                                                  ⭐ SPECIAL
                                                </span>
                                              )}
                                              <span className="font-extrabold text-slate-900 leading-tight block">
                                                {examItem.title}
                                              </span>
                                            </div>
                                            <span className="text-[11px] text-slate-500 block">
                                              Lecturer: <strong className="text-slate-700">{examItem.lecturer_name || 'Assigned Lecturer'}</strong>
                                            </span>
                                          </div>
                                        </td>
                                        <td className="px-3 py-3">
                                          {examItem.course_unit_name ? (
                                            <div className="space-y-0.5">
                                              <span className="font-mono font-black text-xs text-brand-dark block">
                                                [{examItem.course_unit_code || examItem.course_code}]
                                              </span>
                                              <span className="text-xs font-bold text-slate-800 block leading-tight">
                                                {examItem.course_unit_name}
                                              </span>
                                              <span className="text-[10.5px] text-slate-500 block truncate max-w-[170px]">
                                                Prog: [{examItem.course_code}] {examItem.course_name}
                                              </span>
                                            </div>
                                          ) : (
                                            <div className="space-y-0.5">
                                              <span className="font-mono font-bold text-brand-dark block">
                                                [{examItem.course_code}]
                                              </span>
                                              <span className="text-xs font-semibold text-slate-800 block truncate max-w-[170px]">
                                                {examItem.course_name}
                                              </span>
                                              <span className="text-[10px] text-slate-400 italic block">Faculty: {examItem.faculty_code || 'General'}</span>
                                            </div>
                                          )}
                                        </td>
                                        <td className="px-3 py-3 text-center">
                                          <div className="flex flex-col items-center gap-1">
                                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-blue-50 text-blue-800 border border-blue-200 block whitespace-nowrap">
                                              {examItem.semester === 1 ? 'Semester 1' : examItem.semester === 2 ? 'Semester 2' : (examItem.course_unit_semester === 1 ? 'Semester 1' : examItem.course_unit_semester === 2 ? 'Semester 2' : 'All Semesters')}
                                            </span>
                                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 block whitespace-nowrap">
                                              {examItem.year_of_study ? `Year ${examItem.year_of_study}` : (examItem.course_unit_year ? `Year ${examItem.course_unit_year}` : 'All Years')}
                                            </span>
                                            {examItem.academic_year && examItem.academic_year !== 'All' && (
                                              <span className="text-[9.5px] text-slate-500 font-semibold">
                                                {examItem.academic_year}
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-3 py-3 text-[11px]">
                                          <div className="space-y-1">
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-300">
                                              🟢 Start: {formatUgandanTime(examItem.scheduled_start)}
                                            </span>
                                            {examItem.due_date && (
                                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-red-50 text-red-800 border border-red-300">
                                                🔴 Stop: {formatUgandanTime(examItem.due_date)}
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-3 py-3 text-center">
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200 block">
                                            ⏱️ {examItem.duration_minutes}m
                                          </span>
                                        </td>
                                        <td className="px-3 py-3 text-center">
                                          <span className="font-bold text-slate-800 text-xs">
                                            ❓ {examItem.questions_count} Qs
                                          </span>
                                        </td>
                                        <td className="px-3 py-3 text-center">
                                          <div className="space-y-1">
                                            {isApproved ? (
                                              <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300 block">
                                                ✅ Approved
                                              </span>
                                            ) : (
                                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 block">
                                                ⏳ Pending
                                              </span>
                                            )}
                                            {myAttempt ? (
                                              myAttempt.completed_at ? (
                                                examItem.is_results_released ? (
                                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 block">
                                                    Score: {myAttempt.score}%
                                                  </span>
                                                ) : (
                                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 block">
                                                    🔒 Results Withheld
                                                  </span>
                                                )
                                              ) : (
                                                (examItem.due_date && new Date(examItem.due_date).getTime() < Date.now()) || examItem.status === 'Ended' ? (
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
                                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-200 block">
                                                Unattempted
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                          <div className="flex items-center justify-center space-x-1.5">
                                            <button
                                              type="button"
                                              onClick={() => toggleExpandExam(examItem.id)}
                                              className={`px-2 py-1 text-[10px] font-bold rounded-lg border transition-all cursor-pointer ${
                                                isExpanded
                                                  ? 'bg-brand-dark text-white border-brand-dark shadow-xs'
                                                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                              }`}
                                              title="Expand preview"
                                            >
                                              <span>{isExpanded ? '▲ Hide' : '🔍 Preview'}</span>
                                            </button>

                                            {myAttempt ? (
                                              myAttempt.completed_at ? (
                                                examItem.is_results_released ? (
                                                  <button
                                                    onClick={() => setSelectedScorecardAttempt({ id: myAttempt.id, paperId: examItem.id, type: 'exam', candidateName: user?.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user?.username })}
                                                    className="px-2.5 py-1 bg-emerald-600 text-white text-[10px] font-bold rounded-lg hover:bg-emerald-700 transition-all shadow-xs cursor-pointer"
                                                  >
                                                    Scorecard
                                                  </button>
                                                ) : (
                                                  <span className="text-[10px] text-slate-400 font-medium italic">Withheld</span>
                                                )
                                              ) : (
                                                (examItem.due_date && new Date(examItem.due_date).getTime() < Date.now()) || examItem.status === 'Ended' ? (
                                                  examItem.is_results_released ? (
                                                    <button
                                                      onClick={() => setSelectedScorecardAttempt({ id: myAttempt.id, paperId: examItem.id, type: 'exam', candidateName: user?.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user?.username })}
                                                      className="px-2.5 py-1 bg-emerald-600 text-white text-[10px] font-bold rounded-lg hover:bg-emerald-700 transition-all shadow-xs cursor-pointer"
                                                    >
                                                      Scorecard
                                                    </button>
                                                  ) : (
                                                    <span className="text-[10px] text-slate-400 font-medium italic">Withheld</span>
                                                  )
                                                ) : (
                                                  <button
                                                    onClick={() => startExam(examItem.id)}
                                                    className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold rounded-lg transition-all shadow-xs cursor-pointer"
                                                  >
                                                    Resume
                                                  </button>
                                                )
                                              )
                                            ) : (
                                              <button
                                                onClick={() => startExam(examItem.id)}
                                                disabled={!examItem.is_active || examItem.questions_count === 0}
                                                className={`px-2.5 py-1 text-white text-[10px] font-bold rounded-lg shadow-xs transition-all disabled:opacity-50 cursor-pointer ${
                                                  !isExamCleared ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-light hover:bg-brand-medium'
                                                }`}
                                                title={!isExamCleared ? '100% Tuition Clearance Required to sit for final exams' : 'Launch Examination'}
                                              >
                                                {!isExamCleared ? '🔒 100% Clearance Req.' : 'Launch'}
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
                                                    {examItem.title}
                                                  </h5>
                                                  <p className="text-slate-600 text-[11px] font-medium">
                                                    Course Unit: <strong className="text-brand-dark">[{examItem.course_unit_code || examItem.course_code}]</strong> {examItem.course_unit_name || examItem.course_name}
                                                  </p>
                                                  <p className="text-slate-500 text-[10.5px]">
                                                    Semester: {examItem.semester === 1 ? 'Semester 1' : examItem.semester === 2 ? 'Semester 2' : 'All Semesters'} · Year: {examItem.year_of_study ? `Year ${examItem.year_of_study}` : (examItem.course_unit_year ? `Year ${examItem.course_unit_year}` : 'All Years')} · Academic Year: {examItem.academic_year || 'Current'}
                                                  </p>
                                                </div>
                                                <span className="px-2.5 py-1 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                                  Tuition Gate: 100% Clearance Required (CIU EXAMS API Gate)
                                                </span>
                                              </div>
                                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs">
                                                <div>
                                                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                                                  <span className="font-bold text-slate-800">{examItem.duration_minutes} Minutes</span>
                                                </div>
                                                <div>
                                                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Questions</span>
                                                  <span className="font-bold text-slate-800">{examItem.questions_count}</span>
                                                </div>
                                                <div>
                                                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Dean Approval</span>
                                                  <span className={`font-bold ${isApproved ? 'text-emerald-700' : 'text-amber-700'}`}>
                                                    {isApproved ? 'Approved by Dean' : 'Pending Dean Approval'}
                                                  </span>
                                                </div>
                                                <div>
                                                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Fee Requirement</span>
                                                  <span className="font-bold text-emerald-700">100% CIU Cleared / Override</span>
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
                          {studentExams.length > EXAMS_PER_PAGE && (
                            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white border-t border-slate-200 text-xs">
                              <p className="text-slate-500 font-medium">
                                Showing <span className="font-bold text-slate-800">{((studentSafePage - 1) * EXAMS_PER_PAGE) + 1}</span> to{' '}
                                <span className="font-bold text-slate-800">{Math.min(studentSafePage * EXAMS_PER_PAGE, studentExams.length)}</span> of{' '}
                                <span className="font-bold text-slate-800">{studentExams.length}</span> exams
                              </p>
                              <div className="flex items-center space-x-1.5">
                                <button
                                  type="button"
                                  onClick={() => setExamCatalogPage(1)}
                                  disabled={studentSafePage <= 1}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                                >
                                  « First
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExamCatalogPage(p => Math.max(1, p - 1))}
                                  disabled={studentSafePage <= 1}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                                >
                                  ‹ Prev
                                </button>
                                <span className="px-2.5 py-1 bg-brand-light text-white font-extrabold rounded-lg">
                                  Page {studentSafePage} of {studentTotalPages}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setExamCatalogPage(p => Math.min(studentTotalPages, p + 1))}
                                  disabled={studentSafePage >= studentTotalPages}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                                >
                                  Next ›
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExamCatalogPage(studentTotalPages)}
                                  disabled={studentSafePage >= studentTotalPages}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                                >
                                  Last »
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            ) : (
              /* STAFF HIGH-DENSITY LIST EXAMS VIEW */
              <div className="space-y-4">
                
                {/* Sticky Bulk Action Bar for Exams */}
                {selectedExamIds.length > 0 && !isExecutiveReadOnly && (
                  <div className="sticky top-2 z-20 bg-gradient-to-r from-emerald-800 via-teal-800 to-emerald-900 text-white p-3.5 rounded-2xl shadow-xl border border-emerald-500/50 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
                    <div className="flex items-center space-x-3">
                      <span className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center text-sm font-bold shadow-inner">
                        🎓
                      </span>
                      <div>
                        <p className="text-xs font-black tracking-wide uppercase">
                          {selectedExamIds.length} Exam{selectedExamIds.length > 1 ? 's' : ''} Selected
                        </p>
                        <p className="text-[11px] text-emerald-100 font-medium">
                          Execute bulk operations on selected examinations.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={() => setSelectedExamIds([])}
                        className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all border border-white/20 cursor-pointer"
                      >
                        Deselect All
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkPublishExams(true)}
                        className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-black shadow-sm transition-all flex items-center space-x-1 cursor-pointer"
                      >
                        <span>🚀 Bulk Activate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkPublishExams(false)}
                        className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-black shadow-sm transition-all flex items-center space-x-1 cursor-pointer"
                      >
                        <span>📁 Bulk Deactivate</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkDeleteExams}
                        className="px-4 py-1.5 bg-white text-red-700 hover:bg-red-50 rounded-xl text-xs font-black shadow-md hover:shadow transition-all flex items-center space-x-1.5 cursor-pointer"
                      >
                        <span>🗑️ Delete Selected ({selectedExamIds.length})</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* List Controls Summary */}
                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center space-x-2">
                    <span className="font-extrabold text-slate-800 uppercase tracking-wider">
                      Examinations Directory
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                      {examsFiltered.length} Exams
                    </span>
                  </div>
                  <div className="flex items-center space-x-2">
                    {!isExecutiveReadOnly && examsFiltered.length > 0 && (
                      <button
                        type="button"
                        onClick={handleToggleSelectAllExams}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all border border-slate-200 cursor-pointer"
                      >
                        {selectedExamIds.length >= examsFiltered.length && examsFiltered.length > 0
                          ? '✕ Deselect All'
                          : `☑️ Select All (${examsFiltered.length})`}
                      </button>
                    )}
                  </div>
                </div>

                {/* High-Density Exams List Table */}
                {loading ? (
                  <TableSkeleton rows={8} cols={!isExecutiveReadOnly ? 9 : 8} />
                ) : examsFiltered.length === 0 ? (
                  <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                    <span className="text-3xl block">📋</span>
                    <p className="text-slate-700 font-bold text-sm">No examinations match your active filter criteria</p>
                    <p className="text-slate-500 text-xs">Try selecting a different faculty or course filter.</p>
                  </div>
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
                                  checked={examsFiltered.length > 0 && examsFiltered.every(e => selectedExamIds.includes(e.id))}
                                  onChange={handleToggleSelectAllExams}
                                  className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-400 cursor-pointer"
                                  title="Select / deselect all filtered exams"
                                />
                              </th>
                            )}
                            <th className="px-4 py-3">Exam Name & Type</th>
                            <th className="px-3 py-3">Course Unit</th>
                            <th className="px-3 py-3 text-center">Semester & Year</th>
                            <th className="px-3 py-3">Schedule (EAT)</th>
                            <th className="px-3 py-3 text-center">Duration</th>
                            <th className="px-3 py-3 text-center">Questions</th>
                            <th className="px-3 py-3 text-center">Status</th>
                            <th className="px-4 py-3 text-center">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedFilteredExams.map((examItem) => {
                            const isSelected = selectedExamIds.includes(examItem.id);
                            const isExpanded = expandedExamIds.includes(examItem.id);
                            const isApproved = Boolean(examItem.is_approved_by_dean);
                            const isOwnExam = !isLecturer || (examItem.lecturer === user?.id || examItem.lecturer_name === user?.username);
                            const isLockedForLecturer = isLecturer && isApproved;
                            const canManageThisExam = isAdmin || (isLecturer && isOwnExam && !isLockedForLecturer);
                            const examSubmissionsCount = allAttempts.filter(a => a.exam === examItem.id).length;

                            return (
                              <Fragment key={examItem.id}>
                                <tr
                                  className={`transition-all ${
                                    isSelected
                                      ? 'bg-emerald-50/60 hover:bg-emerald-50/80 border-l-4 border-l-brand-light'
                                      : isExpanded
                                      ? 'bg-teal-50/30 border-l-4 border-l-teal-600'
                                      : 'hover:bg-slate-50'
                                  }`}
                                >
                                  {!isExecutiveReadOnly && (
                                    <td className="px-3 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                                      <input
                                        type="checkbox"
                                        checked={isSelected}
                                        disabled={isLecturer && !canManageThisExam}
                                        onChange={() => handleToggleSelectExam(examItem.id)}
                                        className={`w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-400 ${
                                          isLecturer && !canManageThisExam ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer'
                                        }`}
                                        title={
                                          isLecturer && !canManageThisExam
                                            ? 'You can only manage exams that you created'
                                            : `Select ${examItem.title}`
                                        }
                                      />
                                    </td>
                                  )}
                                  <td className="px-4 py-3">
                                    <div className="space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                                          {examItem.exam_type ? examItem.exam_type.replace('_', ' ') : 'Final'}
                                        </span>
                                        {examItem.is_special && (
                                          <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1 shadow-xs" title={`Special Assessment restricted to ${examItem.special_students?.length || 0} designated student(s)`}>
                                            ⭐ SPECIAL ({examItem.special_students?.length || 0})
                                          </span>
                                        )}
                                        <span className="font-extrabold text-slate-900 leading-tight block">
                                          {examItem.title}
                                        </span>
                                      </div>
                                      <span className="text-[11px] text-slate-500 block">
                                        Lecturer: <strong className="text-slate-700">{examItem.lecturer_name || 'Unassigned'}</strong>
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-3">
                                    {examItem.course_unit_name ? (
                                      <div className="space-y-0.5">
                                        <span className="font-mono font-black text-xs text-brand-dark block">
                                          [{examItem.course_unit_code || examItem.course_code}]
                                        </span>
                                        <span className="text-xs font-bold text-slate-800 block leading-tight">
                                          {examItem.course_unit_name}
                                        </span>
                                        <span className="text-[10.5px] text-slate-500 block truncate max-w-[170px]">
                                          Prog: [{examItem.course_code}] {examItem.course_name}
                                        </span>
                                      </div>
                                    ) : (
                                      <div className="space-y-0.5">
                                        <span className="font-mono font-bold text-brand-dark block">
                                          [{examItem.course_code}]
                                        </span>
                                        <span className="text-xs font-semibold text-slate-800 block truncate max-w-[170px]">
                                          {examItem.course_name}
                                        </span>
                                        <span className="text-[10px] text-slate-400 italic block">Faculty: {examItem.faculty_code || 'General'}</span>
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <div className="flex flex-col items-center gap-1">
                                      <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-blue-50 text-blue-800 border border-blue-200 block whitespace-nowrap">
                                        {examItem.semester === 1 ? 'Semester 1' : examItem.semester === 2 ? 'Semester 2' : (examItem.course_unit_semester === 1 ? 'Semester 1' : examItem.course_unit_semester === 2 ? 'Semester 2' : 'All Semesters')}
                                      </span>
                                      <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 block whitespace-nowrap">
                                        {examItem.year_of_study ? `Year ${examItem.year_of_study}` : (examItem.course_unit_year ? `Year ${examItem.course_unit_year}` : 'All Years')}
                                      </span>
                                      {examItem.academic_year && examItem.academic_year !== 'All' && (
                                        <span className="text-[9.5px] text-slate-500 font-semibold">
                                          {examItem.academic_year}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="px-3 py-3 text-[11px]">
                                    <div className="space-y-1">
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-300">
                                        🟢 Start: {formatUgandanTime(examItem.scheduled_start)}
                                      </span>
                                      {examItem.due_date && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-red-50 text-red-800 border border-red-300">
                                          🔴 Stop: {formatUgandanTime(examItem.due_date)}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200 block">
                                      ⏱️ {examItem.duration_minutes}m
                                    </span>
                                    {isLockedForLecturer && (
                                      <span className="text-[9px] text-red-600 font-bold block mt-0.5">
                                        🔒 Dean Locked
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <button
                                      type="button"
                                      onClick={() => handleSelectExamForQuestions(examItem)}
                                      className="px-2 py-1 bg-white hover:bg-emerald-50 text-slate-800 border border-emerald-200 font-bold rounded-lg text-[10px] transition-all inline-flex items-center space-x-1 cursor-pointer"
                                      title="Manage exam questions"
                                    >
                                      <span>❓ {examItem.questions_count} Qs</span>
                                    </button>
                                  </td>
                                  <td className="px-3 py-3 text-center">
                                    <div className="space-y-1">
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-black border block ${
                                        (examItem.status === 'In Progress' || (!examItem.status && (!examItem.due_date || new Date(examItem.due_date) > new Date())))
                                          ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                          : examItem.status === 'Scheduled'
                                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                                          : 'bg-red-100 text-red-900 border-red-300'
                                      }`}>
                                        {examItem.status || 'Active'}
                                      </span>
                                      {isApproved ? (
                                        <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300 block">
                                          ✅ Approved
                                        </span>
                                      ) : (
                                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 block">
                                          ⏳ Pending
                                        </span>
                                      )}
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border block ${examItem.is_results_released ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-200 text-slate-600 border-slate-300'}`}>
                                        {examItem.is_results_released ? 'RELEASED' : 'WITHHELD'}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 text-center">
                                    <div className="flex items-center justify-center space-x-1">
                                      <button
                                        type="button"
                                        onClick={() => openLiveStudentsModal(examItem)}
                                        className="px-2 py-1 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-300 text-[10px] font-bold rounded-lg transition-all cursor-pointer flex items-center space-x-1"
                                        title="View attempting candidates live status (Started, Pending, Submitted)"
                                      >
                                        <span>👥 Candidates</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleExpandExam(examItem.id)}
                                        className={`px-2 py-1 text-[10px] font-bold rounded-lg border transition-all cursor-pointer ${
                                          isExpanded
                                            ? 'bg-brand-dark text-white border-brand-dark shadow-xs'
                                            : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                        }`}
                                        title="Expand details and preview drawer"
                                      >
                                        <span>{isExpanded ? '▲ Hide' : '🔍 Preview'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handlePreviewExamScorecard(examItem)}
                                        className="px-2 py-1 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-[10px] font-bold rounded-lg transition-all cursor-pointer"
                                        title="Preview exam paper and scorecard layout"
                                      >
                                        👁️
                                      </button>
                                      {!isExecutiveReadOnly && (
                                        <>
                                          {canManageThisExam && (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => handleToggleExamPublish(examItem)}
                                                className={`px-2 py-1 text-[10px] font-bold rounded-lg transition-all cursor-pointer ${
                                                  examItem.is_active || examItem.is_published
                                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                                    : 'bg-brand-light text-white'
                                                }`}
                                                title="Toggle exam publish status"
                                              >
                                                {examItem.is_active || examItem.is_published ? 'Unpub' : 'Pub'}
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleOpenEditExamModal(examItem)}
                                                className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-lg transition-all border border-emerald-200 cursor-pointer"
                                                title="Edit exam details"
                                              >
                                                ✏️
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteExam(examItem)}
                                                className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold rounded-lg transition-all border border-red-200 cursor-pointer"
                                                title="Delete exam paper"
                                              >
                                                🗑️
                                              </button>
                                            </>
                                          )}
                                          {isRegistrarOrStaff && (
                                            <button
                                              type="button"
                                              onClick={() => handleReleaseExamResults(examItem.id)}
                                              className={`px-2 py-1 text-[10px] font-bold rounded-lg transition-all cursor-pointer ${
                                                examItem.is_results_released
                                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                                  : 'bg-brand-light text-white'
                                              }`}
                                              title={examItem.is_results_released ? 'Withhold exam results' : 'Release exam results to students'}
                                            >
                                              {examItem.is_results_released ? '🔒' : '📢'}
                                            </button>
                                          )}
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadExamTxt(examItem)}
                                        className="px-1.5 py-1 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10px] font-bold rounded-lg transition-all cursor-pointer flex items-center space-x-0.5"
                                        title="Download Exam Question Paper (.txt format)"
                                      >
                                        <span>📄 TXT</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => downloadResultsCSV(examItem.id)}
                                        className="p-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold rounded-lg cursor-pointer"
                                        title="Export Results CSV"
                                      >
                                        📊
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
                                              <span>{examItem.title}</span>
                                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                                                {examItem.questions_count} Questions · {examSubmissionsCount} Submissions
                                              </span>
                                            </h5>
                                            <p className="text-slate-600 text-[11px] font-semibold">
                                              Course Unit: <strong className="text-brand-dark">[{examItem.course_unit_code || examItem.course_code}]</strong> {examItem.course_unit_name || examItem.course_name}
                                            </p>
                                            <p className="text-slate-500 text-[10.5px]">
                                              Semester: {examItem.semester === 1 ? 'Semester 1' : examItem.semester === 2 ? 'Semester 2' : 'All Semesters'} · Year: {examItem.year_of_study ? `Year ${examItem.year_of_study}` : (examItem.course_unit_year ? `Year ${examItem.course_unit_year}` : 'All Years')} · Academic Year: {examItem.academic_year || 'Current'} · Faculty: {examItem.faculty_code || 'N/A'}
                                            </p>
                                          </div>
                                          <div className="flex items-center space-x-1.5 shrink-0">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setSelectedExamFilter(String(examItem.id));
                                                setActiveTab('submissions');
                                              }}
                                              className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold rounded-xl text-xs transition-all cursor-pointer"
                                            >
                                              📊 View Submissions ({examSubmissionsCount})
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => downloadResultsCSV(examItem.id)}
                                              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 font-bold rounded-xl text-xs transition-all cursor-pointer"
                                            >
                                              📥 Export CSV
                                            </button>
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs">
                                          <div>
                                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Examination Type</span>
                                            <span className="font-bold text-slate-800">Final University Exam</span>
                                          </div>
                                          <div>
                                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Dean Approval</span>
                                            <span className={`font-bold ${isApproved ? 'text-emerald-700' : 'text-amber-700'}`}>
                                              {isApproved ? 'Approved & Locked' : 'Pending Review'}
                                            </span>
                                          </div>
                                          <div>
                                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Tuition Fee Gate</span>
                                            <span className="font-bold text-emerald-700">100% Cleared (CIU EXAMS API)</span>
                                          </div>
                                          <div>
                                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                                            <span className="font-bold text-slate-800">{examItem.duration_minutes} Minutes</span>
                                          </div>
                                        </div>

                                        <div className="bg-emerald-50/60 p-2.5 rounded-xl border border-emerald-200 text-[11px] text-emerald-900 flex items-center justify-between">
                                          <span>
                                            🔒 <strong>Fee Clearance Policy:</strong> Students must have 100% tuition clearance via the CIU EXAMS API or active Accounts Temporary Clearance to launch this exam.
                                          </span>
                                          <div className="flex items-center gap-1.5 shrink-0 ml-2">
                                            <button
                                              type="button"
                                              onClick={() => handleDownloadExamTxt(examItem)}
                                              className="px-2.5 py-1 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold rounded-lg text-[10px] transition-all flex items-center gap-1 cursor-pointer"
                                            >
                                              📄 Download TXT Paper
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handlePreviewExamScorecard(examItem)}
                                              className="px-2.5 py-1 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-lg text-[10px] transition-all cursor-pointer"
                                            >
                                              View Layout
                                            </button>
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
                    {examsFiltered.length > EXAMS_PER_PAGE && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white border-t border-slate-200 text-xs">
                        <p className="text-slate-500 font-medium">
                          Showing <span className="font-bold text-slate-800">{((safeExamPage - 1) * EXAMS_PER_PAGE) + 1}</span> to{' '}
                          <span className="font-bold text-slate-800">{Math.min(safeExamPage * EXAMS_PER_PAGE, examsFiltered.length)}</span> of{' '}
                          <span className="font-bold text-slate-800">{examsFiltered.length}</span> exams
                        </p>
                        <div className="flex items-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => setExamCatalogPage(1)}
                            disabled={safeExamPage <= 1}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                          >
                            « First
                          </button>
                          <button
                            type="button"
                            onClick={() => setExamCatalogPage(p => Math.max(1, p - 1))}
                            disabled={safeExamPage <= 1}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                          >
                            ‹ Prev
                          </button>
                          <span className="px-2.5 py-1 bg-brand-light text-white font-extrabold rounded-lg">
                            Page {safeExamPage} of {totalExamPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExamCatalogPage(p => Math.min(totalExamPages, p + 1))}
                            disabled={safeExamPage >= totalExamPages}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                          >
                            Next ›
                          </button>
                          <button
                            type="button"
                            onClick={() => setExamCatalogPage(totalExamPages)}
                            disabled={safeExamPage >= totalExamPages}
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

          {/* Right Column Form: Create Exam / Question Editor */}
          <div className="space-y-6">
            
            {canBuildExam && !isExecutiveReadOnly && (
              <div className="green-card rounded-2xl p-6 space-y-4">
                <div className="border-b border-emerald-100 pb-2">
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Draft New Examination</h3>
                </div>
                <form onSubmit={handleCreateExam} className="space-y-3">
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
                    <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Target Course Program(s) *</label>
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
                    <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Target Year(s) of Study (1-4)</label>
                    <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-2 border border-slate-200 rounded-lg text-xs font-bold text-slate-800">
                      {[1, 2, 3, 4].map((yr) => (
                        <label key={yr} className="flex items-center space-x-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={targetYears.includes(yr)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setTargetYears(prev => [...prev, yr]);
                                setExamYearOfStudy(yr);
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
                          onClick={() => { setTargetYears([1, 2, 3, 4]); setExamYearOfStudy(0); }}
                          className="text-[10px] text-brand-medium hover:underline font-extrabold"
                        >
                          Select All Years
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Exam Title *</label>
                    <input
                      type="text"
                      value={examTitle}
                      onChange={(e) => setExamTitle(e.target.value)}
                      placeholder="e.g. End of Semester Final Examination 2026"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Duration (Minutes)</label>
                    <input
                      type="number"
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Target Semester</label>
                      <select
                        value={examSemester}
                        onChange={(e) => setExamSemester(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                      >
                        <option value="0">All Semesters (0)</option>
                        <option value="1">Semester 1</option>
                        <option value="2">Semester 2</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Academic Year</label>
                      <input
                        type="text"
                        placeholder="e.g. 2026/2027"
                        value={examAcademicYear}
                        onChange={(e) => setExamAcademicYear(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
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
                          min={getUgandanNowDatetimeLocal()}
                          value={scheduledStart}
                          onChange={(e) => setScheduledStart(e.target.value)}
                          className="w-full px-2 py-1.5 bg-white border border-emerald-300 rounded text-xs font-bold text-emerald-950 focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="p-2 rounded-xl border-2 border-red-400 bg-red-50/30">
                        <label className="block text-[10px] text-red-800 font-extrabold mb-1 flex items-center space-x-1">
                          <span>🔴</span>
                          <span>Stop Date & Time (EAT)</span>
                        </label>
                        <input
                          type="datetime-local"
                          min={scheduledStart || getUgandanNowDatetimeLocal()}
                          value={dueDate}
                          onChange={(e) => setDueDate(e.target.value)}
                          className="w-full px-2 py-1.5 bg-white border border-red-300 rounded text-xs font-bold text-red-950 focus:ring-1 focus:ring-red-500"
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

                  {/* Special Exam Configuration */}
                  <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl space-y-2.5">
                    <label className="flex items-center space-x-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isSpecialExam}
                        onChange={(e) => setIsSpecialExam(e.target.checked)}
                        className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                      />
                      <div className="text-xs">
                        <span className="font-extrabold text-amber-950 flex items-center gap-1.5">
                          <span>⭐ Special Examination (Designated Students Only)</span>
                        </span>
                        <p className="text-[10px] text-amber-800">
                          Restrict this exam paper specifically to designated enrolled students in this course unit (e.g. retakes, makeup tests).
                        </p>
                      </div>
                    </label>

                    {isSpecialExam && (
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
                                    <span className="text-[9px] font-mono text-slate-400 shrink-0">
                                      {specialStudentIds.includes(student.id) ? '✓ Designated' : ''}
                                    </span>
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
                    className="w-full py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-extrabold uppercase tracking-wide rounded-xl shadow-md transition-all flex items-center justify-center space-x-2"
                  >
                    <span>💾 Save Exam Paper & Build Questions</span>
                  </button>
                </form>
              </div>
            )}

            {/* Question Bank Viewer & Scorecard Question Paper Preview */}
            {selectedExam && (
              <div className="green-card rounded-2xl p-6 space-y-4 animate-slide-up">
                <div className="flex justify-between items-center border-b border-emerald-100 pb-2">
                  <h3 className="text-xs font-bold text-slate-800 uppercase flex items-center space-x-2">
                    <span>📋 Exam Question Paper Scorecard Preview ({selectedExam.title})</span>
                  </h3>
                  <div className="flex items-center space-x-2">
                    {!isExecutiveReadOnly && (
                      <>
                        <button
                          onClick={() => handleOpenEditExamModal(selectedExam)}
                          className="px-2.5 py-1 bg-brand-light text-white hover:bg-brand-medium text-xs font-bold rounded-lg shadow-sm transition-all"
                          title="Save and edit exam dates, duration, title"
                        >
                          💾 Save Details
                        </button>
                        {(!isLecturer || !selectedExam.is_approved_by_dean) && (
                          <button
                            onClick={() => {
                              setExamTxtMode('append');
                              setShowExamTxtModal(true);
                            }}
                            className="px-2.5 py-1 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center space-x-1"
                            title="Import questions from .txt Aiken file into this exam paper"
                          >
                            <span>📄 Import .TXT</span>
                          </button>
                        )}
                      </>
                    )}
                    <button onClick={() => setSelectedExam(null)} className="text-xs text-slate-400 hover:text-slate-600 font-bold">✕ Close</button>
                  </div>
                </div>

                {isLecturer && selectedExam.is_approved_by_dean && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 font-bold text-center">
                    🔒 Approved by Dean: Question Bank Locked for Editing
                  </div>
                )}

                <div className="space-y-3 max-h-72 overflow-y-auto custom-scrollbar">
                  {questions.length === 0 ? (
                    <p className="text-slate-400 text-xs py-4 text-center">No questions in this paper yet.</p>
                  ) : (
                    questions.map((q, idx) => (
                      <div key={q.id} className="p-3.5 bg-white rounded-xl border border-emerald-200/80 shadow-sm text-xs space-y-2">
                        <div className="flex justify-between items-start border-b border-slate-100 pb-1.5">
                          <span className="font-bold text-slate-850">Q{idx + 1}: {q.question_text}</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                          <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_option === 'A' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                            <span><strong className="text-slate-900 mr-1.5">A:</strong> {q.option_a}</span>
                            {q.correct_option === 'A' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                          </div>
                          <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_option === 'B' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                            <span><strong className="text-slate-900 mr-1.5">B:</strong> {q.option_b}</span>
                            {q.correct_option === 'B' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                          </div>
                          <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_option === 'C' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                            <span><strong className="text-slate-900 mr-1.5">C:</strong> {q.option_c}</span>
                            {q.correct_option === 'C' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                          </div>
                          <div className={`p-2 rounded-xl border flex items-center justify-between ${q.correct_option === 'D' ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                            <span><strong className="text-slate-900 mr-1.5">D:</strong> {q.option_d}</span>
                            {q.correct_option === 'D' && <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-100 px-1.5 py-0.5 rounded">✓ Correct</span>}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {isLecturer && !isExecutiveReadOnly && !selectedExam.is_approved_by_dean && (
                  <form onSubmit={handleAddQuestion} className="space-y-2 pt-2 border-t border-slate-100 text-xs">
                    <textarea
                      rows={2}
                      value={qText}
                      onChange={(e) => setQText(e.target.value)}
                      placeholder="Type question prompt..."
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                      required
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input type="text" placeholder="Option A" value={optA} onChange={(e) => setOptA(e.target.value)} className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs" required />
                      <input type="text" placeholder="Option B" value={optB} onChange={(e) => setOptB(e.target.value)} className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs" required />
                      <input type="text" placeholder="Option C" value={optC} onChange={(e) => setOptC(e.target.value)} className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs" required />
                      <input type="text" placeholder="Option D" value={optD} onChange={(e) => setOptD(e.target.value)} className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs" required />
                    </div>
                    <div className="flex items-center space-x-2">
                      <label className="text-[10px] font-bold uppercase text-slate-700">Correct Key:</label>
                      <select value={correctOpt} onChange={(e) => setCorrectOpt(e.target.value)} className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs">
                        <option value="A">Option A</option><option value="B">Option B</option><option value="C">Option C</option><option value="D">Option D</option>
                      </select>
                    </div>
                    <button type="submit" disabled={submitting} className="w-full py-1.5 bg-brand-light text-white text-xs font-bold rounded-lg shadow-sm">
                      Add Exam Question
                    </button>
                  </form>
                )}
              </div>
            )}

          </div>

        </div>
      )}

      {/* TAB 2: EXAM TIMETABLE (Academic Registrar) */}
      {activeTab === 'timetables' && (
        <div className="space-y-6">
          <div className="green-card p-4 rounded-2xl flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-850 text-sm">Official Academic Registrar Examination Timetables</h3>
              <p className="text-slate-500 text-xs">Scheduled dates, exam venues, and assigned chief invigilators.</p>
            </div>
            {isRegistrarOrStaff && !isExecutiveReadOnly && (
              <button
                onClick={() => setShowTimetableModal(true)}
                className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all"
              >
                + Publish Exam Timetable Slot
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {examTimetables.map((tt) => (
              <div key={tt.id} className="green-card rounded-2xl p-6 flex flex-col justify-between space-y-3">
                <div className="space-y-2">
                  <div className="flex justify-between items-start">
                    <span className="px-2.5 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-50 text-emerald-800 border border-emerald-200">
                      {tt.exam_date}
                    </span>
                    <span className="text-[10px] text-slate-400 font-bold">{tt.faculty_code}</span>
                  </div>

                  <h4 className="font-bold text-slate-850 text-base leading-tight">{tt.title}</h4>
                  <p className="text-xs text-slate-500">Course Program: <span className="font-bold text-slate-800">[{tt.course_code}] {tt.course_name}</span></p>

                  <div className="pt-2 text-xs space-y-1 bg-slate-50 p-3 rounded-xl border border-slate-100 font-medium">
                    <p>⏰ Time: <strong className="text-slate-800">{tt.start_time} - {tt.end_time}</strong></p>
                    <p>📍 Exam Hall / Venue: <strong className="text-slate-800">{tt.venue}</strong></p>
                    <p>👨‍🏫 Chief Invigilator: <strong className="text-slate-800">{tt.invigilator_name || 'Assigned Invigilator'}</strong></p>
                  </div>
                </div>

                {isRegistrarOrStaff && !isExecutiveReadOnly && (
                  <div className="pt-3 border-t border-slate-100 flex justify-end">
                    <button
                      onClick={() => handleDeleteExamTimetable(tt.id)}
                      className="px-2.5 py-1 text-red-600 bg-red-50 hover:bg-red-100 text-[10px] font-bold rounded-lg"
                    >
                      Remove Slot
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: EXAM SUBMISSIONS (Staff) */}
      {isStaff && activeTab === 'submissions' && (
        <div className="space-y-6 animate-fade-in">
          
          {/* Active Filter Alert Banner */}
          {selectedExamFilter !== 'All' && (() => {
            const currentFilteredExam = exams.find(e => String(e.id) === String(selectedExamFilter));
            return (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-emerald-950">
                  <span>📌 Filtered Exam Submissions:</span>
                  <span className="bg-emerald-700 text-white px-2.5 py-1 rounded-lg">
                    {currentFilteredExam?.title || `Exam #${selectedExamFilter}`}
                  </span>
                  {currentFilteredExam?.results_released ? (
                    <span className="bg-blue-100 text-blue-800 border border-blue-300 px-2 py-0.5 rounded text-[11px] font-black">
                      📢 Results Released to Students
                    </span>
                  ) : (
                    <span className="bg-slate-100 text-slate-700 border border-slate-300 px-2 py-0.5 rounded text-[11px] font-bold">
                      🔒 Results Withheld
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
                  <button
                    onClick={() => downloadResultsCSV(selectedExamFilter)}
                    className="inline-flex items-center gap-1.5 text-xs text-brand-dark hover:text-white font-bold bg-white hover:bg-brand-medium px-3 py-1.5 rounded-xl border border-brand-medium/30 shadow-sm transition-all cursor-pointer"
                    title="Export class results to CSV spreadsheet"
                  >
                    <span>📥</span>
                    <span>Download Class Results (CSV)</span>
                  </button>
                  <button
                    onClick={() => handleReleaseExamResults(selectedExamFilter)}
                    className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl border shadow-sm transition-all cursor-pointer ${
                      currentFilteredExam?.results_released
                        ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                        : 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
                    }`}
                  >
                    <span>{currentFilteredExam?.results_released ? '🔒' : '📢'}</span>
                    <span>{currentFilteredExam?.results_released ? 'Withhold Results' : 'Release Results to Students'}</span>
                  </button>
                  <button
                    onClick={() => setSelectedExamFilter('All')}
                    className="text-xs text-slate-600 hover:text-slate-900 font-bold bg-white px-3 py-1.5 rounded-xl border border-slate-300 shadow-sm transition-all cursor-pointer"
                  >
                    ✕ Clear Filter
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Summary Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Exam Submissions</span>
              <span className="text-2xl font-black text-slate-850 mt-1 block">{examSubTotalCount}</span>
            </div>
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Passed Examinations</span>
              <span className="text-2xl font-black text-emerald-700 mt-1 block">{examSubPassedCount}</span>
            </div>
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Pass Rate Percentage</span>
              <span className="text-2xl font-black text-brand-dark mt-1 block">{examSubPassRate}%</span>
            </div>
            <div className="green-card rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Class Average Score</span>
              <span className="text-2xl font-black text-purple-700 mt-1 block">{examSubAvgScore}%</span>
            </div>
          </div>

          {/* Filter Toolbar & Data Table */}
          <div className="green-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-emerald-100 pb-3">
              <h3 className="text-sm font-extrabold text-slate-850 uppercase tracking-wider">
                Student Examination Attempts Audit ({filteredExamSubmissions.length})
              </h3>
              
              {(selectedExamFilter !== 'All' || selectedExamCourseSubFilter !== 'All' || selectedSubStatusFilter !== 'All' || examSubmissionSearch) && (
                <button
                  onClick={() => {
                    setSelectedExamFilter('All');
                    setSelectedExamCourseSubFilter('All');
                    setSelectedSubStatusFilter('All');
                    setExamSubmissionSearch('');
                  }}
                  className="text-xs font-bold text-red-600 hover:text-red-700 bg-red-50 border border-red-200 px-3 py-1 rounded-lg transition-all"
                >
                  ✕ Reset All Filters
                </button>
              )}
            </div>

            {/* Filter Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Filter by Examination</label>
                <select
                  value={selectedExamFilter}
                  onChange={(e) => setSelectedExamFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Examination Papers ({exams.length})</option>
                  {exams.map(e => (
                    <option key={e.id} value={e.id}>[{e.course_code}] {e.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Filter by Course Program</label>
                <select
                  value={selectedExamCourseSubFilter}
                  onChange={(e) => setSelectedExamCourseSubFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Course Programs ({assignedCourses.length})</option>
                  {assignedCourses.map(c => (
                    <option key={c.id} value={c.code}>[{c.code}] {c.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Grade Status</label>
                <select
                  value={selectedSubStatusFilter}
                  onChange={(e) => setSelectedSubStatusFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-bold rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Statuses (Passed & Failed)</option>
                  <option value="passed">Passed Exams Only</option>
                  <option value="failed">Failed Exams Only</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Search Student / Exam</label>
                <input
                  type="text"
                  placeholder="Student name, reg no, or exam..."
                  value={examSubmissionSearch}
                  onChange={(e) => setExamSubmissionSearch(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 font-medium rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-brand-light"
                />
              </div>
            </div>

            {filteredExamSubmissions.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs font-semibold bg-slate-50 rounded-xl border border-dashed border-slate-200">
                No student examination submissions match your active filter criteria.
              </div>
            ) : (
              (() => {
                const totalExamSubPages = Math.max(1, Math.ceil(filteredExamSubmissions.length / examSubPageSize));
                const safeExamSubPage = Math.min(Math.max(1, examSubPage), totalExamSubPages);
                const paginatedExamSubmissions = filteredExamSubmissions.slice((safeExamSubPage - 1) * examSubPageSize, safeExamSubPage * examSubPageSize);

                return (
                  <>
                    <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold text-[11px]">
                            <th className="px-4 py-3">Student Name & Reg No</th>
                            <th className="px-4 py-3">Exam Paper Title</th>
                            <th className="px-3 py-3 text-center">Score %</th>
                            <th className="px-3 py-3 text-center">Status</th>
                            <th className="px-3 py-3 text-center">Grading</th>
                            <th className="px-3 py-3">Student Started (EAT)</th>
                            <th className="px-3 py-3">Submitted At (EAT)</th>
                            <th className="px-3 py-3 text-center">Submission Type</th>
                            <th className="px-3 py-3 text-center">Proctoring Logs</th>
                            <th className="px-4 py-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedExamSubmissions.map((att) => {
                            const isPassed = (att.score || 0) >= 50.0;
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
                                  <p className="font-bold text-slate-800">{att.exam_title}</p>
                                  <span className="text-[10px] font-bold text-brand-medium">Course: {att.exam_course_code}</span>
                                </td>
                                <td className="px-3 py-3 text-center font-black text-sm text-slate-850">
                                  {att.score !== null && att.score !== undefined ? `${att.score}%` : 'N/A'}
                                </td>
                                <td className="px-3 py-3 text-center">
                                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${isPassed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                    {isPassed ? 'PASSED' : 'FAILED'}
                                  </span>
                                </td>
                                <td className="px-3 py-3 text-center whitespace-nowrap">
                                  {att.is_graded === false ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                                      <span>Needs Grading</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                                      <span>✓</span>
                                      <span>Graded</span>
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-3 text-slate-600 font-medium text-[11px] whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px]">
                                    🟢 {formatUgandanTime(att.started_at || att.start_time)}
                                  </span>
                                </td>
                                <td className="px-3 py-3 text-slate-600 font-medium text-[11px] whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px]">
                                    🔴 {att.completed_at || att.submission_time ? formatUgandanTime(att.completed_at || att.submission_time) : <span className="text-amber-600 font-bold">In Progress</span>}
                                  </span>
                                </td>
                                <td className="px-3 py-3 text-center whitespace-nowrap">
                                  {renderSubmissionTypeBadge(att.submission_type, att.auto_submitted_reason, att.completed_at)}
                                </td>
                                <td className="px-3 py-3 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${att.tab_switches_count > 0 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-600'}`}>
                                    {att.tab_switches_count > 0 ? `⚠️ ${att.tab_switches_count} Switches` : 'Clean'}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <div className="flex items-center justify-end space-x-1.5">
                                    <button
                                      onClick={() => handleOpenGradingModal(att)}
                                      className={`px-2.5 py-1.5 text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${
                                        att.is_graded === false
                                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      }`}
                                      title="Evaluate candidate's structured / essay answers"
                                    >
                                      <span>✍️</span>
                                      <span>{att.is_graded === false ? 'Grade' : 'Review'}</span>
                                    </button>
                                    <button
                                      onClick={() => setSelectedScorecardAttempt({ id: att.id, paperId: att.exam, type: 'exam', candidateName: att.student_name })}
                                      className="px-2.5 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                                      title="View candidate scorecard"
                                    >
                                      <span>📋</span>
                                      <span>Scorecard</span>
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
                        <span>Showing {(safeExamSubPage - 1) * examSubPageSize + 1} - {Math.min(safeExamSubPage * examSubPageSize, filteredExamSubmissions.length)} of {filteredExamSubmissions.length} submissions</span>
                        <select
                          value={examSubPageSize}
                          onChange={(e) => { setExamSubPageSize(Number(e.target.value)); setExamSubPage(1); }}
                          className="bg-slate-50 border border-slate-200 rounded text-xs px-2 py-1 font-bold text-slate-700"
                        >
                          <option value={10}>10 per page</option>
                          <option value={20}>20 per page</option>
                          <option value={50}>50 per page</option>
                        </select>
                      </div>

                      <div className="flex items-center space-x-1.5">
                        <button
                          onClick={() => setExamSubPage(1)}
                          disabled={safeExamSubPage <= 1}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          « First
                        </button>
                        <button
                          onClick={() => setExamSubPage(prev => Math.max(1, prev - 1))}
                          disabled={safeExamSubPage <= 1}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          ‹ Prev
                        </button>
                        <span className="px-3 py-1 font-bold text-slate-800">
                          Page {safeExamSubPage} of {totalExamSubPages}
                        </span>
                        <button
                          onClick={() => setExamSubPage(prev => Math.min(totalExamSubPages, prev + 1))}
                          disabled={safeExamSubPage >= totalExamSubPages}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold disabled:opacity-40"
                        >
                          Next ›
                        </button>
                        <button
                          onClick={() => setExamSubPage(totalExamSubPages)}
                          disabled={safeExamSubPage >= totalExamSubPages}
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

      {/* MODAL: CREATE EXAM TIMETABLE (Academic Registrar) */}
      {showTimetableModal && !isExecutiveReadOnly && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-5 shadow-2xl border border-emerald-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-850">Publish Exam Timetable Entry</h3>
              <button onClick={() => setShowTimetableModal(false)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <form onSubmit={handleCreateExamTimetable} className="space-y-4 text-xs">
              
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Faculty</label>
                <select
                  value={ttFormData.faculty}
                  onChange={(e) => setTtFormData({ ...ttFormData, faculty: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  required
                >
                  <option value="">Select Faculty...</option>
                  {faculties.map(f => (
                    <option key={f.id} value={f.id}>{f.code} - {f.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Course Program</label>
                <select
                  value={ttFormData.course}
                  onChange={(e) => setTtFormData({ ...ttFormData, course: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  required
                >
                  <option value="">Select Course...</option>
                  {courses.map(c => (
                    <option key={c.id} value={c.id}>[{c.code}] {c.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Exam Slot Title</label>
                <input
                  type="text"
                  value={ttFormData.title}
                  onChange={(e) => setTtFormData({ ...ttFormData, title: e.target.value })}
                  placeholder="e.g. Final Examination Morning Session"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  required
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Date</label>
                  <input
                    type="date"
                    value={ttFormData.exam_date}
                    onChange={(e) => setTtFormData({ ...ttFormData, exam_date: e.target.value })}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Start Time</label>
                  <input
                    type="time"
                    value={ttFormData.start_time}
                    onChange={(e) => setTtFormData({ ...ttFormData, start_time: e.target.value })}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">End Time</label>
                  <input
                    type="time"
                    value={ttFormData.end_time}
                    onChange={(e) => setTtFormData({ ...ttFormData, end_time: e.target.value })}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Venue / Hall</label>
                  <input
                    type="text"
                    value={ttFormData.venue}
                    onChange={(e) => setTtFormData({ ...ttFormData, venue: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Invigilator</label>
                  <select
                    value={ttFormData.invigilator}
                    onChange={(e) => setTtFormData({ ...ttFormData, invigilator: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="">Select Invigilator...</option>
                    {lecturers.map(l => (
                      <option key={l.id} value={l.id}>{l.first_name || l.username} {l.last_name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex space-x-2 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl"
                >
                  Publish Slot
                </button>
                <button
                  type="button"
                  onClick={() => setShowTimetableModal(false)}
                  className="px-4 py-2.5 bg-slate-100 text-slate-600 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT EXAM */}
      {editingExamModal && !isExecutiveReadOnly && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-emerald-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-850">Edit Exam Paper</h3>
              <button onClick={() => setEditingExamModal(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <form onSubmit={handleSaveEditExam} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Exam Title</label>
                <input
                  type="text"
                  value={editExamTitle}
                  onChange={(e) => setEditExamTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Duration (Minutes)</label>
                <input
                  type="number"
                  value={editExamDuration}
                  onChange={(e) => setEditExamDuration(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Target Semester</label>
                  <select
                    value={editExamSemester}
                    onChange={(e) => setEditExamSemester(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                  >
                    <option value="0">All Semesters (0)</option>
                    <option value="1">Semester 1</option>
                    <option value="2">Semester 2</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Year of Study</label>
                  <select
                    value={editExamYearOfStudy}
                    onChange={(e) => setEditExamYearOfStudy(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                  >
                    <option value="0">All Years (0)</option>
                    <option value="1">Year 1</option>
                    <option value="2">Year 2</option>
                    <option value="3">Year 3</option>
                    <option value="4">Year 4</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Academic Year</label>
                  <select
                    value={editExamAcademicYear}
                    onChange={(e) => setEditExamAcademicYear(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                  >
                    <option value="2026/2027">2026/2027</option>
                    <option value="2025/2026">2025/2026</option>
                    <option value="2024/2025">2024/2025</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded-xl border-2 border-emerald-400 bg-emerald-50/30">
                  <label className="block text-[10px] text-emerald-800 font-extrabold mb-1 flex items-center space-x-1">
                    <span>🟢</span>
                    <span>Start Date & Time (EAT)</span>
                  </label>
                  <input
                    type="datetime-local"
                    min={getUgandanNowDatetimeLocal()}
                    value={editExamScheduledStart}
                    onChange={(e) => setEditExamScheduledStart(e.target.value)}
                    className="w-full px-2 py-1.5 bg-white border border-emerald-300 rounded text-xs font-bold text-emerald-950 focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div className="p-2 rounded-xl border-2 border-red-400 bg-red-50/30">
                  <label className="block text-[10px] text-red-800 font-extrabold mb-1 flex items-center space-x-1">
                    <span>🔴</span>
                    <span>Stop Date & Time (EAT)</span>
                  </label>
                  <input
                    type="datetime-local"
                    min={editExamScheduledStart || getUgandanNowDatetimeLocal()}
                    value={editExamDueDate}
                    onChange={(e) => setEditExamDueDate(e.target.value)}
                    className="w-full px-2 py-1.5 bg-white border border-red-300 rounded text-xs font-bold text-red-950 focus:ring-1 focus:ring-red-500"
                  />
                </div>
              </div>

              {/* Edit Modal Special Exam Settings */}
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2">
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editExamIsSpecial}
                    onChange={(e) => setEditExamIsSpecial(e.target.checked)}
                    className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                  />
                  <div className="text-xs">
                    <span className="font-extrabold text-amber-950">⭐ Special Examination</span>
                    <p className="text-[10px] text-amber-800">Restrict access specifically to designated students</p>
                  </div>
                </label>

                {editExamIsSpecial && (
                  <div className="pt-2 border-t border-amber-200/60 space-y-2 animate-slide-up">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-bold text-amber-950 uppercase">
                        Authorized Students ({editExamSpecialStudents.length})
                      </label>
                      {editEnrolledStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editExamSpecialStudents.length === editEnrolledStudents.length) {
                              setEditExamSpecialStudents([]);
                            } else {
                              setEditExamSpecialStudents(editEnrolledStudents.map(s => s.id));
                            }
                          }}
                          className="text-[10px] text-amber-800 hover:text-amber-950 font-bold underline cursor-pointer"
                        >
                          {editExamSpecialStudents.length === editEnrolledStudents.length ? 'Deselect All' : 'Select All'}
                        </button>
                      )}
                    </div>

                    {loadingEditEnrolledStudents ? (
                      <div className="py-2 text-center text-xs text-amber-800">Loading enrolled students...</div>
                    ) : (
                      <>
                        <input
                          type="text"
                          placeholder="🔍 Filter student..."
                          value={editSpecialStudentSearch}
                          onChange={(e) => setEditSpecialStudentSearch(e.target.value)}
                          className="w-full px-2 py-1 bg-white border border-amber-200 rounded text-xs outline-none"
                        />
                        <div className="max-h-28 overflow-y-auto space-y-1 pr-1 custom-scrollbar bg-white rounded p-1.5 border border-amber-200/60">
                          {editEnrolledStudents
                            .filter(s => {
                              if (!editSpecialStudentSearch.trim()) return true;
                              const term = editSpecialStudentSearch.toLowerCase().trim();
                              return (s.name || '').toLowerCase().includes(term) || (s.username || '').toLowerCase().includes(term) || (s.reg_number || '').toLowerCase().includes(term);
                            })
                            .map(student => (
                              <label key={student.id} className="flex items-center space-x-2 text-[11px] p-1 rounded hover:bg-amber-50 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editExamSpecialStudents.includes(student.id)}
                                  onChange={() => {
                                    setEditExamSpecialStudents(prev =>
                                      prev.includes(student.id) ? prev.filter(id => id !== student.id) : [...prev, student.id]
                                    );
                                  }}
                                  className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                                />
                                <span className="font-medium text-slate-800">{student.name} (@{student.username}) · {student.reg_number || 'No Reg'}</span>
                              </label>
                            ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="flex space-x-2 pt-2">
                <button type="submit" disabled={submitting} className="flex-1 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-extrabold uppercase rounded-lg shadow-sm">
                  💾 Save Changes
                </button>
                <button type="button" onClick={() => setEditingExamModal(null)} className="px-4 py-2 bg-slate-100 text-slate-600 text-xs font-bold rounded-lg">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: FEE GATE ALERT */}
      {showFeeGateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-red-200 text-center">
            <div className="w-14 h-14 bg-red-50 text-red-600 border border-red-200 rounded-full flex items-center justify-center mx-auto text-2xl">
              🚫
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-850 uppercase">Tuition Fee Gate Access Lock</h3>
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

      {/* EXAM SCORE CARD LAYOUT PREVIEW MODAL */}
      {examScorecardPreviewData && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 md:p-8 space-y-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto custom-scrollbar">
            
            {/* Header Banner */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider bg-purple-100 text-purple-800 border border-purple-200 px-3 py-1 rounded-full">
                  🎓 Final Exam Score Card Layout Preview (Lecturer / Admin Draft View)
                </span>
                <h3 className="text-xl font-black text-slate-850 mt-2">{examScorecardPreviewData.title}</h3>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Course: {examScorecardPreviewData.course_code} ({examScorecardPreviewData.course_name}) {examScorecardPreviewData.course_unit_name ? `· Unit: ${examScorecardPreviewData.course_unit_name}` : ''}
                </p>
              </div>
              <button
                onClick={() => setExamScorecardPreviewData(null)}
                className="text-slate-400 hover:text-slate-600 font-extrabold text-xl p-1"
              >
                ✕
              </button>
            </div>

            {/* Scorecard Header Card Simulation */}
            <div className={`rounded-2xl p-6 text-white text-center space-y-3 ${examScorecardPreviewData.is_published ? 'bg-gradient-to-r from-emerald-900 to-slate-900' : 'bg-gradient-to-r from-amber-950 to-slate-900'}`}>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${examScorecardPreviewData.is_published ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}`}>
                  {examScorecardPreviewData.is_published ? '🟢 PUBLISHED (Visible to Students upon scheduled start)' : '🟡 DRAFT (Unpublished - Hidden from Students)'}
                </span>
                {examScorecardPreviewData.is_special && (
                  <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-amber-400 text-slate-950 border border-amber-300 flex items-center gap-1 shadow-sm">
                    ⭐ SPECIAL ASSESSMENT ({examScorecardPreviewData.special_students?.length || 0} designated candidates)
                  </span>
                )}
              </div>
              
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-black/20 p-4 rounded-xl border border-white/10 text-xs mt-4">
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Pass Grade Target</span>
                  <span className="font-extrabold text-emerald-300">50.0%</span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Exam Duration</span>
                  <span className="font-extrabold text-white">{examScorecardPreviewData.duration_minutes} Mins</span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Total Questions</span>
                  <span className="font-extrabold text-white">{examScorecardPreviewData.total_questions} Questions</span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Target Year</span>
                  <span className="font-extrabold text-amber-300">{examScorecardPreviewData.year_of_study === 0 ? 'All Years' : `Year ${examScorecardPreviewData.year_of_study}`}</span>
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
                  <span className="font-mono text-slate-700 block">🔴 13 Oct 2026, 11:30 EAT</span>
                </div>
              </div>
            </div>

            {/* Questions Breakdown & Scorecard Editor */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">Examination Scorecard Answer Key & Questions Editor</h4>
                
                {!isExecutiveReadOnly && canBuildExam && (
                  <button
                    onClick={() => {
                      setEditingExamQId(null);
                      setExamQEditForm({
                        question_type: 'mcq',
                        question_text: '',
                        points: 1.0,
                        guidelines: '',
                        option_a: '',
                        option_b: '',
                        option_c: '',
                        option_d: '',
                        correct_option: 'A'
                      });
                      setShowExamAddQ(true);
                    }}
                    className="px-3 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
                  >
                    ➕ Add Question to Score Card
                  </button>
                )}
              </div>

              {/* Add New Exam Question Form */}
              {showExamAddQ && (
                <div className="p-4 bg-purple-50/70 border-2 border-purple-200 rounded-2xl space-y-3 animate-fade-in text-xs">
                  <div className="flex items-center justify-between">
                    <h5 className="font-extrabold text-purple-950 uppercase text-xs">Add New Examination Question</h5>
                    <span className="text-[10px] text-purple-700 font-bold">Both MCQs &amp; Structured Questions Supported</span>
                  </div>

                  {/* Format Selector */}
                  <div>
                    <label className="block font-bold text-[10px] text-purple-900 uppercase mb-1">Question Format</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setExamQEditForm({ ...examQEditForm, question_type: 'mcq' })}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold transition flex items-center justify-center space-x-1.5 cursor-pointer ${
                          examQEditForm.question_type !== 'structured'
                            ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span>🔘</span>
                        <span>Multiple Choice (MCQ)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExamQEditForm({ ...examQEditForm, question_type: 'structured' })}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold transition flex items-center justify-center space-x-1.5 cursor-pointer ${
                          examQEditForm.question_type === 'structured'
                            ? 'bg-purple-700 text-white border-purple-700 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span>✍️</span>
                        <span>Structured / Essay</span>
                      </button>
                    </div>
                  </div>
                  
                  <div>
                    <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Question Prompt / Problem Statement</label>
                    <textarea
                      placeholder={examQEditForm.question_type === 'structured' ? "Type structured/essay question prompt requiring students to type their detailed answer..." : "Type multiple choice question text..."}
                      value={examQEditForm.question_text}
                      onChange={(e) => setExamQEditForm({ ...examQEditForm, question_text: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-purple-200 rounded-xl"
                      rows={3}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Points / Marks Awardable</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        value={examQEditForm.points ?? 1}
                        onChange={(e) => setExamQEditForm({ ...examQEditForm, points: parseFloat(e.target.value) || 1 })}
                        className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-bold"
                        placeholder="e.g. 1, 5, 10, 20"
                      />
                    </div>
                    {examQEditForm.question_type === 'structured' && (
                      <div>
                        <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Grading Guidelines / Instructions (Optional)</label>
                        <input
                          type="text"
                          value={examQEditForm.guidelines || ''}
                          onChange={(e) => setExamQEditForm({ ...examQEditForm, guidelines: e.target.value })}
                          className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                          placeholder="e.g. Expected concepts, length guide, marking rubric"
                        />
                      </div>
                    )}
                  </div>

                  {examQEditForm.question_type !== 'structured' && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Option A"
                          value={examQEditForm.option_a}
                          onChange={(e) => setExamQEditForm({ ...examQEditForm, option_a: e.target.value })}
                          className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                        />
                        <input
                          type="text"
                          placeholder="Option B"
                          value={examQEditForm.option_b}
                          onChange={(e) => setExamQEditForm({ ...examQEditForm, option_b: e.target.value })}
                          className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                        />
                        <input
                          type="text"
                          placeholder="Option C"
                          value={examQEditForm.option_c}
                          onChange={(e) => setExamQEditForm({ ...examQEditForm, option_c: e.target.value })}
                          className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                        />
                        <input
                          type="text"
                          placeholder="Option D"
                          value={examQEditForm.option_d}
                          onChange={(e) => setExamQEditForm({ ...examQEditForm, option_d: e.target.value })}
                          className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[10px] text-purple-900 uppercase mb-0.5">Correct Option</label>
                        <select
                          value={examQEditForm.correct_option}
                          onChange={(e) => setExamQEditForm({ ...examQEditForm, correct_option: e.target.value })}
                          className="w-full max-w-xs px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-bold"
                        >
                          <option value="A">Option A</option>
                          <option value="B">Option B</option>
                          <option value="C">Option C</option>
                          <option value="D">Option D</option>
                        </select>
                      </div>
                    </>
                  )}

                  <div className="flex space-x-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSaveExamScorecardQuestion(examScorecardPreviewData.id)}
                      className="px-4 py-1.5 bg-brand-light hover:bg-brand-medium text-white font-bold rounded-xl text-xs cursor-pointer shadow-xs transition"
                    >
                      💾 Save Question
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowExamAddQ(false)}
                      className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer transition"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              
              {(!examScorecardPreviewData.questions || examScorecardPreviewData.questions.length === 0) ? (
                <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-slate-500 text-xs italic">
                  No examination questions set yet. Click "Add Question to Score Card" above to set questions.
                </div>
              ) : (
                <div className="space-y-4">
                  {examScorecardPreviewData.questions.map((q, idx) => {
                    const isEditing = editingExamQId === q.id;

                    if (isEditing) {
                      return (
                        <div key={q.id} className="p-4 bg-amber-50/80 border-2 border-amber-300 rounded-2xl space-y-3 text-xs animate-fade-in">
                          <div className="flex items-center justify-between font-extrabold text-amber-950">
                            <span>Editing Exam Q{idx + 1}</span>
                            <button onClick={() => setEditingExamQId(null)} className="text-slate-500 hover:text-slate-800 cursor-pointer">✕</button>
                          </div>

                          {/* Format Selector in Edit */}
                          <div>
                            <label className="block font-bold text-[10px] text-amber-900 uppercase mb-1">Question Format</label>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setExamQEditForm({ ...examQEditForm, question_type: 'mcq' })}
                                className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center justify-center space-x-1 cursor-pointer ${
                                  examQEditForm.question_type !== 'structured'
                                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                <span>🔘 MCQ</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setExamQEditForm({ ...examQEditForm, question_type: 'structured' })}
                                className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center justify-center space-x-1 cursor-pointer ${
                                  examQEditForm.question_type === 'structured'
                                    ? 'bg-purple-700 text-white border-purple-700 shadow-sm'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                <span>✍️ Structured / Essay</span>
                              </button>
                            </div>
                          </div>

                          <textarea
                            value={examQEditForm.question_text}
                            onChange={(e) => setExamQEditForm({ ...examQEditForm, question_text: e.target.value })}
                            className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl font-bold"
                            rows={3}
                          />

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Points / Marks Awardable</label>
                              <input
                                type="number"
                                step="0.5"
                                min="0.5"
                                value={examQEditForm.points ?? 1}
                                onChange={(e) => setExamQEditForm({ ...examQEditForm, points: parseFloat(e.target.value) || 1 })}
                                className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-xl font-bold"
                              />
                            </div>
                            {examQEditForm.question_type === 'structured' && (
                              <div>
                                <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Answer Guidelines (Optional)</label>
                                <input
                                  type="text"
                                  value={examQEditForm.guidelines || ''}
                                  onChange={(e) => setExamQEditForm({ ...examQEditForm, guidelines: e.target.value })}
                                  className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-xl"
                                />
                              </div>
                            )}
                          </div>

                          {examQEditForm.question_type !== 'structured' && (
                            <>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  placeholder="Option A"
                                  value={examQEditForm.option_a}
                                  onChange={(e) => setExamQEditForm({ ...examQEditForm, option_a: e.target.value })}
                                  className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                                />
                                <input
                                  type="text"
                                  placeholder="Option B"
                                  value={examQEditForm.option_b}
                                  onChange={(e) => setExamQEditForm({ ...examQEditForm, option_b: e.target.value })}
                                  className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                                />
                                <input
                                  type="text"
                                  placeholder="Option C"
                                  value={examQEditForm.option_c}
                                  onChange={(e) => setExamQEditForm({ ...examQEditForm, option_c: e.target.value })}
                                  className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                                />
                                <input
                                  type="text"
                                  placeholder="Option D"
                                  value={examQEditForm.option_d}
                                  onChange={(e) => setExamQEditForm({ ...examQEditForm, option_d: e.target.value })}
                                  className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl"
                                />
                              </div>

                              <div>
                                <label className="block font-bold text-[10px] text-amber-900 uppercase mb-0.5">Correct Option</label>
                                <select
                                  value={examQEditForm.correct_option}
                                  onChange={(e) => setExamQEditForm({ ...examQEditForm, correct_option: e.target.value })}
                                  className="w-full max-w-xs px-3 py-1.5 bg-white border border-amber-300 rounded-xl font-bold"
                                >
                                  <option value="A">Option A</option>
                                  <option value="B">Option B</option>
                                  <option value="C">Option C</option>
                                  <option value="D">Option D</option>
                                </select>
                              </div>
                            </>
                          )}

                          <div className="flex items-center justify-between pt-1">
                            <div className="flex space-x-2">
                              <button
                                type="button"
                                onClick={() => handleSaveExamScorecardQuestion(examScorecardPreviewData.id, q.id)}
                                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs cursor-pointer shadow-xs transition"
                              >
                                💾 Save Changes
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingExamQId(null)}
                                className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer transition"
                              >
                                Cancel
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteExamScorecardQuestion(examScorecardPreviewData.id, q.id)}
                              className="px-3 py-1.5 bg-red-100 text-red-700 hover:bg-red-200 font-bold rounded-xl text-xs cursor-pointer"
                            >
                              🗑️ Delete Question
                            </button>
                          </div>
                        </div>
                      );
                    }

                    const isStructured = q.question_type === 'structured';
                    const qPoints = q.points || 1.0;

                    return (
                      <div key={q.id || idx} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center space-x-2">
                              <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${isStructured ? 'bg-purple-100 text-purple-900 border border-purple-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
                                {isStructured ? '✍️ Structured / Essay' : '🔘 MCQ'}
                              </span>
                              <span className="text-[10px] font-bold bg-white text-slate-600 px-2 py-0.5 rounded border border-slate-200">
                                {qPoints} Mark{qPoints > 1 ? 's' : ''}
                              </span>
                            </div>
                            <span className="font-bold text-slate-800 text-xs block whitespace-pre-wrap">
                              Q{idx + 1}: {q.question_text}
                            </span>
                            {q.guidelines && (
                              <p className="text-[10.5px] text-slate-500 italic">
                                <strong className="not-italic text-slate-600">Guidelines:</strong> {q.guidelines}
                              </p>
                            )}
                          </div>
                          
                          <div className="flex items-center space-x-2 shrink-0">
                            {!isExecutiveReadOnly && canBuildExam && (
                              <button
                                onClick={() => {
                                  setEditingExamQId(q.id);
                                  setShowExamAddQ(false);
                                  setExamQEditForm({
                                    question_type: q.question_type || 'mcq',
                                    question_text: q.question_text || '',
                                    points: q.points || 1.0,
                                    guidelines: q.guidelines || '',
                                    option_a: q.option_a || '',
                                    option_b: q.option_b || '',
                                    option_c: q.option_c || '',
                                    option_d: q.option_d || '',
                                    correct_option: q.correct_option || 'A'
                                  });
                                }}
                                className="px-2.5 py-1 bg-amber-100 text-amber-800 hover:bg-amber-200 text-[10px] font-extrabold rounded-lg border border-amber-300 cursor-pointer"
                              >
                                ✏️ Edit
                              </button>
                            )}
                          </div>
                        </div>

                        {!isStructured && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-medium">
                            {['A', 'B', 'C', 'D'].map((optKey) => {
                              const optText = q[`option_${optKey.toLowerCase()}`];
                              const isCorrect = String(q.correct_option).toUpperCase() === optKey;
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
                  onClick={() => setExamScorecardPreviewData(null)}
                  className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer"
                >
                  Close Preview
                </button>
                <button
                  onClick={() => handleDownloadExamTxt(examScorecardPreviewData)}
                  className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                  title="Download Exam Paper in Aiken TXT Format"
                >
                  <span>📄 Download TXT Paper</span>
                </button>
              </div>

              {!isExecutiveReadOnly && (
                <button
                  onClick={async () => {
                    await handleToggleExamPublish(examScorecardPreviewData);
                    const updated = await api.get(`/exams/${examScorecardPreviewData.id}/preview_scorecard/`);
                    setExamScorecardPreviewData(updated);
                  }}
                  className={`px-5 py-2 text-xs font-bold rounded-xl transition-all shadow-sm ${examScorecardPreviewData.is_published ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                >
                  {examScorecardPreviewData.is_published ? 'Unpublish Exam' : 'Publish Exam Now'}
                </button>
              )}
            </div>

          </div>
        </div>
      )}

      {/* MODAL: AIKEN TXT EXAM IMPORT & TRANSLATION */}
      {showExamTxtModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 space-y-4 shadow-2xl border border-slate-100 max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-850">
                  {examTxtMode === 'append' ? `Import Questions into "${selectedExam?.title}"` : 'Translate .TXT File into Exam Paper'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">Standard Aiken Format Parser (Questions, Options A-D, ANSWER: X)</p>
              </div>
              <button onClick={() => setShowExamTxtModal(false)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <form onSubmit={handleUploadTxtExam} className="space-y-3 text-xs">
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

              {examTxtMode === 'new' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] font-bold text-slate-700 uppercase">Target Course Unit *</label>
                        <span className="text-[10px] text-slate-400 font-semibold">{filteredTxtCourseUnits.length} available</span>
                      </div>
                      <input
                        type="text"
                        placeholder="🔍 Filter unit name / code..."
                        value={examTxtUnitSearchQuery}
                        onChange={(e) => setExamTxtUnitSearchQuery(e.target.value)}
                        className="w-full px-2 py-1 mb-1 bg-white border border-slate-200 rounded text-[11px] placeholder:text-slate-400 focus:ring-1 focus:ring-brand-light"
                      />
                      <select
                        value={examTxtCourseUnit}
                        onChange={(e) => setExamTxtCourseUnit(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                        required
                      >
                        <option value="">-- Select Course Unit --</option>
                        {filteredTxtCourseUnits.map(u => (
                          <option key={u.id} value={u.id}>[{u.code}] {u.name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Exam Type</label>
                      <select
                        value={examTxtType}
                        onChange={(e) => setExamTxtType(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                      >
                        <option value="final">Final Examination</option>
                        <option value="midterm">Midterm Examination</option>
                        <option value="supplementary">Supplementary Examination</option>
                        <option value="special">Special Examination</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Exam Title *</label>
                    <input
                      type="text"
                      placeholder="e.g. Neurology Clinical Comprehensive Examination"
                      value={examTxtTitle}
                      onChange={(e) => setExamTxtTitle(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Duration (mins)</label>
                      <input
                        type="number"
                        value={examTxtDuration}
                        onChange={(e) => setExamTxtDuration(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Start Time (EAT)</label>
                      <input
                        type="datetime-local"
                        value={examTxtScheduledStart}
                        onChange={(e) => setExamTxtScheduledStart(e.target.value)}
                        className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Due Date (EAT)</label>
                      <input
                        type="datetime-local"
                        value={examTxtDueDate}
                        onChange={(e) => setExamTxtDueDate(e.target.value)}
                        className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-semibold"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">Select .txt File (e.g. neuro.txt)</label>
                <input
                  type="file"
                  accept=".txt"
                  onChange={(e) => setExamTxtFile(e.target.files[0])}
                  className="w-full text-xs text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-teal-50 file:text-teal-800 hover:file:bg-teal-100"
                />
              </div>

              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-200"></div>
                <span className="flex-shrink mx-3 text-slate-400 text-[10px] uppercase font-bold">Or Paste Aiken Content</span>
                <div className="flex-grow border-t border-slate-200"></div>
              </div>

              <div>
                <textarea
                  rows={4}
                  value={examTxtText}
                  onChange={(e) => setExamTxtText(e.target.value)}
                  placeholder="Paste question text, options A-D, and ANSWER: X here..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono text-[11px] resize-none"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={downloadSampleAikenExam}
                  className="text-teal-700 hover:text-teal-800 text-[11px] font-bold underline flex items-center space-x-1"
                >
                  <span>📥 Download Sample Aiken .txt</span>
                </button>

                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => setShowExamTxtModal(false)}
                    className="px-4 py-2 bg-slate-100 text-slate-600 font-bold rounded-xl hover:bg-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50"
                  >
                    {submitting ? 'Translating...' : examTxtMode === 'append' ? 'Translate & Append' : 'Translate & Create Exam'}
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
                    Candidate Monitoring: {liveStudentsModal.exam?.title}
                  </h3>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase border ${
                    (liveStudentsModal.data?.exam_status || liveStudentsModal.data?.test_status) === 'In Progress'
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      : (liveStudentsModal.data?.exam_status || liveStudentsModal.data?.test_status) === 'Scheduled'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-red-100 text-red-900 border-red-300'
                  }`}>
                    {liveStudentsModal.data?.exam_status || liveStudentsModal.data?.test_status || 'Assessment'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  Course: <strong className="text-slate-700">[{liveStudentsModal.exam?.course_code}]</strong> {liveStudentsModal.exam?.course_name || ''} · Lecturer: {liveStudentsModal.exam?.lecturer_name || 'Assigned Lecturer'}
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
                      const matchName = (s.name || s.student_name || '').toLowerCase().includes(q);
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

                  // Render table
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
                          <tr key={std.id || std.student_id} className="hover:bg-slate-50/70 transition-all">
                            <td className="px-3 py-2.5">
                              <span className="font-bold text-slate-900 block">{std.name || std.student_name}</span>
                              <span className="font-mono text-[11px] text-slate-500 font-bold block">{std.reg_number || 'No Reg No'}</span>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="text-slate-800 font-semibold block">{std.faculty_name || std.faculty || 'General'}</span>
                              <span className="text-[10px] text-slate-500 block">{std.course_unit_name || std.course_unit || 'Assigned Unit'}</span>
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
                            <td className="px-3 py-2.5 text-[11px] font-mono text-slate-700">
                              {std.started_at ? formatUgandanTime(std.started_at) : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-[11px] font-mono text-slate-700">
                              {std.completed_at ? (
                                <div>
                                  <span>{formatUgandanTime(std.completed_at)}</span>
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
                              <span className={`font-mono font-bold text-xs ${(std.tab_switches_count || std.tab_switches) > 0 ? 'text-red-600' : 'text-slate-600'}`}>
                                {std.tab_switches_count ?? std.tab_switches ?? 0}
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
                      const f = s.faculty_name || s.faculty || 'General Faculty';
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
                      const u = s.course_unit_name || s.course_unit || 'Default Unit';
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

      {/* Structured & Essay Questions Grading Pop-up Modal (No Page Reload) */}
      {gradingAttempt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto animate-scale-up">
            
            {/* Modal Header */}
            <div className="p-6 border-b border-slate-100 flex items-start justify-between bg-gradient-to-r from-emerald-50/50 to-white">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <span className="text-xl">✍️</span>
                  <h3 className="text-lg font-black text-slate-850">
                    Grade Candidate Submission
                  </h3>
                  {gradingAttempt.is_graded === false ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                      Needs Grading
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                      Evaluated
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 font-semibold pt-1">
                  <span>Candidate: <strong className="text-slate-900">{gradingAttempt.student_name || gradingAttempt.student_username}</strong></span>
                  <span>•</span>
                  <span>Reg No: <strong className="text-slate-900">{gradingAttempt.student_reg_number || 'N/A'}</strong></span>
                  <span>•</span>
                  <span>Exam: <strong className="text-brand-dark">{gradingAttempt.exam_title}</strong></span>
                  <span>•</span>
                  <span>Current Score: <strong className="text-emerald-700">{gradingAttempt.score !== null ? `${gradingAttempt.score}%` : 'Pending'}</strong></span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGradingAttempt(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center text-sm font-bold transition-all cursor-pointer"
                aria-label="Close grading modal"
              >
                ✕
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-6 overflow-y-auto custom-scrollbar space-y-6 flex-1 bg-slate-50/40">
              {gradingLoading ? (
                <div className="py-16 text-center space-y-3">
                  <div className="w-10 h-10 border-4 border-brand-light border-t-transparent rounded-full animate-spin mx-auto"></div>
                  <p className="text-xs font-bold text-slate-500">Loading structured questions and candidate responses...</p>
                </div>
              ) : (() => {
                const structuredQuestions = (gradingQuestions || []).filter(q => q.question_type === 'structured');
                if (structuredQuestions.length === 0) {
                  return (
                    <div className="bg-blue-50 border border-blue-200 rounded-2xl p-6 text-center space-y-2">
                      <span className="text-2xl">ℹ️</span>
                      <h4 className="text-sm font-black text-blue-900">All Questions Are Autograded MCQs</h4>
                      <p className="text-xs text-blue-700 max-w-md mx-auto">
                        This examination does not contain open-ended or structured essay questions. The candidate's score ({gradingAttempt.score}%) was autograded directly against official question keys.
                      </p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-6">
                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-4 text-xs text-emerald-950 flex items-center justify-between">
                      <div className="space-y-0.5">
                        <span className="font-extrabold uppercase text-[11px] tracking-wide text-emerald-800">Lecturer Evaluation Guidelines</span>
                        <p className="text-slate-600">Review student typed answers below, assign points awarded against each question's max points, and optionally provide examiner feedback.</p>
                      </div>
                      <span className="bg-emerald-700 text-white font-black px-2.5 py-1 rounded-xl text-xs whitespace-nowrap">
                        {structuredQuestions.length} Structured {structuredQuestions.length === 1 ? 'Question' : 'Questions'}
                      </span>
                    </div>

                    {structuredQuestions.map((q, idx) => {
                      const studentAnswer = (gradingAttempt.answers || {})[String(q.id)] || (gradingAttempt.answers || {})[Number(q.id)] || '';
                      const wordCount = studentAnswer ? studentAnswer.trim().split(/\s+/).filter(Boolean).length : 0;
                      const maxPts = q.points || 1.0;
                      const gradeItem = gradingForm.grades?.[String(q.id)] || { points_awarded: 0, comment: '', max_points: maxPts };

                      return (
                        <div key={q.id} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
                          {/* Question Title & Max Points */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1">
                              <span className="text-[10px] font-black text-brand-dark uppercase tracking-wider bg-brand-light/10 px-2 py-0.5 rounded-md">
                                Question {idx + 1} • Structured / Essay
                              </span>
                              <h4 className="text-sm font-extrabold text-slate-850">{q.text}</h4>
                            </div>
                            <span className="text-xs font-black bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200 whitespace-nowrap">
                              Max: {maxPts} pts
                            </span>
                          </div>

                          {/* Lecturer Grading Scheme / Guidelines (if configured) */}
                          {q.guidelines && (
                            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
                              <span className="font-bold text-amber-950">📋 Marking Scheme / Key Points: </span>
                              <span>{q.guidelines}</span>
                            </div>
                          )}

                          {/* Student Typed Answer */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                              <span>Candidate's Response:</span>
                              <span className="font-mono text-slate-400">{wordCount} words</span>
                            </div>
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-800 font-normal leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto custom-scrollbar font-sans selection:bg-brand-light/20">
                              {studentAnswer ? (
                                studentAnswer
                              ) : (
                                <span className="text-slate-400 italic font-medium">[Candidate left this question blank / No answer provided]</span>
                              )}
                            </div>
                          </div>

                          {/* Grade Input & Examiner Feedback */}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                            <div>
                              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                                Points Awarded (0 - {maxPts})
                              </label>
                              <div className="relative">
                                <input
                                  type="number"
                                  min="0"
                                  max={maxPts}
                                  step="0.5"
                                  value={gradeItem.points_awarded ?? 0}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value) || 0;
                                    const clamped = Math.min(Math.max(0, val), maxPts);
                                    setGradingForm(prev => ({
                                      ...prev,
                                      grades: {
                                        ...prev.grades,
                                        [String(q.id)]: {
                                          ...(prev.grades[String(q.id)] || {}),
                                          points_awarded: clamped,
                                          max_points: maxPts
                                        }
                                      }
                                    }));
                                  }}
                                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 font-black text-sm rounded-xl px-3 py-2 focus:ring-2 focus:ring-brand-light"
                                />
                                <span className="absolute right-3 top-2.5 text-xs font-bold text-slate-400">/ {maxPts}</span>
                              </div>
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                                Examiner Remark / Specific Feedback
                              </label>
                              <input
                                type="text"
                                placeholder="e.g. Excellent explanation of system constraints, partial credit on schema..."
                                value={gradeItem.comment || ''}
                                onChange={(e) => {
                                  const comm = e.target.value;
                                  setGradingForm(prev => ({
                                    ...prev,
                                    grades: {
                                      ...prev.grades,
                                      [String(q.id)]: {
                                        ...(prev.grades[String(q.id)] || {}),
                                        comment: comm,
                                        max_points: maxPts
                                      }
                                    }
                                  }));
                                }}
                                className="w-full bg-slate-50 border border-slate-200 text-slate-900 font-medium text-xs rounded-xl px-3 py-2.5 focus:ring-2 focus:ring-brand-light"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Overall Lecturer Comments */}
                    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-2">
                      <label className="block text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                        Overall Examiner Remarks / Commendations
                      </label>
                      <textarea
                        rows={3}
                        placeholder="Provide overall feedback, strengths, and areas for academic improvement..."
                        value={gradingForm.feedback || ''}
                        onChange={(e) => setGradingForm(prev => ({ ...prev, feedback: e.target.value }))}
                        className="w-full bg-slate-50 border border-slate-200 text-slate-900 font-medium text-xs rounded-xl p-3 focus:ring-2 focus:ring-brand-light"
                      />
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 flex items-center justify-between bg-white">
              <span className="text-xs text-slate-500 font-semibold">
                Grades are instantly updated and recalculated without full-page reload.
              </span>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setGradingAttempt(null)}
                  disabled={submitting}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSubmitStructuredGrades}
                  disabled={submitting || gradingLoading}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50 inline-flex items-center gap-2"
                >
                  {submitting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span>Saving Grades...</span>
                    </>
                  ) : (
                    <>
                      <span>💾</span>
                      <span>Save & Finalize Grades</span>
                    </>
                  )}
                </button>
              </div>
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
        type="exam"
        candidateName={selectedScorecardAttempt?.candidateName}
      />

    </div>
  );
}
