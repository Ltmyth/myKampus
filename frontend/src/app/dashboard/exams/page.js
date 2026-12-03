'use client';

import { useState, useEffect, Fragment, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { api, getApiBaseUrl, downloadProtectedFile, formatUgandanTime, getUgandanISOString, toUgandanDatetimeLocal, getUgandanNowDatetimeLocal } from '@/lib/api';
import { useRouter } from 'next/navigation';
import ConfirmationModal from '@/components/ConfirmationModal';
import ScorecardModal from '@/components/ScorecardModal';
import { TableSkeleton, GridSkeleton } from '@/components/PortalSkeletons';
import AlertBanner from '@/components/AlertBanner';
import ImageLightboxModal from '@/components/ImageLightboxModal';
import QuestionTableViewer from '@/components/QuestionTableViewer';
import StudentCalculationPad from '@/components/StudentCalculationPad';
import StudentGraphCanvas from '@/components/StudentGraphCanvas';
import ProctoringExportBar from '@/components/ProctoringExportBar';
import ProctoringSnapshotArchive, { SnapshotDetailModal } from '@/components/ProctoringSnapshotArchive';

export default function ExamsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const { success: showToastSuccess, error: showToastError, warning: showToastWarning, info: showToastInfo } = useToast();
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
  const [mounted, setMounted] = useState(false);
  const [selectedScorecardAttempt, setSelectedScorecardAttempt] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);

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
  const [selectedTimetablingFilter, setSelectedTimetablingFilter] = useState('All'); // 'All' | 'Timetabled' | 'Untimetabled'
  const [selectedApprovalFilter, setSelectedApprovalFilter] = useState('All'); // 'All' | 'Approved' | 'Pending'
  const [examViewMode, setExamViewMode] = useState('flat'); // 'flat' | 'grouped'
  const [adminDirectApproval, setAdminDirectApproval] = useState(false);
  const [adminDirectPublish, setAdminDirectPublish] = useState(false);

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
  const [clearanceGateSetting, setClearanceGateSetting] = useState({ is_test_50_gate_enabled: true, is_exam_100_gate_enabled: true });

  // Submissions Tab Filter & Pagination States (Exams)
  const [selectedExamFilter, setSelectedExamFilter] = useState('All');
  const [selectedExamFacultySubFilter, setSelectedExamFacultySubFilter] = useState('All');
  const [selectedExamCourseSubFilter, setSelectedExamCourseSubFilter] = useState('All');
  const [selectedExamUnitSubFilter, setSelectedExamUnitSubFilter] = useState('All');
  const [selectedExamAcadSubFilter, setSelectedExamAcadSubFilter] = useState('All');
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
  const [passMark, setPassMark] = useState(50);
  const [examYearOfStudy, setExamYearOfStudy] = useState(0); // 0 = All Years, 1-4 = Year X
  const [scheduledStart, setScheduledStart] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [examSemester, setExamSemester] = useState('0');
  const [examAcademicYear, setExamAcademicYear] = useState('2026/2027');

  // Edit Exam Modal State
  const [editingExamModal, setEditingExamModal] = useState(null);
  const [editExamTitle, setEditExamTitle] = useState('');
  const [editExamDuration, setEditExamDuration] = useState(60);
  const [editExamPassMark, setEditExamPassMark] = useState(50);
  const [editExamScheduledStart, setEditExamScheduledStart] = useState('');
  const [editExamDueDate, setEditExamDueDate] = useState('');
  const [editExamSemester, setEditExamSemester] = useState('0');
  const [editExamYearOfStudy, setEditExamYearOfStudy] = useState('0');
  const [editExamAcademicYear, setEditExamAcademicYear] = useState('2026/2027');
  const [editAdditionalCourseUnits, setEditAdditionalCourseUnits] = useState([]);
  const [editExamIsActive, setEditExamIsActive] = useState(true);
  const [showStudioGraphCanvas, setShowStudioGraphCanvas] = useState(false);

  // Autocalculate duration from scheduled start and stop/due dates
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
    setEditExamScheduledStart(val);
    if (val && editExamDueDate) {
      const s = new Date(val).getTime();
      const d = new Date(editExamDueDate).getTime();
      if (d > s) {
        setEditExamDuration(Math.max(1, Math.round((d - s) / 60000)));
      }
    }
  };

  const handleEditDueDateChange = (val) => {
    setEditExamDueDate(val);
    if (editExamScheduledStart && val) {
      const s = new Date(editExamScheduledStart).getTime();
      const d = new Date(val).getTime();
      if (d > s) {
        setEditExamDuration(Math.max(1, Math.round((d - s) / 60000)));
      }
    }
  };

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

  // Form state (Academic Registrar / Faculty Admin Exam Timetable)
  const [showTimetableModal, setShowTimetableModal] = useState(false);
  const [editingTimetableId, setEditingTimetableId] = useState(null);
  const [ttFormData, setTtFormData] = useState({
    faculty: '',
    course: '',
    additional_courses: [],
    course_unit: '',
    lecturer: '',
    semester: 1,
    academic_year: '2026/2027',
    year_of_study: 1,
    title: '',
    exam_date: '',
    start_time: '09:00',
    end_time: '12:00',
    venue: 'Main Examination Hall',
    invigilator: ''
  });

  const timetableTiming = useMemo(() => {
    if (!ttFormData.start_time || !ttFormData.end_time) return null;
    const sParts = String(ttFormData.start_time).split(':');
    const eParts = String(ttFormData.end_time).split(':');
    const sH = parseInt(sParts[0], 10);
    const sM = parseInt(sParts[1], 10);
    const eH = parseInt(eParts[0], 10);
    const eM = parseInt(eParts[1], 10);
    if (isNaN(sH) || isNaN(sM) || isNaN(eH) || isNaN(eM)) return null;
    const startMins = sH * 60 + sM;
    const endMins = eH * 60 + eM;
    const diffMins = endMins - startMins;

    if (diffMins < 0) {
      return {
        status: 'behind',
        isBehind: true,
        diffMins,
        message: `Stop time (${ttFormData.end_time}) is earlier than start time (${ttFormData.start_time}). Exam cannot end before it begins!`
      };
    }
    if (diffMins === 0) {
      return {
        status: 'equal',
        isEqual: true,
        diffMins: 0,
        message: 'Stop time cannot be identical to start time. Exam duration must be greater than 0 minutes.'
      };
    }
    const hours = Math.floor(diffMins / 60);
    const remMinutes = diffMins % 60;
    let formatted = '';
    if (hours > 0 && remMinutes > 0) {
      formatted = `${hours} hr${hours > 1 ? 's' : ''} ${remMinutes} min${remMinutes > 1 ? 's' : ''} (${diffMins} mins total)`;
    } else if (hours > 0) {
      formatted = `${hours} hr${hours > 1 ? 's' : ''} (${diffMins} mins total)`;
    } else {
      formatted = `${remMinutes} mins total`;
    }
    return {
      status: 'valid',
      isValid: true,
      diffMins,
      formatted,
      message: `⏱️ Auto-Calculated Duration: ${formatted}`
    };
  }, [ttFormData.start_time, ttFormData.end_time]);
  const [selectedTimetableId, setSelectedTimetableId] = useState('');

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

  // UI notifications
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Auto Flash Toasts for all operations across the platform
  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (successMsg) {
      showToastSuccess(successMsg, 'Operation Succeeded');
    }
  }, [successMsg]);

  useEffect(() => {
    if (errorMsg) {
      const isCrit = errorMsg.toLowerCase().includes('denied') || errorMsg.toLowerCase().includes('fail') || errorMsg.toLowerCase().includes('clearance') || errorMsg.toLowerCase().includes('500') || errorMsg.toLowerCase().includes('blocked');
      if (isCrit) {
        showToastError(errorMsg, 'Error');
      } else {
        showToastWarning(errorMsg, 'Notice');
      }
    }
  }, [errorMsg]);

  // Scorecard Preview & Full Exam Building Studio Modal State
  const [examScorecardPreviewData, setExamScorecardPreviewData] = useState(null);
  const [studioPassMark, setStudioPassMark] = useState(50);
  const [studioActiveSection, setStudioActiveSection] = useState('ALL');
  const [studioPaperInstructions, setStudioPaperInstructions] = useState('');
  const [studioSectionsConfig, setStudioSectionsConfig] = useState([
    { code: 'A', title: 'SECTION A: Multiple Choice / Objective Questions', instructions: 'Attempt ALL questions in this section.', total_marks: 20, compulsory: true },
    { code: 'B', title: 'SECTION B: Structured, Calculation & Tabular Questions', instructions: 'Attempt ALL questions in this section. Show all working for calculations.', total_marks: 40, compulsory: true },
    { code: 'C', title: 'SECTION C: Long Essay / Case Study Questions', instructions: 'Answer ANY TWO (2) questions from this section.', total_marks: 40, compulsory: false }
  ]);
  const [showStudioSectionsEditor, setShowStudioSectionsEditor] = useState(false);
  const [savingPaperConfig, setSavingPaperConfig] = useState(false);
  const [editingExamQId, setEditingExamQId] = useState(null);
  const [showExamAddQ, setShowExamAddQ] = useState(false);
  const [tablePasteText, setTablePasteText] = useState('');
  const [examQEditForm, setExamQEditForm] = useState({
    section: 'A',
    question_number: '',
    question_type: 'mcq',
    question_text: '',
    points: 1.0,
    guidelines: '',
    option_a: '',
    option_b: '',
    option_c: '',
    option_d: '',
    correct_option: 'A',
    sub_parts: [],
    table_data: null,
    image_data: '',
    image_caption: '',
    formula_data: '',
    allow_student_table: false,
    allow_student_calculation: false,
    allow_student_graph: false
  });
  const [showStudioCalcHelper, setShowStudioCalcHelper] = useState(false);

  // Structured Questions Grading Modal State (Lecturers & Authorized Users)
  const [gradingAttempt, setGradingAttempt] = useState(null);
  const [gradingQuestions, setGradingQuestions] = useState([]);
  const [gradingForm, setGradingForm] = useState({ grades: {}, feedback: '' });
  const [gradingLoading, setGradingLoading] = useState(false);

  // Rich Question Paper & Aiken TXT Upload Modal State
  const [showExamTxtModal, setShowExamTxtModal] = useState(false);
  const [examTxtMode, setExamTxtMode] = useState('new'); // 'new' | 'append'
  const [examTxtFile, setExamTxtFile] = useState(null);
  const [examTxtText, setExamTxtText] = useState('');
  const [examTxtImageMap, setExamTxtImageMap] = useState({}); // { filename: dataUri }
  const [examTxtTimetableId, setExamTxtTimetableId] = useState('');
  const [examTxtTitle, setExamTxtTitle] = useState('');
  const [examTxtCourseUnit, setExamTxtCourseUnit] = useState('');
  const [examTxtUnitSearchQuery, setExamTxtUnitSearchQuery] = useState('');
  const [examTxtDuration, setExamTxtDuration] = useState(120);
  const [examTxtPassMark, setExamTxtPassMark] = useState(50);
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

  const [sendBackModalOpen, setSendBackModalOpen] = useState(false);
  const [sendBackTargetExam, setSendBackTargetExam] = useState(null);
  const [sendBackComments, setSendBackComments] = useState('');
  const [sendingBack, setSendingBack] = useState(false);

  const [ttFacultyFilter, setTtFacultyFilter] = useState('All');
  const [ttCourseFilter, setTtCourseFilter] = useState('All');
  const [ttAcademicYearFilter, setTtAcademicYearFilter] = useState('All');
  const [ttLecturerFilter, setTtLecturerFilter] = useState('All');
  const [ttSearchQuery, setTtSearchQuery] = useState('');
  const [ttViewMode, setTtViewMode] = useState('cards'); // 'cards' | 'flat'

  const [proctorFacultyFilter, setProctorFacultyFilter] = useState('All');
  const [proctorCourseFilter, setProctorCourseFilter] = useState('All');
  const [proctorUnitFilter, setProctorUnitFilter] = useState('All');

  const [snapshotHistoryModalOpen, setSnapshotHistoryModalOpen] = useState(false);
  const [proctorSubView, setProctorSubView] = useState('live'); // 'live' | 'archive'
  const [inspectedSnapshot, setInspectedSnapshot] = useState(null);
  const [candidateSnapshots, setCandidateSnapshots] = useState([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [selectedSnapshotCandidate, setSelectedSnapshotCandidate] = useState(null);
  const [retentionDaysInput, setRetentionDaysInput] = useState(30);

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
      candidateName: att.student_name || att.student_username || 'Candidate',
      paperTitle: att.exam_title || 'Final Examination',
      courseCode: att.exam_course_code || '',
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
      const res = await api.post(`/attempts/${reattemptModal.attemptId}/allow-reattempt/`, {
        additional_minutes: Number(reattemptModal.additionalMinutes) || 0,
        reset_answers: reattemptModal.resetAnswers,
        force: reattemptModal.force
      });
      setSuccessMsg(res?.detail || `Reattempt granted successfully for ${reattemptModal.candidateName}. Examination attempt reopened.`);
      setReattemptModal({ isOpen: false, attemptId: null, candidateName: '', paperTitle: '', courseCode: '', submissionTime: null, submissionType: '', autoSubmittedReason: '', additionalMinutes: 0, resetAnswers: false, force: false, loading: false });
      loadPortalData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to grant reattempt.');
      setReattemptModal(prev => ({ ...prev, loading: false }));
    }
  };

  const isAdmin = user?.role === 'admin' || user?.role === 'platform_coordinator';
  const isStrictAdmin = user?.role === 'admin' || Boolean(user?.is_superuser);
  const isFacultyAdmin = user?.role === 'faculty_admin';
  const isDean = user?.role === 'dean';
  const isFacultySecretary = user?.role === 'faculty_secretary';
  const isRegistrarOrStaff = ['registrar', 'admin', 'platform_coordinator'].includes(user?.role);
  const canCreateTimetable = ['registrar', 'admin', 'platform_coordinator'].includes(user?.role);
  const canApproveExam = ['dean', 'admin', 'platform_coordinator'].includes(user?.role);
  const isExecutiveReadOnly = ['dvc', 'vc'].includes(user?.role);
  const isSecretary = ['faculty_admin', 'faculty_secretary'].includes(user?.role);
  const isStaff = ['lecturer', 'admin', 'platform_coordinator', 'faculty_admin', 'faculty_secretary', 'registrar', 'dean', 'dvc', 'vc'].includes(user?.role);
  const isLecturer = user?.role === 'lecturer';

  // Compute timetable slots where the current lecturer is assigned/timetabled
  const myTimetableSlots = isAdmin
    ? examTimetables
    : examTimetables.filter(tt => {
      if (!user) return false;
      // Verify faculty matches lecturer's assigned faculties if any
      const slotFacCode = tt.faculty_code || (courses.find(c => c.id === tt.course)?.faculty_code);
      const slotFacId = tt.faculty || (courses.find(c => c.id === tt.course)?.faculty);
      const userFacIds = (user?.assigned_faculties || []).concat(user?.faculty ? [user.faculty] : []);
      const userFacCodes = (user?.assigned_faculty_details || []).map(fd => fd.code).concat(user?.faculty_code ? [user.faculty_code] : []);
      if (userFacIds.length > 0 || userFacCodes.length > 0) {
        const matchesFac = userFacIds.some(id => String(id) === String(slotFacId)) || userFacCodes.some(cd => cd === slotFacCode);
        if (!matchesFac) return false;
      }

      if (tt.lecturer === user.id || tt.invigilator === user.id) return true;
      if ((tt.assigned_lecturers_details || []).some(l => l.id === user.id)) return true;
      if (tt.course_unit) {
        const cu = courseUnits.find(u => u.id === tt.course_unit);
        if (cu && ((cu.lecturers || []).includes(user.id) || (cu.lecturer_details || []).some(l => l.id === user.id))) return true;
      }
      if (tt.course && !tt.course_unit) {
        if ((user.assigned_courses || []).includes(tt.course)) return true;
        const hasCuInCourse = courseUnits.some(u => u.course === tt.course && ((u.lecturers || []).includes(user.id) || (u.lecturer_details || []).some(l => l.id === user.id)));
        if (hasCuInCourse) return true;
      }
      return false;
    });

  const isTimetabledLecturer = isLecturer && myTimetableSlots.length > 0;
  // Exams can ONLY be set by timetabled lecturers and admins; faculty secretaries cannot set exams
  const canBuildExam = (isAdmin || isTimetabledLecturer) && !isSecretary;
  const canEditExamStudio = (isAdmin || isLecturer) && !isSecretary;

  useEffect(() => {
    loadExamData();
  }, []);

  useEffect(() => {
    setExamCatalogPage(1);
  }, [examSearchQuery, selectedCourseFilter, selectedCourseUnitFilter, selectedExamStatusFilter, selectedFacultyFilter, selectedSemesterFilter, selectedAcademicYearFilter, selectedTimetablingFilter, selectedApprovalFilter]);

  async function loadExamData() {
    try {
      setLoading(true);
      const [examsData, coursesData, unitsData, attemptsData, timetablesData, facsData, usersData, procData, gateData] = await Promise.all([
        api.get('/exams/').catch(() => []),
        api.get('/courses/').catch(() => []),
        api.get('/course-units/').catch(() => []),
        api.get('/attempts/').catch(() => []),
        api.get('/exam-timetables/').catch(() => []),
        api.get('/faculties/').catch(() => []),
        user?.role !== 'student' ? api.get('/admin/users/?role=lecturer').catch(() => []) : Promise.resolve([]),
        api.get('/proctoring-settings/').catch(() => ({ is_proctoring_enabled: true })),
        api.get('/clearance-gate-settings/').catch(() => ({ is_test_50_gate_enabled: true, is_exam_100_gate_enabled: true }))
      ]);

      setExams(examsData || []);
      setCourses(coursesData || []);
      setCourseUnits(unitsData || []);
      setExamTimetables(timetablesData || []);
      setFaculties(facsData || []);
      setLecturers((usersData || []).filter(u => u.role === 'lecturer'));
      setProctoringSetting(procData || { is_proctoring_enabled: true });
      if (gateData) {
        const gateObj = Array.isArray(gateData) ? (gateData[0] || {}) : gateData;
        setClearanceGateSetting(gateObj);
      }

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
        } catch (e) { }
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
    if (selectedCourseFilter !== 'All') {
      return u.course_code === selectedCourseFilter || String(u.course) === String(selectedCourseFilter);
    }
    if (effectiveFacultyFilter && effectiveFacultyFilter !== 'All') {
      const unitCourse = courses.find(c => c.id === u.course || c.code === u.course_code);
      if (unitCourse) {
        return unitCourse.faculty_code === effectiveFacultyFilter || String(unitCourse.faculty) === String(effectiveFacultyFilter);
      }
    }
    return true;
  });

  const filteredTtCoursesDropdown = assignedCourses.filter(c => {
    if (ttFacultyFilter !== 'All') {
      return c.faculty_code === ttFacultyFilter ||
        String(c.faculty) === String(ttFacultyFilter) ||
        String(c.faculty_id) === String(ttFacultyFilter);
    }
    return true;
  });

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

  // Filtered Exam Submissions Logic
  const filteredExamSubmissions = (isStaff ? allAttempts : attempts).filter((att) => {
    if (selectedExamFilter !== 'All' && String(att.exam) !== String(selectedExamFilter)) return false;
    if (selectedExamFacultySubFilter !== 'All') {
      const attFacCode = att.faculty_code || att.student_faculty_code;
      const attFacId = att.faculty_id;
      if (String(attFacId) !== String(selectedExamFacultySubFilter) && attFacCode !== selectedExamFacultySubFilter) return false;
    }
    if (selectedExamCourseSubFilter !== 'All' && String(att.exam_course_id || att.course) !== String(selectedExamCourseSubFilter) && att.exam_course_code !== selectedExamCourseSubFilter) return false;
    if (selectedExamUnitSubFilter !== 'All') {
      const attUnitId = att.course_unit_id || att.exam_course_unit_id;
      const attUnitCode = att.course_unit_code || att.exam_course_unit_code;
      if (String(attUnitId) !== String(selectedExamUnitSubFilter) && attUnitCode !== selectedExamUnitSubFilter) return false;
    }
    if (selectedExamAcadSubFilter !== 'All') {
      const attAcad = att.academic_year;
      if (attAcad && attAcad !== selectedExamAcadSubFilter) return false;
    }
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

  // Unique Lecturers List for Timetables Filter
  const timetableLecturersList = useMemo(() => {
    const map = new Map();
    lecturers.forEach(l => {
      const name = l.name || `${l.first_name || ''} ${l.last_name || ''}`.trim() || l.username;
      map.set(String(l.id), { id: String(l.id), name, username: l.username });
    });
    examTimetables.forEach(tt => {
      if (tt.lecturer) {
        const id = String(tt.lecturer);
        if (!map.has(id)) {
          map.set(id, { id, name: tt.lecturer_name || `Lecturer #${id}`, username: tt.lecturer_name || '' });
        }
      }
      (tt.assigned_lecturers_details || []).forEach(al => {
        const id = String(al.id);
        if (!map.has(id)) {
          map.set(id, { id, name: al.name || al.username, username: al.username });
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [lecturers, examTimetables]);

  // Filtered Exam Timetables Logic
  const filteredExamTimetables = examTimetables.filter(tt => {
    if (ttFacultyFilter !== 'All') {
      const ttFac = tt.faculty_code || tt.faculty || tt.faculty_id;
      if (String(ttFac) !== String(ttFacultyFilter) && tt.faculty_code !== ttFacultyFilter) return false;
    }
    if (ttCourseFilter !== 'All') {
      const ttCourse = tt.course_code || tt.course || tt.course_id;
      const additional = (tt.additional_courses_details || []).map(c => c.code || String(c.id));
      if (String(ttCourse) !== String(ttCourseFilter) && tt.course_code !== ttCourseFilter && !additional.includes(ttCourseFilter)) return false;
    }
    if (ttAcademicYearFilter !== 'All') {
      if (tt.academic_year && tt.academic_year !== ttAcademicYearFilter) return false;
    }
    if (ttLecturerFilter !== 'All') {
      const lecId = String(ttLecturerFilter);
      const isDirectLec = String(tt.lecturer) === lecId || String(tt.invigilator) === lecId;
      const isAssigned = (tt.assigned_lecturers_details || []).some(l => String(l.id) === lecId || l.username === ttLecturerFilter || l.name === ttLecturerFilter);
      const isLecName = tt.lecturer_name && tt.lecturer_name.toLowerCase().includes(String(ttLecturerFilter).toLowerCase());
      if (!isDirectLec && !isAssigned && !isLecName) return false;
    }
    if (ttSearchQuery) {
      const q = ttSearchQuery.toLowerCase();
      const title = (tt.title || '').toLowerCase();
      const venue = (tt.venue || '').toLowerCase();
      const cName = (tt.course_name || '').toLowerCase();
      const cCode = (tt.course_code || '').toLowerCase();
      const uName = (tt.course_unit_name || '').toLowerCase();
      const lec = (tt.lecturer_name || '').toLowerCase();
      const assignedNames = (tt.assigned_lecturers_details || []).map(l => (l.name || '').toLowerCase()).join(' ');
      if (!title.includes(q) && !venue.includes(q) && !cName.includes(q) && !cCode.includes(q) && !uName.includes(q) && !lec.includes(q) && !assignedNames.includes(q)) return false;
    }
    return true;
  });

  const applyTimetableSlotToExamForm = (tt) => {
    if (!tt) return;
    setSelectedTimetableId(String(tt.id));
    if (tt.course_unit) {
      setSelectedCourseUnit(String(tt.course_unit));
    }
    if (tt.course) {
      setSelectedCourse(String(tt.course));
      const extraCourses = (tt.additional_courses || []).map(c => String(typeof c === 'object' ? c.id : c));
      setTargetCourseIds(Array.from(new Set([String(tt.course), ...extraCourses])));
    }
    const yr = tt.year_of_study ?? 1;
    setExamYearOfStudy(yr);
    setTargetYears(yr === 0 ? [1, 2, 3, 4] : [yr]);
    setExamSemester(String(tt.semester ?? 1));
    setExamAcademicYear(tt.academic_year || '2026/2027');
    if (tt.duration_minutes) {
      setDuration(tt.duration_minutes);
    } else if (tt.start_time && tt.end_time) {
      const [sh, sm] = String(tt.start_time).split(':').map(Number);
      const [eh, em] = String(tt.end_time).split(':').map(Number);
      const mins = (eh * 60 + (em || 0)) - (sh * 60 + (sm || 0));
      if (mins > 0) setDuration(mins);
    }
    if (tt.exam_date) {
      const stTime = String(tt.start_time || '09:00').slice(0, 5);
      const edTime = String(tt.end_time || '12:00').slice(0, 5);
      setScheduledStart(`${tt.exam_date}T${stTime}`);
      setDueDate(`${tt.exam_date}T${edTime}`);
    }
    const unitName = tt.course_unit_name || (courseUnits.find(u => u.id === tt.course_unit)?.name) || '';
    if (unitName) {
      setExamTitle(`Final Examination - ${unitName}`);
    } else if (tt.title) {
      setExamTitle(tt.title);
    }
  };

  const handleSelectTimetableForExam = (ttId) => {
    setSelectedTimetableId(ttId);
    if (!ttId) return;
    const tt = examTimetables.find(item => String(item.id) === String(ttId));
    if (tt) {
      applyTimetableSlotToExamForm(tt);
    }
  };

  const handleSelectCourseUnit = (unitId) => {
    setSelectedCourseUnit(unitId);
    if (unitId) {
      const u = courseUnits.find(item => item.id === parseInt(unitId));
      // Check if there is an ExamTimetable slot for this course unit (or its parent course)
      const matchingTt = examTimetables.find(t => String(t.course_unit) === String(unitId)) ||
        (u ? examTimetables.find(t => !t.course_unit && String(t.course) === String(u.course)) : null);
      if (matchingTt) {
        applyTimetableSlotToExamForm(matchingTt);
      }
      if (u) {
        const parentC = courses.find(c => c.code === u.course_code || c.id === u.course);
        if (parentC) {
          setSelectedCourse(String(parentC.id));
          setTargetCourseIds(prev => prev.length ? prev : [String(parentC.id)]);
        }
        if (!matchingTt && u.year_of_study) setExamYearOfStudy(u.year_of_study);
        if (!matchingTt && u.semester) setExamSemester(String(u.semester));
        if (u.name) {
          setExamTitle(prev => {
            const trimmed = prev.trim();
            if (!trimmed) return `Final Examination - ${u.name}`;
            if (!trimmed.toLowerCase().includes(u.name.toLowerCase())) {
              return `${trimmed} - ${u.name}`;
            }
            return prev;
          });
        }
      }
    }
  };

  const fetchLiveProctorFeeds = async (
    type = proctorFilterType,
    search = proctorSearch,
    faculty = proctorFacultyFilter,
    course = proctorCourseFilter,
    unit = proctorUnitFilter
  ) => {
    setLoadingProctorFeeds(true);
    try {
      const params = new URLSearchParams();
      if (type && type !== 'ALL') params.append('type', type.toLowerCase());
      if (search && search.trim()) params.append('search', search.trim());
      if (faculty && faculty !== 'All') params.append('faculty', faculty);
      if (course && course !== 'All') params.append('course', course);
      if (unit && unit !== 'All') params.append('course_unit', unit);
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
      message: actionType === 'terminate' ? 'Violation of examination proctoring regulations' : 'Please ensure your face is fully visible on webcam stream',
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
      loadExamData();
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
      loadExamData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to toggle tab switch auto-submit.');
    }
  };

  const handleOpenSendBackModal = (examItem) => {
    setSendBackTargetExam(examItem);
    setSendBackComments(examItem?.dean_review_comments || '');
    setSendBackModalOpen(true);
    setErrorMsg('');
  };

  const handleConfirmSendBack = async () => {
    if (!sendBackTargetExam) return;
    if (!sendBackComments.trim()) {
      setErrorMsg('Feedback comments are required when sending back an examination for revision.');
      return;
    }
    setSendingBack(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/exams/${sendBackTargetExam.id}/send_back_exam/`, {
        comments: sendBackComments.trim()
      });
      setSuccessMsg(res?.detail || 'Exam sent back to lecturer for revision with comments.');
      setSendBackModalOpen(false);
      setSendBackTargetExam(null);
      setSendBackComments('');
      if (examScorecardPreviewData && examScorecardPreviewData.id === sendBackTargetExam.id) {
        try {
          const updated = await api.get(`/exams/${sendBackTargetExam.id}/preview_scorecard/`);
          setExamScorecardPreviewData(updated);
        } catch (e) { }
      }
      await loadExamData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to send back exam for revision.');
    } finally {
      setSendingBack(false);
    }
  };

  const handleConfirmGrade = async (attemptId, customScore = null) => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const payload = customScore !== null ? { score: customScore } : {};
      const res = await api.post(`/attempts/${attemptId}/confirm_grade/`, payload);
      setSuccessMsg(`Official Grade Confirmed: Candidate score set to ${res?.score}%, Status: ${res?.passed ? 'PASSED' : 'FAILED'}.`);
      await loadExamData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to confirm grade.');
    }
  };

  const handleUpdateRetentionDays = async () => {
    if (!isStrictAdmin) return;
    try {
      const res = await api.post('/proctoring-settings/update_retention/', {
        snapshot_retention_days: parseInt(retentionDaysInput, 10)
      });
      setProctoringSetting(prev => ({ ...prev, snapshot_retention_days: res?.snapshot_retention_days ?? retentionDaysInput }));
      setSuccessMsg(`Proctor snapshot retention window updated to ${res?.snapshot_retention_days || retentionDaysInput} days.`);
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to update retention window.');
    }
  };

  const handleDeleteExpiredSnapshots = async () => {
    if (!canApproveExam && !isStrictAdmin) return;
    if (!window.confirm('Are you sure you want to purge all proctoring snapshots older than the configured retention period?')) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-monitor/delete_snapshots/', { delete_expired: true });
      setSuccessMsg(res?.detail || 'Expired snapshots deleted successfully.');
      loadExamData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete expired snapshots.');
    }
  };

  const handleOpenCandidateSnapshots = async (candidate) => {
    setSelectedSnapshotCandidate(candidate);
    setSnapshotHistoryModalOpen(true);
    setLoadingSnapshots(true);
    try {
      const query = candidate?.student ? `?student_id=${candidate.student}` : (candidate?.id ? `?student_id=${candidate.id}` : '');
      const res = await api.get(`/proctoring-monitor/candidate_snapshots/${query}`);
      setCandidateSnapshots(res || []);
    } catch (err) {
      setErrorMsg('Failed to load candidate proctoring snapshots.');
      setCandidateSnapshots([]);
    } finally {
      setLoadingSnapshots(false);
    }
  };

  const handleOpenQuestionInStudio = async (examObj, questionObj) => {
    await handlePreviewExamScorecard(examObj);
    setEditingExamQId(questionObj.id);
    setShowExamAddQ(false);
    setExamQEditForm({
      section: questionObj.section || 'A',
      question_number: questionObj.question_number || '',
      question_type: questionObj.question_type || 'mcq',
      question_text: questionObj.question_text || questionObj.text || '',
      points: questionObj.points || 1.0,
      guidelines: questionObj.guidelines || '',
      option_a: questionObj.option_a || '',
      option_b: questionObj.option_b || '',
      option_c: questionObj.option_c || '',
      option_d: questionObj.option_d || '',
      correct_option: questionObj.correct_option || 'A',
      sub_parts: Array.isArray(questionObj.sub_parts) ? questionObj.sub_parts : [],
      table_data: questionObj.table_data || null,
      image_data: questionObj.image_data || '',
      image_caption: questionObj.image_caption || '',
      formula_data: questionObj.formula_data || '',
      allow_student_table: Boolean(questionObj.allow_student_table),
      allow_student_calculation: Boolean(questionObj.allow_student_calculation),
      allow_student_graph: Boolean(questionObj.allow_student_graph)
    });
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
    setEditExamPassMark(exam.pass_mark !== undefined && exam.pass_mark !== null ? exam.pass_mark : 50);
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
    const isStrictAdmin = (user?.role === 'admin' || user?.is_superuser);
    if (isStrictAdmin) {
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
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        title: editExamTitle,
        pass_mark: parseFloat(editExamPassMark || 50.0),
        is_active: editExamIsActive,
        semester: parseInt(editExamSemester || 0),
        year_of_study: parseInt(editExamYearOfStudy || 0),
        academic_year: (editExamAcademicYear || '2026/2027').trim(),
        additional_course_units: [],
        is_special: editExamIsSpecial,
        special_students: editExamIsSpecial ? editExamSpecialStudents.map(id => parseInt(id)) : []
      };

      if (isStrictAdmin) {
        payload.duration_minutes = parseInt(editExamDuration);
        payload.scheduled_start = getUgandanISOString(editExamScheduledStart);
        payload.due_date = getUgandanISOString(editExamDueDate);
      }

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
      const res = await api.post(`/exams/${examItem.id}/publish/`, {});
      setSuccessMsg(res?.detail || 'Exam publication status updated successfully.');
      await loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle exam publish status.');
    }
  };

  const handleToggleDeanApproval = async (examItem) => {
    if (!canApproveExam) {
      setErrorMsg('Permission Denied: Only Faculty Deans and Authorized Admins can approve published examinations.');
      return;
    }
    if (!isAdmin && !examItem.is_published && !examItem.is_active && !examItem.is_approved_by_dean) {
      setErrorMsg('Cannot approve a draft examination. The author must publish the examination first before Dean approval.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/exams/${examItem.id}/approve_exam/`, {});
      setSuccessMsg(res?.detail || 'Examination approval status updated.');
      if (examScorecardPreviewData && examScorecardPreviewData.id === examItem.id) {
        try {
          const updated = await api.get(`/exams/${examItem.id}/preview_scorecard/`);
          setExamScorecardPreviewData(updated);
        } catch (e) { }
      }
      await loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update Dean approval status.');
    }
  };

  const DEFAULT_SECTIONS_CONFIG = [
    { code: 'A', title: 'SECTION A: Multiple Choice / Objective Questions', instructions: 'Attempt ALL questions in this section.', total_marks: 20, compulsory: true },
    { code: 'B', title: 'SECTION B: Structured, Calculation & Tabular Questions', instructions: 'Attempt ALL questions in this section. Show all working for calculations.', total_marks: 40, compulsory: true },
    { code: 'C', title: 'SECTION C: Long Essay / Case Scenario Questions', instructions: 'Answer ANY TWO (2) questions from this section.', total_marks: 40, compulsory: false }
  ];

  const resetStudioQuestionForm = (defaultSection = 'A') => {
    setExamQEditForm({
      section: defaultSection === 'ALL' ? 'A' : (defaultSection || 'A'),
      question_number: '',
      question_type: 'mcq',
      question_text: '',
      points: 1.0,
      guidelines: '',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct_option: 'A',
      sub_parts: [],
      table_data: null,
      image_data: '',
      image_caption: '',
      formula_data: '',
      allow_student_table: false,
      allow_student_calculation: false,
      allow_student_graph: false
    });
    setTablePasteText('');
    setShowStudioCalcHelper(false);
  };

  const handlePreviewExamScorecard = async (examItem) => {
    try {
      const data = await api.get(`/exams/${examItem.id}/preview_scorecard/`);
      setExamScorecardPreviewData(data);
      setStudioPassMark(data.pass_mark !== undefined && data.pass_mark !== null ? data.pass_mark : (data.pass_percentage ?? 50));
      setStudioPaperInstructions(data.instructions || '1. Read all instructions carefully before answering.\n2. Write clear, legible responses and show all calculation steps where applicable.\n3. Observe the compulsory and optional question rules indicated for each section.');
      setStudioSectionsConfig(
        Array.isArray(data.sections_config) && data.sections_config.length > 0
          ? data.sections_config
          : DEFAULT_SECTIONS_CONFIG
      );
      setStudioActiveSection('ALL');
      setEditingExamQId(null);
      setShowExamAddQ(false);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load exam studio & scorecard preview.');
    }
  };

  const handleSavePaperConfig = async (examId) => {
    if (!examId) return;
    setSavingPaperConfig(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await api.post(`/exams/${examId}/save_paper_config/`, {
        instructions: studioPaperInstructions,
        sections_config: studioSectionsConfig,
        pass_mark: parseFloat(studioPassMark || 50.0)
      });
      const updated = await api.get(`/exams/${examId}/preview_scorecard/`);
      setExamScorecardPreviewData(updated);
      setSuccessMsg('Exam paper instructions and section structure (Sections A, B, C) saved!');
      setShowStudioSectionsEditor(false);
      loadExamData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save exam paper configuration.');
    } finally {
      setSavingPaperConfig(false);
    }
  };

  const handleImageUploadForQuestion = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Image size must be under 5MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      setExamQEditForm(prev => ({
        ...prev,
        image_data: ev.target?.result || '',
        image_caption: prev.image_caption || file.name.replace(/\.[^/.]+$/, '')
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleParseTablePaste = () => {
    if (!tablePasteText.trim()) return;
    const lines = tablePasteText.trim().split(/\r?\n/).filter(l => l.trim());
    if (lines.length === 0) return;
    const delimiter = lines[0].includes('\t') ? '\t' : ',';
    const parsedRows = lines.map(line => line.split(delimiter).map(cell => cell.trim()));
    const headers = parsedRows[0] || ['Column 1', 'Column 2'];
    const rows = parsedRows.length > 1 ? parsedRows.slice(1) : [headers.map(() => '')];
    setExamQEditForm(prev => ({
      ...prev,
      table_data: {
        title: prev.table_data?.title || 'Data Table',
        headers,
        rows
      }
    }));
    setTablePasteText('');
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
      setErrorMsg('Question text / prompt is required.');
      return;
    }

    const qType = examQEditForm.question_type || 'mcq';
    const isMcq = qType === 'mcq';
    if (isMcq && (!examQEditForm.option_a?.trim() || !examQEditForm.option_b?.trim())) {
      setErrorMsg('Option A and Option B are required for Multiple Choice questions.');
      return;
    }

    const cleanSubParts = Array.isArray(examQEditForm.sub_parts)
      ? examQEditForm.sub_parts.filter(sp => sp && (sp.text?.trim() || sp.label?.trim())).map(sp => ({
        label: (sp.label || '').trim(),
        text: (sp.text || '').trim(),
        points: parseFloat(sp.points || 0)
      }))
      : [];

    const subPartsSum = cleanSubParts.reduce((acc, sp) => acc + (Number(sp.points) || 0), 0);
    const finalPoints = subPartsSum > 0 && (!examQEditForm.points || examQEditForm.points <= 1)
      ? subPartsSum
      : parseFloat(examQEditForm.points || 1.0);

    const payload = {
      section: (examQEditForm.section || 'A').toUpperCase(),
      question_number: (examQEditForm.question_number || '').trim(),
      question_type: qType,
      question_text: examQEditForm.question_text.trim(),
      points: finalPoints,
      guidelines: (examQEditForm.guidelines || '').trim(),
      option_a: isMcq ? (examQEditForm.option_a || '').trim() : '',
      option_b: isMcq ? (examQEditForm.option_b || '').trim() : '',
      option_c: isMcq ? (examQEditForm.option_c || '').trim() : '',
      option_d: isMcq ? (examQEditForm.option_d || '').trim() : '',
      correct_option: isMcq ? (examQEditForm.correct_option || 'A') : '',
      sub_parts: cleanSubParts,
      table_data: examQEditForm.table_data && Array.isArray(examQEditForm.table_data.headers) && examQEditForm.table_data.headers.length > 0
        ? examQEditForm.table_data
        : null,
      image_data: examQEditForm.image_data || '',
      image_caption: (examQEditForm.image_caption || '').trim(),
      formula_data: (examQEditForm.formula_data || '').trim(),
      allow_student_table: Boolean(examQEditForm.allow_student_table || qType === 'tabular'),
      allow_student_calculation: Boolean(examQEditForm.allow_student_calculation || qType === 'calculation'),
      allow_student_graph: Boolean(examQEditForm.allow_student_graph || qType === 'graph')
    };

    try {
      if (qId) {
        await api.patch(`/exam-questions/${qId}/`, payload);
        setSuccessMsg('Exam question updated in Studio successfully!');
      } else {
        await api.post(`/exams/${examId}/questions/`, payload);
        setSuccessMsg(`New question added to Section ${payload.section} in Exam Studio!`);
      }
      setEditingExamQId(null);
      setShowExamAddQ(false);
      resetStudioQuestionForm(payload.section);
      const updated = await api.get(`/exams/${examId}/preview_scorecard/`);
      setExamScorecardPreviewData(updated);
      if (selectedExam?.id === examId) {
        const qData = await api.get(`/exams/${examId}/questions/`);
        setQuestions(qData || []);
      }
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
    if (isExecutiveReadOnly || !canBuildExam) {
      setErrorMsg('Permission Denied: Only timetabled lecturers and administrators can set examination papers.');
      return;
    }
    const finalCourseIds = targetCourseIds.length > 0 ? targetCourseIds : (selectedCourse ? [parseInt(selectedCourse)] : []);
    if (isLecturer && !isAdmin && !selectedTimetableId) {
      setErrorMsg('Timetabled Slot Required: As a lecturer, you must select an assigned Exam Timetable slot to set an examination paper. Only System Administrators and Platform Coordinators can set exams without timetabling.');
      return;
    }
    if (!examTitle && !selectedCourseUnit && !selectedTimetableId) {
      setErrorMsg('Please select an Exam Timetable slot or Course Unit and enter an Exam Title.');
      return;
    }
    if (!isAdmin && examYearOfStudy === 0 && !selectedCourseUnit && !selectedTimetableId) {
      setErrorMsg('Only System Administrators can set exams for All Course Units & All Years (Year 0). Please select a timetabled course unit.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      let finalTitle = (examTitle || 'Final Examination').trim();
      const unitObj = courseUnits.find(u => String(u.id) === String(selectedCourseUnit));
      if (unitObj && unitObj.name && !finalTitle.toLowerCase().includes(unitObj.name.toLowerCase())) {
        finalTitle = `${finalTitle} - ${unitObj.name}`;
      }

      const primaryCourseId = selectedCourse ? parseInt(selectedCourse) : (finalCourseIds[0] ? parseInt(finalCourseIds[0]) : null);
      const extraCourses = finalCourseIds.filter(id => parseInt(id) !== primaryCourseId).map(id => parseInt(id));

      const payload = {
        title: finalTitle,
        timetable_id: selectedTimetableId ? parseInt(selectedTimetableId) : null,
        course: primaryCourseId,
        additional_courses: extraCourses,
        target_course_ids: finalCourseIds.map(id => parseInt(id)),
        course_unit: selectedCourseUnit ? parseInt(selectedCourseUnit) : null,
        additional_course_units: [],
        duration_minutes: parseInt(duration || 180),
        pass_mark: parseFloat(passMark || 50.0),
        year_of_study: parseInt(examYearOfStudy || 1),
        target_years: targetYears.length > 0 ? targetYears.map(y => parseInt(y)) : [parseInt(examYearOfStudy || 1)],
        semester: parseInt(examSemester || 1),
        academic_year: examAcademicYear || '2026/2027',
        // Only Admins & Platform Coordinators can set exams without approval or publish immediately
        is_active: isAdmin ? adminDirectPublish : false,
        is_published: isAdmin ? adminDirectPublish : false,
        is_approved_by_dean: isAdmin ? adminDirectApproval : false,
        without_approval: isAdmin ? adminDirectApproval : false,
        instructions: studioPaperInstructions || '1. Read all instructions carefully before answering.\n2. Write clear, legible responses and show all calculation steps where applicable.\n3. Observe the compulsory and optional question rules indicated for each section.',
        sections_config: DEFAULT_SECTIONS_CONFIG,
        scheduled_start: scheduledStart ? getUgandanISOString(scheduledStart) : null,
        due_date: dueDate ? getUgandanISOString(dueDate) : null,
        is_special: isSpecialExam,
        special_students: isSpecialExam ? specialStudentIds.map(id => parseInt(id)) : []
      };

      const created = await api.post('/exams/', payload);
      const createdExam = Array.isArray(created) ? created[0] : created;
      setSuccessMsg(
        isAdmin && (adminDirectApproval || adminDirectPublish)
          ? `Exam paper created successfully with Administrator Privileges (${adminDirectApproval ? 'Directly Approved' : ''}${adminDirectApproval && adminDirectPublish ? ' & ' : ''}${adminDirectPublish ? 'Live Published' : ''})!`
          : 'Exam paper saved as a DRAFT! Opening the Exam Building Studio — add your Sections (A, B, C), calculations, tables, or images, then click "Publish Exam" when ready for Faculty Dean approval.'
      );
      setExamTitle('');
      setSelectedTimetableId('');
      setSelectedCourse('');
      setTargetCourseIds([]);
      setTargetYears([]);
      setSelectedCourseUnit('');
      setTargetCourseUnitIds([]);
      setScheduledStart('');
      setDueDate('');
      setExamSemester('1');
      setExamAcademicYear('2026/2027');
      setIsSpecialExam(false);
      setSpecialStudentIds([]);
      await loadExamData();
      if (createdExam && createdExam.id) {
        setSelectedExam(createdExam);
        handlePreviewExamScorecard(createdExam);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create exam paper.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTxtCompanionImagesChange = (e) => {
    const files = Array.from(e.target.files || []);
    files.forEach(file => {
      if (file.size > 5 * 1024 * 1024) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const dataUrl = ev.target?.result;
        if (dataUrl) {
          setExamTxtImageMap(prev => ({
            ...prev,
            [file.name]: dataUrl
          }));
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const handleUploadTxtExam = async (e) => {
    e.preventDefault();
    if (!examTxtFile && !examTxtText.trim()) {
      setErrorMsg('Please select a .txt file or paste formatted question paper text.');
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
      if (examTxtImageMap && Object.keys(examTxtImageMap).length > 0) {
        formData.append('image_map', JSON.stringify(examTxtImageMap));
      }

      const targetExamObj = examScorecardPreviewData || selectedExam;

      if (examTxtMode === 'append' && targetExamObj) {
        if (isLecturer && targetExamObj.lecturer !== user?.id && targetExamObj.lecturer_name !== user?.username) {
          setErrorMsg('Permission Denied: You can only import questions into exams that you created.');
          setSubmitting(false);
          return;
        }
        if (isLecturer && targetExamObj.is_approved_by_dean) {
          setErrorMsg('Permission Denied: Approved exams cannot be modified by the lecturer.');
          setSubmitting(false);
          return;
        }
        const res = await api.post(`/exams/${targetExamObj.id}/import_txt_questions/`, formData);
        setSuccessMsg(res.detail || `Successfully imported ${res.questions_imported || res.count || 0} questions across Sections (${(res.sections_imported || ['A']).join(', ')}) into exam paper!`);
        setShowExamTxtModal(false);
        setExamTxtFile(null);
        setExamTxtText('');
        setExamTxtImageMap({});
        const qData = await api.get(`/exams/${targetExamObj.id}/questions/`);
        setQuestions(qData || []);
        if (examScorecardPreviewData && examScorecardPreviewData.id === targetExamObj.id) {
          const updatedPreview = await api.get(`/exams/${targetExamObj.id}/preview_scorecard/`);
          setExamScorecardPreviewData(updatedPreview);
          if (updatedPreview.instructions) setStudioPaperInstructions(updatedPreview.instructions);
          if (Array.isArray(updatedPreview.sections_config) && updatedPreview.sections_config.length > 0) {
            setStudioSectionsConfig(updatedPreview.sections_config);
          }
        }
        loadExamData();
      } else {
        if (isLecturer && !isAdmin && !examTxtTimetableId) {
          setErrorMsg('Timetabled Slot Required: As a lecturer, you must select an assigned Exam Timetable slot to create an examination from a question paper. Only System Administrators and Platform Coordinators can set exams without timetabling.');
          setSubmitting(false);
          return;
        }
        if (!examTxtCourseUnit && !examTxtTimetableId) {
          setErrorMsg('Please select a Timetable Slot or Course Unit for the new examination.');
          setSubmitting(false);
          return;
        }
        let txtTitle = (examTxtTitle || 'End of Semester Examination').trim();
        const cuObj = courseUnits.find(u => String(u.id) === String(examTxtCourseUnit));
        if (cuObj && cuObj.name && !txtTitle.toLowerCase().includes(cuObj.name.toLowerCase())) {
          txtTitle = `${txtTitle} - ${cuObj.name}`;
        }
        formData.append('title', txtTitle);
        if (examTxtTimetableId) formData.append('timetable_id', examTxtTimetableId);
        if (examTxtCourseUnit) formData.append('course_unit', examTxtCourseUnit);
        formData.append('exam_type', examTxtType);
        formData.append('duration_minutes', examTxtDuration);
        formData.append('pass_mark', parseFloat(examTxtPassMark || 50.0));
        formData.append('semester', examSemester || '1');
        formData.append('academic_year', examAcademicYear || '2026/2027');
        if (examTxtScheduledStart) formData.append('scheduled_start', examTxtScheduledStart);
        if (examTxtDueDate) formData.append('due_date', examTxtDueDate);
        if (isAdmin) {
          if (adminDirectApproval) formData.append('without_approval', 'true');
          if (adminDirectPublish) formData.append('is_published', 'true');
        }

        const res = await api.post('/exams/create_from_txt/', formData);
        const createdExam = res.exam || res;
        setSuccessMsg(res.detail || `Examination "${createdExam?.title || txtTitle}" created successfully with ${res.questions_count || 0} questions!`);
        setShowExamTxtModal(false);
        setExamTxtFile(null);
        setExamTxtText('');
        setExamTxtImageMap({});
        await loadExamData();
        if (createdExam && createdExam.id) {
          setSelectedExam(createdExam);
          handlePreviewExamScorecard(createdExam);
        }
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to import .txt exam paper. Check formatting.');
    } finally {
      setSubmitting(false);
    }
  };

  const SAMPLE_STUDIO_QUESTION_PAPER_TXT = `================================================================================
CLARKE INTERNATIONAL UNIVERSITY (CIU)
OFFICIAL EXAMINATION QUESTION PAPER UPLOAD TEMPLATE (.TXT)
================================================================================
PASS MARK: 50%
INSTRUCTIONS:
1. Attempt ALL questions in Section A and Section B.
2. Answer ANY TWO (2) questions from Section C.
3. Show all clinical calculations, formulas, and workings clearly.
================================================================================

================================================================================
SECTION A: MULTIPLE CHOICE QUESTIONS (20 MARKS)
SECTION INSTRUCTIONS: Attempt ALL questions in this section. Each question carries 2 marks.
================================================================================

Q1. [TYPE: mcq] [MARKS: 2] A patient correctly states their name but cannot identify the hospital or date. How should this be documented?
A. Alert and oriented ×3
B. Alert and oriented ×2
C. Disoriented
D. Confused
ANSWER: B

Q2. [TYPE: mcq] [MARKS: 2] A patient opens eyes only when painful stimuli is applied. This level of consciousness is:
A. Lethargic
B. Obtunded
C. Stuporous
D. Comatose
ANSWER: C

Q3. [TYPE: mcq] [MARKS: 2] Double vision (diplopia) indicates dysfunction of:
A. CN I
B. CN II
C. CN III, IV, or VI
D. CN VIII
ANSWER: C

================================================================================
SECTION B: CLINICAL CALCULATIONS & SHORT SCENARIOS (40 MARKS)
SECTION INSTRUCTIONS: Attempt ALL questions in this section. Show all formulas and intermediate calculation workings.
================================================================================

Q4. [TYPE: calculation] [MARKS: 20] A patient admitted to the trauma unit presents with spontaneous eye opening (Score 4), confused verbal response (Score 4), and localizes to painful stimuli (Score 5).
FORMULA: Glasgow Coma Scale (GCS) = Eye Opening (E) + Verbal Response (V) + Motor Response (M) | Head Injury Classification: Mild (13-15), Moderate (9-12), Severe (3-8)
(a) Calculate the total Glasgow Coma Scale (GCS) score for this patient showing the sub-score summation. [10 marks]
(b) Based on the calculated GCS, classify the severity of head injury and recommend initial monitoring frequency. [10 marks]
ALLOW_STUDENT_CALCULATION: YES
MARKING GUIDE: Award 5 marks for formula; 5 marks for total score (4+4+5 = 13); 5 marks for classification (Mild Traumatic Brain Injury); 5 marks for monitoring protocol (neurological observations every 30 minutes).

Q5. [TYPE: calculation] [MARKS: 20] In a pediatric emergency room, a 4-year-old child weighing 16 kg requires intravenous Ceftriaxone for severe pneumonia. The recommended dose is 75 mg/kg/day administered in two divided doses.
FORMULA: Daily Dose (mg) = Patient Weight (kg) × Dosage Rate (mg/kg/day) | Single Dose (mg) = Daily Dose ÷ Number of Doses per Day
(a) Calculate the total daily dosage of Ceftriaxone in milligrams (mg) for this patient. [10 marks]
(b) Compute the exact dose to be administered every 12 hours. [10 marks]
ALLOW_STUDENT_CALCULATION: YES
MARKING GUIDE: Award 10 marks for daily dose: 16 kg × 75 mg/kg = 1,200 mg/day; 10 marks for single dose: 1,200 mg ÷ 2 = 600 mg IV every 12 hours.

================================================================================
SECTION C: STRUCTURED CASE SCENARIOS & CLINICAL ESSAYS (40 MARKS)
SECTION INSTRUCTIONS: Answer ANY TWO (2) questions from this section. Each question carries 20 marks.
================================================================================

Q6. [TYPE: structured] [MARKS: 20] Describe the systematic Primary Trauma Survey (ABCDE approach) applied during the golden hour of major polytrauma management.
(a) Explain the key clinical priorities and immediate life-saving interventions for Airway, Breathing, and Circulation. [10 marks]
(b) Outline the evaluation of Disability (neurological status) and Exposure/Environmental control. [10 marks]
MARKING GUIDE: Award 3.5 marks each for Airway/C-spine, Breathing/Ventilation, and Circulation/Hemorrhage control (10 marks); 5 marks for Disability assessment using AVPU/GCS and 5 marks for hypothermia prevention/exposure (10 marks).

Q7. [TYPE: structured] [MARKS: 20] Discuss institutional clinical governance, infection prevention, and patient consent frameworks required when managing acute healthcare transitions.
(a) Explain four (4) core principles of informed patient consent in emergency and elective care. [10 marks]
(b) Evaluate universal standard infection control precautions and personal protective equipment (PPE) protocols in preventing nosocomial transmission. [10 marks]
MARKING GUIDE: Award 2.5 marks for each informed consent element: competence, disclosure, understanding, and voluntariness (10 marks); 5 marks for 5 moments of hand hygiene and 5 marks for PPE selection and disposal (10 marks).`;

  const downloadSampleAikenExam = () => {
    const blob = new Blob([SAMPLE_STUDIO_QUESTION_PAPER_TXT], { type: 'text/plain;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'CIU_Sample_Question_Paper_Template.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
    showToastSuccess('CIU Question Paper Template (.TXT) downloaded with sample tables, formulas, and diagrams.', 'Template Downloaded');
  };

  const handleSelectExamForQuestions = async (exam) => {
    setSelectedExam(exam);
    setActiveTab('studio');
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
        if (q.question_type !== 'mcq') {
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

  const handleOpenNewTimetableModal = () => {
    setEditingTimetableId(null);
    const defaultFacId = isFacultyAdmin && user?.faculty ? user.faculty : (faculties[0]?.id || '');
    setTtFormData({
      faculty: defaultFacId,
      course: '',
      additional_courses: [],
      course_unit: '',
      lecturer: '',
      semester: 1,
      academic_year: '2026/2027',
      year_of_study: 1,
      title: '',
      exam_date: '',
      start_time: '09:00',
      end_time: '12:00',
      venue: 'Main Examination Hall',
      invigilator: ''
    });
    setShowTimetableModal(true);
  };

  const handleOpenEditTimetable = (tt) => {
    setEditingTimetableId(tt.id);
    const extraCourses = (tt.additional_courses || []).map(c => typeof c === 'object' ? c.id : c);
    setTtFormData({
      faculty: tt.faculty || '',
      course: tt.course || '',
      additional_courses: extraCourses,
      course_unit: tt.course_unit || '',
      lecturer: tt.lecturer || '',
      semester: tt.semester ?? 1,
      academic_year: tt.academic_year || '2026/2027',
      year_of_study: tt.year_of_study ?? 1,
      title: tt.title || '',
      exam_date: tt.exam_date || '',
      start_time: String(tt.start_time || '09:00').slice(0, 5),
      end_time: String(tt.end_time || '12:00').slice(0, 5),
      venue: tt.venue || 'Main Examination Hall',
      invigilator: tt.invigilator || ''
    });
    setShowTimetableModal(true);
  };

  const handleCreateExamTimetable = async (e) => {
    e.preventDefault();
    if (!canCreateTimetable) return;
    if (!ttFormData.faculty || !ttFormData.course || !ttFormData.title || !ttFormData.exam_date) {
      setErrorMsg('Faculty, Course, Title, and Exam Date are required.');
      return;
    }
    if (timetableTiming?.isBehind) {
      setErrorMsg(`Cannot save timetable slot: Stop time (${ttFormData.end_time}) is earlier than start time (${ttFormData.start_time}). Exam cannot end before it begins.`);
      return;
    }
    if (timetableTiming?.isEqual) {
      setErrorMsg('Cannot save timetable slot: Stop time cannot be identical to start time. Exam duration must be greater than 0 minutes.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        faculty: parseInt(ttFormData.faculty),
        course: parseInt(ttFormData.course),
        additional_courses: (ttFormData.additional_courses || []).map(id => parseInt(id)),
        course_unit: ttFormData.course_unit ? parseInt(ttFormData.course_unit) : null,
        lecturer: ttFormData.lecturer ? parseInt(ttFormData.lecturer) : null,
        semester: parseInt(ttFormData.semester ?? 1),
        academic_year: ttFormData.academic_year || '2026/2027',
        year_of_study: parseInt(ttFormData.year_of_study ?? 1),
        title: ttFormData.title,
        exam_date: ttFormData.exam_date,
        start_time: ttFormData.start_time.length === 5 ? `${ttFormData.start_time}:00` : ttFormData.start_time,
        end_time: ttFormData.end_time.length === 5 ? `${ttFormData.end_time}:00` : ttFormData.end_time,
        venue: ttFormData.venue,
        invigilator: ttFormData.invigilator ? parseInt(ttFormData.invigilator) : (ttFormData.lecturer ? parseInt(ttFormData.lecturer) : null)
      };
      if (editingTimetableId) {
        await api.patch(`/exam-timetables/${editingTimetableId}/`, payload);
        setSuccessMsg('Exam timetable slot updated successfully!');
      } else {
        await api.post('/exam-timetables/', payload);
        setSuccessMsg('Exam timetable entry published successfully with assigned lecturer!');
      }
      setShowTimetableModal(false);
      setEditingTimetableId(null);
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
    const targetExam = exams.find(e => e.id === examId);
    if (user?.role === 'student' && targetExam) {
      if (!targetExam.is_approved_by_dean && targetExam.review_status !== 'approved') {
        setErrorMsg('Exam Access Denied: This examination is pending approval from the Faculty Dean and is not yet available.');
        return;
      }
      const nowMs = Date.now();
      if (targetExam.due_date && new Date(targetExam.due_date).getTime() < nowMs) {
        setErrorMsg('Exam Access Denied: The deadline for submitting this exam has passed.');
        return;
      }
      if (targetExam.scheduled_start && targetExam.duration_minutes) {
        const stopTimeMs = new Date(targetExam.scheduled_start).getTime() + (targetExam.duration_minutes + 3) * 60 * 1000;
        if (nowMs > stopTimeMs) {
          setErrorMsg('Exam Access Denied: The examination period has expired.');
          return;
        }
      }
    }

    // Tuition Fee Gate Check: Must have 100% full tuition clearance (EXAMS API, active Temp Override, or manual >= 100%)!
    const isExamGateOff = clearanceGateSetting?.is_exam_100_gate_enabled === false ||
      String(clearanceGateSetting?.is_exam_100_gate_enabled) === 'false' ||
      user?.is_exam_100_gate_enabled === false ||
      String(user?.is_exam_100_gate_enabled) === 'false';
    const tuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
    const isExamCleared = isExamGateOff || Boolean(user?.is_exam_cleared) || (tuitionPaid >= 100.0) || Boolean(user?.is_temp_cleared && (user?.temp_clearance_info?.clearance_type === 'both' || user?.temp_clearance_info?.clearance_type === 'exams' || !user?.temp_clearance_info));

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
  const activeFacultiesList = (isLecturer || user?.role === 'student' || isDean || isFacultyAdmin || isFacultySecretary) ? scopedFaculties : faculties;

  const examsFiltered = exams.filter(e => {
    // Admins and Deans can filter by approval status
    if (isAdmin || isDean) {
      if (selectedApprovalFilter === 'Approved' && !e.is_approved_by_dean && !e.is_approved) {
        return false;
      }
      if (selectedApprovalFilter === 'Pending' && (e.is_approved_by_dean || e.is_approved)) {
        return false;
      }
    }

    if (isAdmin) {
      if (selectedTimetablingFilter === 'Timetabled' && (e.is_without_timetabling || (!e.timetable_id && !e.has_timetable))) {
        return false;
      }
      if (selectedTimetablingFilter === 'Untimetabled' && !(e.is_without_timetabling || (!e.timetable_id && !e.has_timetable))) {
        return false;
      }
    } else if (isDean) {
      // Deans can view approved exams as well as published exams awaiting Dean approval in their assigned faculty
      if (!e.is_approved_by_dean && !e.is_approved && !e.is_published) {
        const isAuthor = isLecturer && (e.lecturer === user?.id || e.lecturer_name === user?.username);
        if (!isAuthor) return false;
      }
    } else {
      // Non-admins, non-deans cannot view untimetabled exams (unless special exam for student or own exam)
      const hasTimetable = e.has_timetable || !!e.timetable_id;
      if (!hasTimetable && !e.is_special) {
        const isAuthor = isLecturer && (e.lecturer === user?.id || e.lecturer_name === user?.username);
        if (!isAuthor) return false;
      }
      // Non-admins, non-deans cannot view unapproved exams (unless authoring lecturer)
      if (!e.is_approved_by_dean && !e.is_approved) {
        const isAuthor = isLecturer && (e.lecturer === user?.id || e.lecturer_name === user?.username);
        if (!isAuthor) return false;
      }
    }

    const fCode = e.faculty_code || (courses.find(c => c.id === e.course)?.faculty_code);
    if (user?.role === 'student') {
      if (!e.is_active && !e.is_published) return false;
      if (!e.is_approved_by_dean && !e.is_approved) return false;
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
      // Respective semester check
      const sem = e.semester ?? e.course_unit_semester;
      if (sem && sem !== 0 && studentSem && sem !== studentSem) {
        return false;
      }
      // Year of study check
      const yr = e.year_of_study ?? e.course_unit_year_of_study;
      if (yr && yr !== 0 && studentYear && yr !== studentYear) {
        return false;
      }
      // Academic year check
      if (user?.academic_year && e.academic_year && e.academic_year !== 'All' && e.academic_year.toLowerCase() !== user.academic_year.toLowerCase()) {
        return false;
      }
    }

    if (isLecturer) {
      if (scopedFaculties.length > 0 && !scopedFaculties.some(f => f.code === fCode || f.id === e.faculty_id)) {
        return false;
      }
      const isCourseScoped = (assignedCourses || []).some(c => c.id === e.course || c.code === e.course_code || (e.additional_courses && e.additional_courses.includes(c.id))) ||
        courseUnits.some(u => (u.id === e.course_unit || (e.additional_course_units && e.additional_course_units.includes(u.id))) && (u.lecturer_details?.some(l => l.id === user.id) || u.lecturers?.includes(user.id)));
      if (!isCourseScoped) {
        return false;
      }
    }
    if (isFacultyAdmin || isFacultySecretary) {
      if (scopedFaculties.length > 0 && !scopedFaculties.some(f => f.code === fCode || f.id === e.faculty_id)) {
        return false;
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

  const facultyCourseTree = useMemo(() => {
    return activeFacultiesList.map(fac => {
      const facCourses = courses.filter(c => c.faculty === fac.id || c.faculty_code === fac.code);
      const courseGroups = facCourses.map(course => {
        const courseExams = examsFiltered.filter(e => {
          return e.course === course.id || e.course_code === course.code || (e.additional_courses && e.additional_courses.includes(course.id));
        });
        return { course, exams: courseExams };
      }).filter(cg => cg.exams.length > 0 || !examSearchQuery);

      const directFacExams = examsFiltered.filter(e => {
        const fCode = e.faculty_code || (courses.find(c => c.id === e.course)?.faculty_code);
        return fCode === fac.code;
      });

      return {
        faculty: fac,
        courses: courseGroups,
        totalExams: directFacExams.length
      };
    }).filter(fg => fg.totalExams > 0 || !examSearchQuery);
  }, [activeFacultiesList, courses, examsFiltered, examSearchQuery]);

  const isExamGateOff = clearanceGateSetting?.is_exam_100_gate_enabled === false ||
    String(clearanceGateSetting?.is_exam_100_gate_enabled) === 'false' ||
    user?.is_exam_100_gate_enabled === false ||
    String(user?.is_exam_100_gate_enabled) === 'false';
  const studentTuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
  const isStudentExamCleared = isExamGateOff || Boolean(user?.is_exam_cleared) || (studentTuitionPaid >= 100.0) || Boolean(user?.is_temp_cleared && (user?.temp_clearance_info?.clearance_type === 'both' || user?.temp_clearance_info?.clearance_type === 'exams' || !user?.temp_clearance_info));

  const EXAMS_PER_PAGE = 20;
  const totalExamPages = Math.max(1, Math.ceil(examsFiltered.length / EXAMS_PER_PAGE));
  const safeExamPage = Math.min(examCatalogPage, totalExamPages);
  const paginatedFilteredExams = examsFiltered.slice((safeExamPage - 1) * EXAMS_PER_PAGE, safeExamPage * EXAMS_PER_PAGE);

  return (
    <div className="space-y-8 animate-fade-in w-full">

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-bold text-slate-800">CIU Final Examination &amp; Proctoring Center</h2>
          <p className="text-slate-500 text-xs font-medium">Academic Registrar timetables, faculty exam papers, live anti-cheat proctoring, and fee gates.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">

          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${proctoringSetting.is_proctoring_enabled ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            <span className="w-2.5 h-2.5 rounded-full bg-red-600"></span>
            <span className="text-xs font-extrabold uppercase">
              {proctoringSetting.is_proctoring_enabled ? 'Live Proctoring: ACTIVE' : 'Live Proctoring: OFF'}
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
                title="Toggle whether 3 tab switches automatically submit the candidate paper"
              >
                Toggle
              </button>
            )}
          </div>

          {/* View Mode Toggle: Flat Catalog vs Grouped by Faculty & Course */}
          {user?.role !== 'student' && (
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setExamViewMode('flat')}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${examViewMode === 'flat' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                📋 Flat Table
              </button>
              <button
                type="button"
                onClick={() => setExamViewMode('grouped')}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${examViewMode === 'grouped' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                🏢 Grouped by Faculty &amp; Course
              </button>
            </div>
          )}

          {activeTab === 'studio' && (
            <button
              type="button"
              onClick={() => setActiveTab('exams')}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 transition-all flex items-center space-x-1.5 cursor-pointer"
              title="Return to Examination Papers list"
            >
              <span>← View Examination Papers</span>
            </button>
          )}

          {canBuildExam && !isExecutiveReadOnly && activeTab !== 'studio' && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('studio');
                const availableSlot = myTimetableSlots.find(s => !s.exam && !exams.some(e => e.id === s.exam));
                if (availableSlot && !selectedTimetableId) {
                  applyTimetableSlotToExamForm(availableSlot);
                }
              }}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <span>➕ Create Exam</span>
            </button>
          )}

          {canEditExamStudio && !isExecutiveReadOnly && examsFiltered.length > 0 && activeTab !== 'studio' && (
            <button
              type="button"
              onClick={() => {
                const targetExam = selectedExam || examsFiltered.find(e => !isLecturer || e.lecturer === user?.id || e.lecturer_name === user?.username) || examsFiltered[0];
                if (targetExam) {
                  setSelectedExam(targetExam);
                }
                setActiveTab('studio');
              }}
              className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white text-xs font-extrabold rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <span>✍️ Exam Studio</span>
            </button>
          )}

          {canCreateTimetable && !isExecutiveReadOnly && (
            <button
              type="button"
              onClick={handleOpenNewTimetableModal}
              className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
            >
              🗓️ + Create Exam Timetable
            </button>
          )}

          <div className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-xs text-emerald-800 font-bold uppercase">
            {user.role === 'faculty_admin' ? 'Faculty Secretary' : user.role.replace('_', ' ')}
          </div>
        </div>
      </div>

      {errorMsg && (
        <AlertBanner
          type={errorMsg.toLowerCase().includes('denied') || errorMsg.toLowerCase().includes('fail') || errorMsg.toLowerCase().includes('clearance') || errorMsg.toLowerCase().includes('500') || errorMsg.toLowerCase().includes('blocked') ? 'critical' : 'warning'}
          title="Attention / Action Notice"
          message={errorMsg}
          onClose={() => setErrorMsg('')}
        />
      )}

      {successMsg && (
        <AlertBanner
          type="success"
          title="Operation Completed"
          message={successMsg}
          onClose={() => setSuccessMsg('')}
        />
      )}

      {/* Navigation Tabs Bar */}
      <div className="flex items-center space-x-2 sm:space-x-4 overflow-x-auto border-b border-slate-200 pb-0">
        <button
          type="button"
          onClick={() => setActiveTab('exams')}
          className={`pb-3 text-xs sm:text-sm font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${activeTab === 'exams'
            ? 'border-brand-light text-brand-dark'
            : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
        >
          <span>📝 Examination Papers</span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${activeTab === 'exams' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
            }`}>
            {examsFiltered.length}
          </span>
        </button>
        {(canBuildExam || canEditExamStudio) && !isExecutiveReadOnly && (
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className={`pb-3 text-xs sm:text-sm font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${activeTab === 'studio'
              ? 'border-brand-light text-brand-dark'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <span>✍️ Exam Studio</span>
            {selectedExam ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200 truncate max-w-[140px]">
                {selectedExam.course_code || selectedExam.code || selectedExam.title}
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                New
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('timetables')}
          className={`pb-3 text-xs sm:text-sm font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${activeTab === 'timetables'
            ? 'border-brand-light text-brand-dark'
            : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
        >
          <span>📅 Academic Registrar Exam Timetable</span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${activeTab === 'timetables' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
            }`}>
            {filteredExamTimetables.length}
          </span>
        </button>
        {isStaff && (
          <button
            type="button"
            onClick={() => setActiveTab('proctoring')}
            className={`pb-3 text-xs sm:text-sm font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${activeTab === 'proctoring'
              ? 'border-brand-light text-brand-dark'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <span>🎥 Live Proctoring Monitor</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${activeTab === 'proctoring' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
              }`}>
              {liveProctorFeeds.length}
            </span>
          </button>
        )}
        {isStaff && (
          <button
            type="button"
            onClick={() => setActiveTab('submissions')}
            className={`pb-3 text-xs sm:text-sm font-extrabold border-b-2 transition-all flex items-center space-x-2 shrink-0 cursor-pointer ${activeTab === 'submissions'
              ? 'border-brand-light text-brand-dark'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <span>📊 Exam Submissions</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${activeTab === 'submissions' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
              }`}>
              {allAttempts.length}
            </span>
          </button>
        )}
      </div>

      {/* Exam Filters Toolbar (Placed Below Tabs to Prevent Squeezed Buttons) */}
      {activeTab === 'exams' && (
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Search Input */}
            <div className="flex items-center space-x-2 flex-1 min-w-[240px] max-w-md">
              <span className="text-slate-400 text-sm">🔍</span>
              <input
                type="text"
                placeholder="Search exams, courses, lecturers..."
                value={examSearchQuery}
                onChange={(e) => setExamSearchQuery(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs rounded-xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-brand-light w-full font-medium"
              />
              {examSearchQuery && (
                <button
                  type="button"
                  onClick={() => setExamSearchQuery('')}
                  className="text-slate-400 hover:text-slate-600 font-bold text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {/* View Mode Toggle & Counter */}
            <div className="flex items-center gap-3">
              <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
                <button
                  type="button"
                  onClick={() => setExamViewMode('flat')}
                  className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${examViewMode === 'flat' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  📋 Flat Table
                </button>
                <button
                  type="button"
                  onClick={() => setExamViewMode('grouped')}
                  className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${examViewMode === 'grouped' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  🏢 Grouped by Faculty &amp; Course
                </button>
              </div>

              <span className="text-xs text-slate-400 font-medium whitespace-nowrap">
                Showing <strong className="text-slate-700">{examsFiltered.length}</strong> of {exams.length} exams
              </span>
            </div>
          </div>

          {/* Sub-Filters: Faculty, Course, Course Unit, Semester, Year, Status, Date, Timetabling, Approval */}
          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 text-xs">
            {isStaff && (
              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Faculty:</span>
                <select
                  value={selectedFacultyFilter}
                  onChange={(e) => {
                    setSelectedFacultyFilter(e.target.value);
                    setSelectedCourseFilter('All');
                    setSelectedCourseUnitFilter('All');
                  }}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Faculties ({activeFacultiesList.length})</option>
                  {activeFacultiesList.map(f => (
                    <option key={f.id} value={f.code}>[{f.code}] {f.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Course Filter */}
            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Course:</span>
              <select
                value={selectedCourseFilter}
                onChange={(e) => {
                  setSelectedCourseFilter(e.target.value);
                  setSelectedCourseUnitFilter('All');
                }}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light max-w-xs"
              >
                <option value="All">All Courses ({filteredCoursesDropdown.length})</option>
                {filteredCoursesDropdown.map(c => (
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
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light max-w-xs"
              >
                <option value="All">All Units ({filteredUnitsDropdown.length})</option>
                {filteredUnitsDropdown.map(u => (
                  <option key={u.id} value={u.id}>[{u.code}] {u.name}</option>
                ))}
              </select>
            </div>

            {/* Academic Year Filter */}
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

            {/* Semester Filter */}
            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase">Sem:</span>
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

            {isAdmin && (
              <div className="flex items-center space-x-1.5 bg-indigo-50/80 px-2 py-0.5 rounded-lg border border-indigo-200">
                <span className="text-[11px] font-extrabold text-indigo-900 uppercase">⚡ Timetabling:</span>
                <select
                  value={selectedTimetablingFilter}
                  onChange={(e) => setSelectedTimetablingFilter(e.target.value)}
                  className="bg-white border border-indigo-200 text-indigo-950 text-xs font-bold rounded-md px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-indigo-400 cursor-pointer"
                >
                  <option value="All">All Timetabling</option>
                  <option value="Timetabled">📅 Timetabled</option>
                  <option value="Untimetabled">⚡ Untimetabled (Admin Only)</option>
                </select>
              </div>
            )}

            {/* Approval Filter (Admins & Deans) */}
            {(isAdmin || isDean) && (
              <div className="flex items-center space-x-1.5 bg-emerald-50/80 px-2 py-0.5 rounded-lg border border-emerald-200">
                <span className="text-[11px] font-extrabold text-emerald-900 uppercase">🛡️ Approval:</span>
                <select
                  value={selectedApprovalFilter}
                  onChange={(e) => setSelectedApprovalFilter(e.target.value)}
                  className="bg-white border border-emerald-200 text-emerald-950 text-xs font-bold rounded-md px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-emerald-400 cursor-pointer"
                >
                  <option value="All">All Approvals</option>
                  <option value="Approved">✅ Approved</option>
                  <option value="Pending">⏳ Pending Dean Approval</option>
                </select>
              </div>
            )}

            {/* Reset Filters Button */}
            {(examSearchQuery || selectedFacultyFilter !== 'All' || selectedCourseFilter !== 'All' || selectedCourseUnitFilter !== 'All' || selectedSemesterFilter !== 'All' || selectedAcademicYearFilter !== 'All' || selectedExamStatusFilter !== 'All' || selectedDateFilter || selectedTimetablingFilter !== 'All' || selectedApprovalFilter !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setExamSearchQuery('');
                  if (!(['lecturer', 'student', 'faculty_admin', 'dean'].includes(user?.role) && (user?.faculty_code || user?.faculty))) {
                    setSelectedFacultyFilter('All');
                  }
                  setSelectedCourseFilter('All');
                  setSelectedCourseUnitFilter('All');
                  setSelectedSemesterFilter('All');
                  setSelectedAcademicYearFilter('All');
                  setSelectedExamStatusFilter('All');
                  setSelectedDateFilter('');
                  setSelectedTimetablingFilter('All');
                  setSelectedApprovalFilter('All');
                }}
                className="px-2.5 py-1 text-red-600 bg-red-50 hover:bg-red-100 rounded-lg text-xs font-bold border border-red-200 cursor-pointer transition-all ml-auto"
              >
                ✕ Reset All Filters
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: EXAM PAPERS & MANAGEMENT */}
      {activeTab === 'exams' && (
        <div className="space-y-6 w-full">

          {user.role === 'student' ? (
            /* Student Well-Presented High-Density Exams List View */
            <div className="space-y-4">

              {/* Student Clearance Status Banner */}
              {isExamGateOff ? (
                <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-100/50 p-4 rounded-2xl border border-blue-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center space-x-3">
                    <span className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center text-lg font-bold shadow-sm">
                      ✓
                    </span>
                    <div>
                      <h4 className="font-extrabold text-slate-850 text-xs uppercase tracking-wider flex items-center space-x-2">
                        <span>100% Tuition Fee Clearance Gate Bypassed</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800 border border-blue-300">
                          Gate Turned Off by Admin
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-600 font-medium">
                        Institutional Administration has turned off the 100% tuition clearance gate. You are permitted to sit for all scheduled final examinations.
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Exams Clearance Gate</span>
                    <span className="font-extrabold text-xs text-blue-800 bg-white px-2.5 py-1 rounded-xl border border-blue-200 shadow-2xs inline-block">
                      Gate Disabled (Open)
                    </span>
                  </div>
                </div>
              ) : isStudentExamCleared ? (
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
                const studentExams = examsFiltered;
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
                                const isApproved = Boolean(examItem.is_approved_by_dean || examItem.review_status === 'approved');
                                const studentTuitionPaid = Number(user?.tuition_paid_percentage ?? user?.effective_tuition_percentage ?? 0);
                                const isExamCleared = isExamGateOff || (studentTuitionPaid >= 100.0) || Boolean(user?.is_exam_cleared) || Boolean(user?.is_temp_cleared && (user?.temp_clearance_info?.clearance_type === 'both' || user?.temp_clearance_info?.clearance_type === 'exams' || !user?.temp_clearance_info));

                                return (
                                  <Fragment key={examItem.id}>
                                    <tr
                                      className={`transition-all ${isExpanded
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
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-300" suppressHydrationWarning>
                                            🟢 Start: {formatUgandanTime(examItem.scheduled_start)}
                                          </span>
                                          {examItem.due_date && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-red-50 text-red-800 border border-red-300" suppressHydrationWarning>
                                              🔴 Stop: {formatUgandanTime(examItem.due_date)}
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td className="px-3 py-3 text-center">
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200 block">
                                          ⏱️ {examItem.duration_minutes}m
                                        </span>
                                        <span className="mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 block" title="Exam Pass Mark">
                                          🎯 {examItem.pass_mark ?? 50}% Pass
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
                                            className={`px-2 py-1 text-[10px] font-bold rounded-lg border transition-all cursor-pointer ${isExpanded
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
                                              disabled={!isApproved || (!examItem.is_active && !examItem.is_published) || examItem.questions_count === 0}
                                              className={`px-2.5 py-1 text-white text-[10px] font-bold rounded-lg shadow-xs transition-all disabled:opacity-50 cursor-pointer ${!isApproved ? 'bg-slate-400 cursor-not-allowed' : (!isExamCleared ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-light hover:bg-brand-medium')
                                                }`}
                                              title={!isApproved ? 'Pending approval from Faculty Dean' : (!isExamCleared ? '100% Tuition Clearance Required to sit for final exams' : 'Launch Examination')}
                                            >
                                              {!isApproved ? '⏳ Pending Approval' : (!isExamCleared ? '🔒 100% Clearance Req.' : 'Launch')}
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
                                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs">
                                              <div>
                                                <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                                                <span className="font-bold text-slate-800">{examItem.duration_minutes} Minutes</span>
                                              </div>
                                              <div>
                                                <span className="text-[10px] uppercase font-bold text-slate-400 block">Pass Mark</span>
                                                <span className="font-bold text-emerald-800">🎯 {examItem.pass_mark ?? 50}% Score</span>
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

              {/* High-Density Exams List Table or Grouped by Faculty & Course */}
              {loading ? (
                <TableSkeleton rows={8} cols={!isExecutiveReadOnly ? 9 : 8} />
              ) : examsFiltered.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                  <span className="text-3xl block">📋</span>
                  <p className="text-slate-700 font-bold text-sm">No examinations match your active filter criteria</p>
                  <p className="text-slate-500 text-xs">Try selecting a different faculty or course filter.</p>
                </div>
              ) : examViewMode === 'grouped' ? (
                <div className="space-y-4">
                  {facultyCourseTree.length === 0 ? (
                    <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-2">
                      <span className="text-3xl block">📋</span>
                      <p className="text-slate-700 font-bold text-sm">No examinations found under assigned faculties &amp; courses</p>
                    </div>
                  ) : (
                    facultyCourseTree.map(fGroup => (
                      <details key={fGroup.faculty.id} open className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden group">
                        <summary className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between cursor-pointer font-bold text-slate-900 text-xs select-none">
                          <div className="flex items-center gap-2">
                            <span className="text-base">🏢</span>
                            <span>{fGroup.faculty.name} ({fGroup.faculty.code})</span>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                            {fGroup.totalExams} Exam{fGroup.totalExams === 1 ? '' : 's'}
                          </span>
                        </summary>
                        <div className="p-4 space-y-3.5">
                          {fGroup.courses.length === 0 ? (
                            <p className="text-slate-400 text-xs italic py-2">No course-specific exams scheduled in this faculty.</p>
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
                                    {cGroup.exams.length} Exam{cGroup.exams.length === 1 ? '' : 's'}
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  {cGroup.exams.map(e => (
                                    <div key={e.id} className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2 text-xs">
                                      <div className="flex items-start justify-between gap-1.5">
                                        <span className="font-bold text-slate-900 block truncate" title={e.title}>{e.title}</span>
                                        <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase shrink-0 ${e.is_approved_by_dean ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                          {e.is_approved_by_dean ? 'Approved' : 'Pending Dean'}
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-slate-500">
                                        Unit: <strong className="text-slate-700">{e.course_unit_name || 'N/A'}</strong> · Lecturer: {e.lecturer_name || 'N/A'}
                                      </p>
                                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10.5px]">
                                        <span className="text-slate-400">Duration: {e.duration_minutes}m</span>
                                        <div className="flex items-center gap-1.5">
                                          {canEditExamStudio && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setSelectedExam(e);
                                                handlePreviewExamScorecard(e);
                                              }}
                                              className="px-2 py-0.5 bg-purple-50 text-purple-700 hover:bg-purple-100 rounded font-bold cursor-pointer"
                                            >
                                              Studio
                                            </button>
                                          )}
                                          {canApproveExam && !e.is_approved_by_dean && e.is_published && (
                                            <button
                                              type="button"
                                              onClick={() => handleToggleDeanApproval(e)}
                                              className="px-2 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-bold cursor-pointer"
                                            >
                                              Approve
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </details>
                    ))
                  )}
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
                                className={`transition-all ${isSelected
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
                                      className={`w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-400 ${isLecturer && !canManageThisExam ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer'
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
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-300" suppressHydrationWarning>
                                      🟢 Start: {formatUgandanTime(examItem.scheduled_start)}
                                    </span>
                                    {examItem.due_date && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-red-50 text-red-800 border border-red-300" suppressHydrationWarning>
                                        🔴 Stop: {formatUgandanTime(examItem.due_date)}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-3 text-center">
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200 block">
                                    ⏱️ {examItem.duration_minutes}m
                                  </span>
                                  <span className="mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 block" title="Exam Pass Mark">
                                    🎯 {examItem.pass_mark ?? 50}% Pass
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
                                    onClick={() => {
                                      handleSelectExamForQuestions(examItem);
                                      handlePreviewExamScorecard(examItem);
                                    }}
                                    className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 font-extrabold rounded-lg text-[10px] transition-all inline-flex items-center space-x-1 cursor-pointer shadow-2xs"
                                    title="Open Exam Building Studio & Question Paper"
                                  >
                                    <span>{canManageThisExam ? `✏️ Edit Paper (${examItem.questions_count} Qs)` : `📋 View Paper (${examItem.questions_count} Qs)`}</span>
                                  </button>
                                </td>
                                <td className="px-3 py-3 text-center">
                                  <div className="space-y-1">
                                    {examItem.is_published || examItem.is_active ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-900 border border-emerald-300 block">
                                        🟢 PUBLISHED
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 block">
                                        🟡 DRAFT
                                      </span>
                                    )}
                                    {isApproved ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300 block" title={examItem.approved_by_name ? `Approved by ${examItem.approved_by_name}` : 'Approved by Faculty Dean'}>
                                        ✅ Dean Approved
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 block">
                                        ⏳ Pending Dean
                                      </span>
                                    )}
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border block ${examItem.is_results_released ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-200 text-slate-600 border-slate-300'}`}>
                                      {examItem.is_results_released ? 'RELEASED' : 'WITHHELD'}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-center">
                                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openLiveStudentsModal(examItem)}
                                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[78px] bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-300 text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                      title="View attempting candidates live status (Started, Pending, Submitted)"
                                    >
                                      <span>👥 Candidates</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleExpandExam(examItem.id)}
                                      className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] text-[10.5px] font-bold rounded-xl border transition-all cursor-pointer shadow-2xs ${isExpanded
                                        ? 'bg-brand-dark text-white border-brand-dark'
                                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                        }`}
                                      title="Expand details and preview drawer"
                                    >
                                      <span>{isExpanded ? '▲ Hide' : '🔍 Preview'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePreviewExamScorecard(examItem)}
                                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[82px] bg-purple-700 hover:bg-purple-800 text-white text-[10.5px] font-extrabold rounded-xl transition-all cursor-pointer shadow-2xs"
                                      title={canManageThisExam ? 'Open Exam Building Studio to edit sections, questions, calculations, images & tables' : 'Preview Question Paper & Scorecard'}
                                    >
                                      <span>{canManageThisExam ? '✏️ Paper Qs' : '👁️ View Paper'}</span>
                                    </button>
                                    {!isExecutiveReadOnly && (
                                      <>
                                        {canManageThisExam && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => handleToggleExamPublish(examItem)}
                                              className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] text-[10.5px] font-extrabold rounded-xl transition-all cursor-pointer shadow-2xs ${examItem.is_active || examItem.is_published
                                                ? 'bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100'
                                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                                }`}
                                              title={examItem.is_active || examItem.is_published ? 'Revert exam to Draft' : 'Publish exam and submit for Faculty Dean approval'}
                                            >
                                              <span>{examItem.is_active || examItem.is_published ? '📁 Revert' : '🚀 Publish'}</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleOpenEditExamModal(examItem)}
                                              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[72px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10.5px] font-bold rounded-xl transition-all border border-emerald-300 cursor-pointer shadow-2xs"
                                              title="Edit exam schedule & details"
                                            >
                                              <span>⚙️ Edit</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteExam(examItem)}
                                              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[72px] bg-red-50 hover:bg-red-100 text-red-700 text-[10.5px] font-bold rounded-xl transition-all border border-red-300 cursor-pointer shadow-2xs"
                                              title="Delete exam paper"
                                            >
                                              <span>🗑️ Delete</span>
                                            </button>
                                          </>
                                        )}
                                        {canApproveExam && (
                                          <button
                                            type="button"
                                            onClick={() => handleToggleDeanApproval(examItem)}
                                            disabled={!examItem.is_published && !examItem.is_active && !isApproved}
                                            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[82px] text-[10.5px] font-extrabold rounded-xl transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs ${isApproved
                                              ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                                              : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                                              }`}
                                            title={
                                              !examItem.is_published && !examItem.is_active && !isApproved
                                                ? 'Draft exam: Author must publish before Faculty Dean approval'
                                                : isApproved
                                                  ? 'Revoke Faculty Dean Approval'
                                                  : 'Approve Published Examination Paper (Faculty Dean)'
                                            }
                                          >
                                            <span>{isApproved ? '↩️ Revoke' : '✅ Approve'}</span>
                                          </button>
                                        )}
                                        {isRegistrarOrStaff && (
                                          <button
                                            type="button"
                                            onClick={() => handleReleaseExamResults(examItem.id)}
                                            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs ${examItem.is_results_released
                                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200'
                                              : 'bg-brand-light hover:bg-brand-medium text-white'
                                              }`}
                                            title={examItem.is_results_released ? 'Withhold exam results' : 'Release exam results to students'}
                                          >
                                            <span>{examItem.is_results_released ? '🔒 Withhold' : '📢 Release'}</span>
                                          </button>
                                        )}
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadExamTxt(examItem)}
                                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                      title="Download Exam Question Paper (.txt format)"
                                    >
                                      <span>📄 Aiken TXT</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => downloadResultsCSV(examItem.id)}
                                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-w-[76px] bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[10.5px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                                      title="Export Results CSV"
                                    >
                                      <span>📊 Results CSV</span>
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
                                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => handlePreviewExamScorecard(examItem)}
                                            className="px-3 py-1.5 bg-purple-700 hover:bg-purple-800 text-white font-extrabold rounded-xl text-xs transition-all cursor-pointer shadow-xs"
                                          >
                                            {canManageThisExam ? '✏️ Open Exam Building Studio' : '👁️ Preview Question Paper'}
                                          </button>
                                          {canApproveExam && (
                                            <button
                                              type="button"
                                              onClick={() => handleToggleDeanApproval(examItem)}
                                              disabled={!examItem.is_published && !examItem.is_active && !isApproved}
                                              className={`px-3 py-1.5 font-extrabold rounded-xl text-xs transition-all cursor-pointer disabled:opacity-50 ${isApproved
                                                ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                                                : 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-xs'
                                                }`}
                                            >
                                              {isApproved ? '↩️ Revoke Dean Approval' : '✅ Approve Exam (Dean)'}
                                            </button>
                                          )}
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
                                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Publication Status</span>
                                          <span className={`font-bold ${examItem.is_published || examItem.is_active ? 'text-emerald-700' : 'text-amber-700'}`}>
                                            {examItem.is_published || examItem.is_active ? '🟢 Published by Author' : '🟡 Saved as Draft'}
                                          </span>
                                        </div>
                                        <div>
                                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Faculty Dean Approval</span>
                                          <span className={`font-bold ${isApproved ? 'text-emerald-700' : 'text-amber-700'}`}>
                                            {isApproved ? `✅ Approved (${examItem.approved_by_name || 'Dean'})` : '⏳ Pending Faculty Dean Approval'}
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
                                        <div>
                                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Pass Requirement</span>
                                          <span className="font-bold text-emerald-800">🎯 {examItem.pass_mark ?? 50}% Score</span>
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
                                            ✏️ Open Exam Studio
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
      )}

      {/* DEDICATED TAB: EXAM STUDIO (Question Studio, Exam Creator & .TXT Studio) */}
      {(canBuildExam || canEditExamStudio) && !isExecutiveReadOnly && activeTab === 'studio' && (
        <div id="create-exam-studio-form" className="space-y-6 w-full animate-fade-in">
          {/* Exam Studio Top Navigation & Status Bar */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-purple-700 to-indigo-600 flex items-center justify-center text-white text-lg shadow-sm shrink-0">
                ✍️
              </div>
              <div>
                <h3 className="font-extrabold text-slate-850 text-sm flex items-center gap-2">
                  <span>CIU Examination Authoring Studio</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                    Dedicated Workspace
                  </span>
                </h3>
                <p className="text-slate-500 text-xs">
                  Create examination papers, author Section A/B/C/D questions, format tabular data, and configure pass marks.
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={() => setActiveTab('exams')}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center space-x-1"
                title="Return to Examination Papers list"
              >
                <span>← View Examination Papers</span>
              </button>
            </div>
          </div>

          {isLecturer && !isTimetabledLecturer && (
            <div className="bg-amber-50 border-2 border-amber-200 rounded-2xl p-5 space-y-2.5 text-xs text-amber-950 shadow-xs">
              <div className="flex items-center space-x-2">
                <span className="text-lg">🗓️</span>
                <h3 className="font-extrabold uppercase tracking-wide text-amber-900">
                  Timetabled Lecturer Authorization Required
                </h3>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Examinations can only be set by <strong>timetabled lecturers</strong> and <strong>system administrators</strong>. Once your Faculty Admin or Academic Registrar schedules your course unit on the Official Exam Timetable, your slot will appear here and automatically populate your exam details.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('timetables')}
                className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white font-bold rounded-xl text-[11px] transition-all cursor-pointer"
              >
                📅 View Official Exam Timetables ({examTimetables.length})
              </button>
            </div>
          )}

          {canBuildExam && !isExecutiveReadOnly && (
            <div className="green-card rounded-2xl p-6 space-y-4">
              <div className="border-b border-emerald-100 pb-2 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Create New Examination (Draft)</h3>
                  <p className="text-[10.5px] text-slate-500 font-medium">Details auto-picked from Exam Timetable · Saved as Draft until published</p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300">
                  🟡 Draft Mode
                </span>
              </div>
              <form onSubmit={handleCreateExam} className="space-y-3">
                {/* Official Exam Timetable Slot Selector */}
                <div className="p-3 bg-emerald-50/80 border-2 border-emerald-300 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-extrabold text-emerald-950 uppercase flex items-center gap-1.5">
                      <span>🗓️</span>
                      <span>{isAdmin ? 'Official Exam Timetable Slot (Optional for Admins/Coordinators - Set Without Timetabling)' : 'Pick from Official Exam Timetable *'}</span>
                    </label>
                    <span className="text-[10px] font-bold text-emerald-800 bg-white px-2 py-0.5 rounded border border-emerald-200">
                      {myTimetableSlots.length} Slot{myTimetableSlots.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <select
                    value={selectedTimetableId}
                    onChange={(e) => handleSelectTimetableForExam(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-lg text-xs font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">-- {isAdmin ? 'Optional: Select Scheduled Timetable Slot (or leave empty to Set Without Timetabling)' : 'Select Scheduled Exam Timetable Slot (Auto-Populates Details)'} --</option>
                    {myTimetableSlots.map((tt) => {
                      const slotTaken = Boolean(tt.exam) || exams.some(e => e.id === tt.exam);
                      return (
                        <option key={tt.id} value={tt.id} disabled={slotTaken}>
                          {slotTaken ? '✅ [Exam Already Set] ' : ''}[{tt.course_unit_code || tt.course_code}] {tt.course_unit_name || tt.title} — {tt.exam_date} ({String(tt.start_time || '').slice(0, 5)}-{String(tt.end_time || '').slice(0, 5)})
                        </option>
                      );
                    })}
                  </select>
                  {selectedTimetableId && (() => {
                    const activeTt = examTimetables.find(t => String(t.id) === String(selectedTimetableId));
                    if (!activeTt) return null;
                    return (
                      <div className="p-2.5 bg-white rounded-lg border border-emerald-200 text-[11px] space-y-1 text-slate-700 animate-fade-in">
                        <div className="flex items-center justify-between font-extrabold text-emerald-900 border-b border-slate-100 pb-1">
                          <span>✓ Auto-Picked from Exam Timetable</span>
                          <span className="font-mono text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">{activeTt.academic_year || '2026/2027'} · Sem {activeTt.semester || 1}</span>
                        </div>
                        <p><strong>Course Unit:</strong> [{activeTt.course_unit_code || activeTt.course_code}] {activeTt.course_unit_name || activeTt.course_name}</p>
                        <p><strong>Date &amp; Time:</strong> {activeTt.exam_date} · {String(activeTt.start_time || '').slice(0, 5)} to {String(activeTt.end_time || '').slice(0, 5)} ({activeTt.duration_minutes || duration} mins)</p>
                        <p><strong>Timetabled Lecturer:</strong> {activeTt.lecturer_name || (activeTt.assigned_lecturers_details || []).map(l => l.name).join(', ') || user?.username}</p>
                      </div>
                    );
                  })()}

                  {isAdmin && (
                    <div className="p-3 bg-indigo-50/90 border border-indigo-200 rounded-lg space-y-2 mt-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-extrabold text-indigo-900 uppercase flex items-center gap-1.5">
                          <span>⚡</span>
                          <span>Administrator Privileges (Set Without Timetabling &amp; Direct Approval)</span>
                        </span>
                        <span className="text-[10px] font-mono font-bold bg-indigo-200 text-indigo-900 px-2 py-0.5 rounded">ADMIN PRIVILEGE</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                        <label className="flex items-center space-x-2 text-slate-700 cursor-pointer font-medium p-1.5 bg-white rounded border border-indigo-100 hover:bg-indigo-50/50">
                          <input
                            type="checkbox"
                            checked={adminDirectApproval}
                            onChange={(e) => setAdminDirectApproval(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                          />
                          <div>
                            <span className="font-bold text-slate-800">Direct Approval</span>
                            <p className="text-[10px] text-slate-500">Auto-approve without waiting for Faculty Dean approval</p>
                          </div>
                        </label>
                        <label className="flex items-center space-x-2 text-slate-700 cursor-pointer font-medium p-1.5 bg-white rounded border border-indigo-100 hover:bg-indigo-50/50">
                          <input
                            type="checkbox"
                            checked={adminDirectPublish}
                            onChange={(e) => setAdminDirectPublish(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                          />
                          <div>
                            <span className="font-bold text-slate-800">Publish Immediately</span>
                            <p className="text-[10px] text-slate-500">Make live immediately (bypasses draft mode)</p>
                          </div>
                        </label>
                      </div>
                      {!selectedTimetableId && (
                        <p className="text-[11px] text-indigo-800 font-semibold flex items-center gap-1">
                          <span>ℹ️</span>
                          <span>No Timetable selected: this exam will be set <strong>Without Timetabling</strong> (Admin Exclusive).</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-slate-700 uppercase">Course Unit (Auto-Populated from Timetable) *</label>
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
                    <option value="">{isAdmin ? '-- All Course Units (System Admin Default) --' : '-- Select Timetabled Course Unit --'}</option>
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
                  <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Exam Title (Includes Course Unit Name) *</label>
                  <input
                    type="text"
                    value={examTitle}
                    onChange={(e) => setExamTitle(e.target.value)}
                    placeholder="e.g. Final Examination - Biostatistics"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Duration (Mins — Autocalculated)</label>
                    <input
                      type="number"
                      min="1"
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-900"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 text-xs font-bold uppercase mb-1">Pass Mark (%) *</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={passMark}
                      onChange={(e) => setPassMark(e.target.value)}
                      placeholder="50"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-900 focus:ring-1 focus:ring-brand-light"
                      required
                    />
                  </div>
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
                    <label className="block text-[11px] font-bold text-slate-700 uppercase">Scheduled Start &amp; Stop (Picked from Timetable)</label>
                    <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      🕒 Ugandan Time (UTC+3, EAT)
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded-xl border-2 border-emerald-400 bg-emerald-50/30">
                      <label className="block text-[10px] text-emerald-800 font-extrabold mb-1 flex items-center space-x-1">
                        <span>🟢</span>
                        <span>Start Date &amp; Time (EAT)</span>
                      </label>
                      <input
                        type="datetime-local"
                        value={scheduledStart}
                        onChange={(e) => handleScheduledStartChange(e.target.value)}
                        className="w-full px-2 py-1.5 bg-white border border-emerald-300 rounded text-xs font-bold text-emerald-950 focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div className="p-2 rounded-xl border-2 border-red-400 bg-red-50/30">
                      <label className="block text-[10px] text-red-800 font-extrabold mb-1 flex items-center space-x-1">
                        <span>🔴</span>
                        <span>Stop Date &amp; Time (EAT)</span>
                      </label>
                      <input
                        type="datetime-local"
                        value={dueDate}
                        onChange={(e) => handleDueDateChange(e.target.value)}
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
                                  className={`flex items-center justify-between p-1.5 rounded text-xs cursor-pointer transition-all ${specialStudentIds.includes(student.id)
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

                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[10.5px] text-slate-600 font-medium">
                  📌 <strong>Workflow:</strong> Confirmed creation saves this exam as a <strong>Draft</strong>. Build your Sections (A, B, C), calculations, images, and tables in the Studio, then click <strong>Publish Exam</strong> so your <strong>Faculty Dean</strong> can approve it.
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-extrabold uppercase tracking-wide rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <span>📝 Confirm &amp; Save Exam as Draft (Open Studio)</span>
                </button>
              </form>
            </div>
          )}

          {/* Question Bank Viewer & Scorecard Question Paper Preview */}
          {selectedExam && (
            <div className="green-card rounded-2xl p-6 space-y-4 animate-slide-up">
              <div className="flex flex-wrap justify-between items-center gap-2 border-b border-emerald-100 pb-2">
                <div className="space-y-0.5">
                  <h3 className="text-xs font-bold text-slate-800 uppercase flex items-center space-x-2">
                    <span>📋 Question Paper Studio ({selectedExam.title})</span>
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase ${selectedExam.is_published || selectedExam.is_active ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-900 border border-amber-300'}`}>
                      {selectedExam.is_published || selectedExam.is_active ? '🟢 Published' : '🟡 Draft'}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase ${selectedExam.is_approved_by_dean ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-slate-100 text-slate-700 border border-slate-300'}`}>
                      {selectedExam.is_approved_by_dean ? '✅ Dean Approved' : '⏳ Pending Dean Approval'}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[9.5px] font-black uppercase bg-blue-100 text-blue-900 border border-blue-300">
                      🎯 Pass Mark: {selectedExam.pass_mark ?? 50}%
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handlePreviewExamScorecard(selectedExam)}
                    className="px-3 py-1.5 bg-purple-700 hover:bg-purple-800 text-white text-xs font-extrabold rounded-lg shadow-sm transition-all cursor-pointer"
                  >
                    ✏️ Open Full Exam Studio (Sections A/B/C, Calc, Tables, Images)
                  </button>
                  {!isExecutiveReadOnly && (
                    <>
                      {(!isLecturer || !selectedExam.is_approved_by_dean) && (
                        <button
                          type="button"
                          onClick={() => handleToggleExamPublish(selectedExam)}
                          className={`px-2.5 py-1 text-xs font-extrabold rounded-lg shadow-sm transition-all cursor-pointer ${selectedExam.is_published || selectedExam.is_active
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                        >
                          {selectedExam.is_published || selectedExam.is_active ? '📁 Revert to Draft' : '🚀 Publish Exam'}
                        </button>
                      )}
                      {canApproveExam && (
                        <button
                          type="button"
                          onClick={() => handleToggleDeanApproval(selectedExam)}
                          disabled={!selectedExam.is_published && !selectedExam.is_active && !selectedExam.is_approved_by_dean}
                          className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold rounded-lg shadow-sm transition-all disabled:opacity-50 cursor-pointer"
                        >
                          {selectedExam.is_approved_by_dean ? '↩️ Revoke Approval' : '✅ Approve Exam (Dean)'}
                        </button>
                      )}
                      <button
                        onClick={() => handleOpenEditExamModal(selectedExam)}
                        className="px-2.5 py-1 bg-brand-light text-white hover:bg-brand-medium text-xs font-bold rounded-lg shadow-sm transition-all"
                        title="Save and edit exam dates, duration, title"
                      >
                        ⚙️ Settings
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
                  <p className="text-slate-400 text-xs py-4 text-center">No questions in this paper yet. Click &quot;Open Full Exam Studio&quot; above to add Sections A, B, C, calculations, images, or tables.</p>
                ) : (
                  questions.map((q, idx) => (
                    <div key={q.id} className="p-3.5 bg-white rounded-xl border border-emerald-200/80 shadow-sm text-xs space-y-2">
                      <div className="flex justify-between items-start border-b border-slate-100 pb-1.5 gap-2">
                        <div className="space-y-0.5 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-extrabold text-[10px]">
                              Section {q.section || 'A'}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-800 font-bold text-[10px] uppercase">
                              {q.question_type || 'mcq'} · {q.points || 1} Marks
                            </span>
                          </div>
                          <span className="font-bold text-slate-850 block">Q{q.question_number || idx + 1}: {q.question_text || q.text}</span>
                        </div>
                        {(!selectedExam.is_approved_by_dean || isAdmin) && !isExecutiveReadOnly && (
                          <button
                            type="button"
                            onClick={() => handleOpenQuestionInStudio(selectedExam, q)}
                            className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 font-extrabold rounded-lg text-[10px] border border-amber-300 cursor-pointer shrink-0"
                            title="Edit question in Studio to attach tables, formulas, and images"
                          >
                            ✏️ Edit &amp; Attach Tables/Images
                          </button>
                        )}
                      </div>
                      {(q.question_type || 'mcq') === 'mcq' && (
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
                      )}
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
                    placeholder="Quick-add MCQ prompt (or click 'Open Full Exam Studio' above for Sections A/B/C, calculations, tables & images)..."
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
                    Add Quick MCQ Question
                  </button>
                </form>
              )}
            </div>
          )}

        </div>
      )}

      {/* TAB 2: EXAM TIMETABLE (Faculty Admins, Academic Registrar & Authorised Staff) */}
      {activeTab === 'timetables' && (
        <div className="space-y-6">
          <div className="green-card p-4 rounded-2xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h3 className="font-bold text-slate-850 text-sm">Official Faculty &amp; Academic Registrar Examination Timetables</h3>
              <p className="text-slate-500 text-xs">Scheduled dates, course units, exam venues, and automatically populated assigned lecturers.</p>
            </div>
            {canCreateTimetable && !isExecutiveReadOnly && (
              <button
                type="button"
                onClick={handleOpenNewTimetableModal}
                className="px-4 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
              >
                🗓️ + Create Exam Timetable Slot
              </button>
            )}
          </div>

          {/* Academic Registrar Exam Timetable Filters Toolbar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Search Input */}
              <div className="flex items-center space-x-2 flex-1 min-w-[240px] max-w-md">
                <span className="text-slate-400 text-sm">🔍</span>
                <input
                  type="text"
                  placeholder="Search timetable slots, courses, venues, lecturers..."
                  value={ttSearchQuery}
                  onChange={(e) => setTtSearchQuery(e.target.value)}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs rounded-xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-brand-light w-full font-medium"
                />
                {ttSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setTtSearchQuery('')}
                    className="text-slate-400 hover:text-slate-600 font-bold text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* View Mode Switcher and Result Count */}
              <div className="flex items-center gap-3">
                <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setTtViewMode('cards')}
                    className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${ttViewMode === 'cards' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    🃏 Cards
                  </button>
                  <button
                    type="button"
                    onClick={() => setTtViewMode('flat')}
                    className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${ttViewMode === 'flat' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    📋 Flat Table
                  </button>
                </div>

                <span className="text-xs text-slate-400 font-medium whitespace-nowrap">
                  Showing <strong className="text-slate-700">{filteredExamTimetables.length}</strong> of {examTimetables.length} slots
                </span>
              </div>
            </div>

            {/* Filter Dropdowns: Academic Year, Faculty, Course, Lecturer */}
            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 text-xs">
              {/* Academic Year Filter */}
              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Year:</span>
                <select
                  value={ttAcademicYearFilter}
                  onChange={(e) => setTtAcademicYearFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Academic Years</option>
                  <option value="2026/2027">2026/2027</option>
                  <option value="2025/2026">2025/2026</option>
                  <option value="2024/2025">2024/2025</option>
                </select>
              </div>

              {/* Faculty Filter */}
              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Faculty:</span>
                <select
                  value={ttFacultyFilter}
                  onChange={(e) => {
                    setTtFacultyFilter(e.target.value);
                    setTtCourseFilter('All');
                  }}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light"
                >
                  <option value="All">All Faculties ({activeFacultiesList.length})</option>
                  {activeFacultiesList.map(f => (
                    <option key={f.id} value={f.code || f.id}>[{f.code}] {f.name}</option>
                  ))}
                </select>
              </div>

              {/* Course Filter */}
              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Course:</span>
                <select
                  value={ttCourseFilter}
                  onChange={(e) => setTtCourseFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light max-w-xs"
                >
                  <option value="All">All Courses ({filteredTtCoursesDropdown.length})</option>
                  {filteredTtCoursesDropdown.map(c => (
                    <option key={c.id} value={c.code || c.id}>[{c.code}] {c.name}</option>
                  ))}
                </select>
              </div>

              {/* Lecturer Filter */}
              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase">Lecturer:</span>
                <select
                  value={ttLecturerFilter}
                  onChange={(e) => setTtLecturerFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-brand-light max-w-xs"
                >
                  <option value="All">All Lecturers ({timetableLecturersList.length})</option>
                  {timetableLecturersList.map(l => (
                    <option key={l.id} value={l.id}>{l.name} (@{l.username})</option>
                  ))}
                </select>
              </div>

              {/* Reset Filters Button */}
              {(ttSearchQuery || ttFacultyFilter !== 'All' || ttCourseFilter !== 'All' || ttAcademicYearFilter !== 'All' || ttLecturerFilter !== 'All') && (
                <button
                  type="button"
                  onClick={() => {
                    setTtSearchQuery('');
                    setTtFacultyFilter('All');
                    setTtCourseFilter('All');
                    setTtAcademicYearFilter('All');
                    setTtLecturerFilter('All');
                  }}
                  className="px-2.5 py-1 text-red-600 bg-red-50 hover:bg-red-100 rounded-lg text-xs font-bold border border-red-200 cursor-pointer transition-all ml-auto"
                >
                  ✕ Reset All Filters
                </button>
              )}
            </div>
          </div>

          {filteredExamTimetables.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 space-y-3">
              <span className="text-3xl block">📅</span>
              <h4 className="font-bold text-slate-850 text-sm">No Timetable Slots Found</h4>
              <p className="text-slate-400 text-xs font-medium max-w-md mx-auto">
                No exam timetable slots match the selected academic year, faculty, course, lecturer, or search query.
              </p>
              {(ttSearchQuery || ttFacultyFilter !== 'All' || ttCourseFilter !== 'All' || ttAcademicYearFilter !== 'All' || ttLecturerFilter !== 'All') && (
                <button
                  type="button"
                  onClick={() => {
                    setTtSearchQuery('');
                    setTtFacultyFilter('All');
                    setTtCourseFilter('All');
                    setTtAcademicYearFilter('All');
                    setTtLecturerFilter('All');
                  }}
                  className="px-3.5 py-1.5 bg-brand-light text-white text-xs font-bold rounded-xl cursor-pointer"
                >
                  Reset Timetable Filters
                </button>
              )}
            </div>
          ) : ttViewMode === 'flat' ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                      <th className="px-4 py-3">Exam Date &amp; Time</th>
                      <th className="px-3 py-3">Faculty &amp; Year</th>
                      <th className="px-4 py-3">Exam Title &amp; Course Program</th>
                      <th className="px-3 py-3">Course Unit</th>
                      <th className="px-3 py-3">Venue / Hall</th>
                      <th className="px-3 py-3">Assigned Lecturer(s)</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredExamTimetables.map((tt) => {
                      const isMySlot = isAdmin || (isLecturer && (
                        tt.lecturer === user?.id ||
                        tt.invigilator === user?.id ||
                        (tt.assigned_lecturers_details || []).some(l => l.id === user?.id)
                      ));
                      const linkedExam = exams.find(e => e.id === tt.linked_exam_id) ||
                        exams.find(e => tt.course_unit && e.course_unit === tt.course_unit && e.academic_year === (tt.academic_year || '2026/2027'));
                      const assignedLecs = tt.assigned_lecturers_details || [];

                      return (
                        <tr key={tt.id} className="hover:bg-slate-50 transition-all">
                          <td className="px-4 py-3">
                            <span className="font-bold text-slate-900 block">📅 {tt.exam_date}</span>
                            <span className="text-[11px] text-slate-500 font-medium">⏰ {String(tt.start_time || '').slice(0, 5)} - {String(tt.end_time || '').slice(0, 5)} ({tt.duration_minutes || 180}m)</span>
                          </td>
                          <td className="px-3 py-3">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 inline-block mb-0.5">
                              {tt.faculty_code || 'CIU'} · {tt.academic_year || '2026/2027'}
                            </span>
                            <span className="block text-[10px] text-slate-500 font-medium">
                              Yr {tt.year_of_study || 1} · Sem {tt.semester || 1}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-extrabold text-slate-900 block">{tt.title}</span>
                            <span className="text-xs font-semibold text-brand-dark block">[{tt.course_code}] {tt.course_name}</span>
                            {tt.additional_courses_details && tt.additional_courses_details.length > 0 && (
                              <span className="text-[10px] text-indigo-700 font-semibold block pt-0.5">
                                Shared: {tt.additional_courses_details.map(ac => ac.code).join(', ')}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            {tt.course_unit_name ? (
                              <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-block">
                                [{tt.course_unit_code}] {tt.course_unit_name}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">Core Program</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className="font-bold text-slate-800 block">📍 {tt.venue}</span>
                          </td>
                          <td className="px-3 py-3">
                            {assignedLecs.length > 0 ? (
                              <div className="flex flex-wrap gap-1 max-w-[200px]">
                                {assignedLecs.map((l) => (
                                  <span key={l.id} className="px-1.5 py-0.5 bg-emerald-100 text-emerald-900 rounded text-[10px] font-bold border border-emerald-300">
                                    {l.name}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-600 font-medium text-xs">{tt.lecturer_name || tt.invigilator_name || 'Assigned Lecturer'}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {isMySlot && !isExecutiveReadOnly && (
                                linkedExam ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedExam(linkedExam);
                                      setActiveTab('studio');
                                    }}
                                    className="px-2 py-1 bg-purple-700 hover:bg-purple-800 text-white text-[10px] font-bold rounded-lg cursor-pointer"
                                  >
                                    ✏️ Edit Paper
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      applyTimetableSlotToExamForm(tt);
                                      setActiveTab('studio');
                                    }}
                                    className="px-2 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold rounded-lg cursor-pointer"
                                  >
                                    ➕ Create Exam
                                  </button>
                                )
                              )}
                              {canCreateTimetable && !isExecutiveReadOnly && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditTimetable(tt)}
                                    className="px-2 py-1 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[10px] font-bold rounded-lg cursor-pointer"
                                  >
                                    ✏️ Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteExamTimetable(tt.id)}
                                    className="px-2 py-1 text-red-600 bg-red-50 hover:bg-red-100 text-[10px] font-bold rounded-lg cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredExamTimetables.map((tt) => {
                const isMySlot = isAdmin || (isLecturer && (
                  tt.lecturer === user?.id ||
                  tt.invigilator === user?.id ||
                  (tt.assigned_lecturers_details || []).some(l => l.id === user?.id)
                ));
                const linkedExam = exams.find(e => e.id === tt.linked_exam_id) ||
                  exams.find(e => tt.course_unit && e.course_unit === tt.course_unit && e.academic_year === (tt.academic_year || '2026/2027'));

                return (
                  <div key={tt.id} className="green-card rounded-2xl p-6 flex flex-col justify-between space-y-3">
                    <div className="space-y-2">
                      <div className="flex justify-between items-start gap-2">
                        <span className="px-2.5 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-50 text-emerald-800 border border-emerald-200">
                          📅 {tt.exam_date}
                        </span>
                        <div className="flex items-center gap-1">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                            Yr {tt.year_of_study || 1} · Sem {tt.semester || 1}
                          </span>
                          <span className="text-[10px] text-slate-400 font-bold">{tt.faculty_code}</span>
                        </div>
                      </div>

                      <h4 className="font-bold text-slate-850 text-base leading-tight">{tt.title}</h4>
                      {tt.course_unit_name && (
                        <p className="text-xs font-extrabold text-brand-dark">
                          Course Unit: [{tt.course_unit_code}] {tt.course_unit_name}
                        </p>
                      )}
                      <p className="text-xs text-slate-500">Course Program: <span className="font-bold text-slate-800">[{tt.course_code}] {tt.course_name}</span></p>
                      {tt.additional_courses_details && tt.additional_courses_details.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="text-[10px] text-indigo-900 font-extrabold uppercase">Shared with:</span>
                          {tt.additional_courses_details.map(ac => (
                            <span key={ac.id} className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                              [{ac.code}] {ac.name}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="pt-2 text-xs space-y-1.5 bg-slate-50 p-3 rounded-xl border border-slate-100 font-medium">
                        <p>⏰ Time: <strong className="text-slate-800">{String(tt.start_time || '').slice(0, 5)} - {String(tt.end_time || '').slice(0, 5)}</strong> <span className="text-[10px] text-slate-500">({tt.duration_minutes || 180} mins · {tt.academic_year || '2026/2027'})</span></p>
                        <p>📍 Exam Hall / Venue: <strong className="text-slate-800">{tt.venue}</strong></p>
                        <div className="pt-1 border-t border-slate-200/70">
                          <span className="text-[10px] uppercase font-extrabold text-emerald-800 block mb-1">👨‍🏫 Assigned / Timetabled Lecturer(s):</span>
                          {(tt.assigned_lecturers_details && tt.assigned_lecturers_details.length > 0) ? (
                            <div className="flex flex-wrap gap-1">
                              {tt.assigned_lecturers_details.map((l) => (
                                <span key={l.id} className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10.5px] font-bold">
                                  {l.name} (@{l.username})
                                </span>
                              ))}
                            </div>
                          ) : (
                            <strong className="text-slate-800">{tt.lecturer_name || tt.invigilator_name || 'Assigned Lecturer'}</strong>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      {isMySlot && !isExecutiveReadOnly && (
                        linkedExam ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedExam(linkedExam);
                              setActiveTab('studio');
                            }}
                            className="px-3 py-1.5 bg-purple-700 hover:bg-purple-800 text-white text-[11px] font-extrabold rounded-xl shadow-xs cursor-pointer"
                          >
                            ✏️ Edit Question Paper ({linkedExam.questions_count || 0} Qs)
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              applyTimetableSlotToExamForm(tt);
                              setActiveTab('studio');
                            }}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-extrabold rounded-xl shadow-xs cursor-pointer"
                          >
                            ➕ Create Exam from Slot
                          </button>
                        )
                      )}
                      {canCreateTimetable && !isExecutiveReadOnly && (
                        <div className="flex items-center gap-1.5 ml-auto">
                          <button
                            type="button"
                            onClick={() => handleOpenEditTimetable(tt)}
                            className="px-2.5 py-1 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[10px] font-bold rounded-lg cursor-pointer"
                          >
                            ✏️ Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteExamTimetable(tt.id)}
                            className="px-2.5 py-1 text-red-600 bg-red-50 hover:bg-red-100 text-[10px] font-bold rounded-lg cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB: LIVE ASSESSMENT PROCTORING MONITOR (Staff - Lecturers, Deans, Admins) */}
      {isStaff && activeTab === 'proctoring' && (
        <div className="space-y-6 animate-fade-in">
          <div className="green-card p-5 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border border-emerald-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <h3 className="font-extrabold text-slate-900 text-base">🎥 Live Assessment Proctoring Monitor</h3>
              </div>
              <p className="text-slate-500 text-xs mt-0.5">
                Real-time webcam frames and anti-cheating browser tab-switch alerts categorized by Exam, Test, and Course Unit. Scoped to your authorized course units & faculties.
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
          <ProctoringExportBar faculties={activeFacultiesList} exams={exams} defaultType="EXAM" />

          {proctorSubView === 'archive' ? (
            <ProctoringSnapshotArchive
              faculties={activeFacultiesList}
              exams={exams}
              defaultType="EXAM"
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
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${proctorFilterType === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  All Active ({liveProctorFeeds.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProctorFilterType('EXAM');
                    fetchLiveProctorFeeds('EXAM', proctorSearch);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${proctorFilterType === 'EXAM' ? 'bg-purple-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  📝 Examinations
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProctorFilterType('TEST');
                    fetchLiveProctorFeeds('TEST', proctorSearch);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${proctorFilterType === 'TEST' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  🧪 Continuous Tests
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
                        <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shadow-xs ${feed.assessment_type === 'Exam'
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
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${feed.tab_switches_count >= 3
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
                When students launch their proctored tests or final examination papers, their active webcam feeds and anti-cheating alerts will appear here in real time.
              </p>
              <button
                type="button"
                onClick={() => fetchLiveProctorFeeds(proctorFilterType, proctorSearch)}
                className="mt-2 px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
              >
                🔄 Refresh Stream
              </button>
            </div>
          )}
            </>
          )}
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
                    className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl border shadow-sm transition-all cursor-pointer ${currentFilteredExam?.results_released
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
                                        className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                                        title="Allow candidate to reattempt this exam after a false submission while exam is active"
                                      >
                                        <span>🔄</span>
                                        <span>Allow Reattempt</span>
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleOpenGradingModal(att)}
                                      className={`px-2.5 py-1.5 text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${att.is_graded === false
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

      {/* MODAL: CREATE / EDIT EXAM TIMETABLE (Faculty Admin, Academic Registrar & Authorised Staff) */}
      {showTimetableModal && canCreateTimetable && !isExecutiveReadOnly && (() => {
        const filteredTtCourses = courses.filter(c => !ttFormData.faculty || String(c.faculty) === String(ttFormData.faculty));
        const filteredTtUnits = courseUnits.filter(u => !ttFormData.course || String(u.course) === String(ttFormData.course));
        const selectedUnitObj = courseUnits.find(u => String(u.id) === String(ttFormData.course_unit));
        const selectedCourseObj = courses.find(c => String(c.id) === String(ttFormData.course));

        // Automatically resolve assigned lecturers for the selected Course Unit or Course
        let autoAssignedLecturers = [];
        if (selectedUnitObj && Array.isArray(selectedUnitObj.lecturer_details) && selectedUnitObj.lecturer_details.length > 0) {
          autoAssignedLecturers = selectedUnitObj.lecturer_details;
        } else if (selectedCourseObj) {
          const unitLecturers = [];
          const seenIds = new Set();
          filteredTtUnits.forEach(u => {
            (u.lecturer_details || []).forEach(ld => {
              if (!seenIds.has(ld.id)) {
                seenIds.add(ld.id);
                unitLecturers.push(ld);
              }
            });
          });
          const courseMatchedLecturers = lecturers.filter(l => (l.assigned_courses || []).includes(selectedCourseObj.id));
          courseMatchedLecturers.forEach(l => {
            if (!seenIds.has(l.id)) {
              seenIds.add(l.id);
              unitLecturers.push({
                id: l.id,
                username: l.username,
                name: `${l.first_name || ''} ${l.last_name || ''}`.trim() || l.username
              });
            }
          });
          autoAssignedLecturers = unitLecturers;
        }

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
            <div className="bg-white rounded-3xl max-w-5xl w-full p-5 sm:p-6 space-y-3.5 shadow-2xl border border-emerald-200">
              <div className="flex justify-between items-center border-b border-slate-100 pb-2.5">
                <div>
                  <h3 className="text-base font-extrabold text-slate-850">
                    {editingTimetableId ? 'Edit Exam Timetable Slot' : 'Create & Publish Exam Timetable Slot'}
                  </h3>
                  <p className="text-[11px] text-slate-500 font-medium">
                    Assigned course unit lecturers are automatically populated and authorized to set the examination.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setShowTimetableModal(false); setEditingTimetableId(null); }}
                  className="text-slate-400 hover:text-slate-600 font-extrabold text-lg p-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleCreateExamTimetable} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  
                  {/* LEFT COLUMN: Curriculum & Staffing Allocation */}
                  <div className="space-y-2.5 bg-slate-50/60 p-3.5 rounded-2xl border border-slate-200/80">
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900 block border-b border-slate-200/60 pb-1">
                      🏛️ 1. Curriculum &amp; Academic Scope
                    </span>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Faculty *</label>
                        <select
                          value={ttFormData.faculty}
                          disabled={isFacultyAdmin && Boolean(user?.faculty)}
                          onChange={(e) => setTtFormData({ ...ttFormData, faculty: e.target.value, course: '', course_unit: '', lecturer: '' })}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-bold disabled:opacity-80 text-xs"
                          required
                        >
                          <option value="">Select Faculty...</option>
                          {faculties
                            .filter(f => !isFacultyAdmin || !user?.faculty || String(f.id) === String(user.faculty))
                            .map(f => (
                              <option key={f.id} value={f.id}>[{f.code}] {f.name}</option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Course Program *</label>
                        <select
                          value={ttFormData.course}
                          onChange={(e) => {
                            const cId = e.target.value;
                            const cObj = courses.find(item => String(item.id) === String(cId));
                            setTtFormData(prev => ({
                              ...prev,
                              faculty: cObj ? cObj.faculty : prev.faculty,
                              course: cId,
                              course_unit: '',
                              lecturer: ''
                            }));
                          }}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                          required
                        >
                          <option value="">Select Course Program...</option>
                          {filteredTtCourses.map(c => (
                            <option key={c.id} value={c.id}>[{c.code}] {c.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Course Unit (Auto-Populates Details) *</label>
                      <select
                        value={ttFormData.course_unit}
                        onChange={(e) => {
                          const uId = e.target.value;
                          const uObj = courseUnits.find(item => String(item.id) === String(uId));
                          if (uObj) {
                            const firstLecId = uObj.lecturer_details?.[0]?.id || uObj.lecturers?.[0] || '';
                            setTtFormData(prev => ({
                              ...prev,
                              course_unit: uId,
                              year_of_study: uObj.year_of_study || prev.year_of_study || 1,
                              semester: uObj.semester || prev.semester || 1,
                              lecturer: firstLecId ? String(firstLecId) : prev.lecturer,
                              invigilator: firstLecId && !prev.invigilator ? String(firstLecId) : prev.invigilator,
                              title: `Final Examination - [${uObj.code}] ${uObj.name}`
                            }));
                          } else {
                            setTtFormData(prev => ({ ...prev, course_unit: '' }));
                          }
                        }}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                      >
                        <option value="">-- Select Course Unit (Recommended) --</option>
                        {filteredTtUnits.map(u => (
                          <option key={u.id} value={u.id}>
                            [{u.code}] {u.name} (Yr {u.year_of_study || 1}, Sem {u.semester || 1})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-slate-700 font-bold uppercase text-[10px]">
                          Cross-Cutting Programs (Optional)
                        </label>
                        <span className="text-[9.5px] text-slate-400 font-medium">Multi-Cohort Timetabling</span>
                      </div>
                      <div className="flex flex-wrap gap-1 p-1.5 bg-white border border-slate-200 rounded-xl min-h-[34px]">
                        {courses
                          .filter(c => String(c.id) !== String(ttFormData.course))
                          .slice(0, 8)
                          .map(c => {
                            const isSelected = (ttFormData.additional_courses || []).includes(c.id);
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  const current = ttFormData.additional_courses || [];
                                  const updated = isSelected ? current.filter(id => id !== c.id) : [...current, c.id];
                                  setTtFormData({ ...ttFormData, additional_courses: updated });
                                }}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${isSelected
                                  ? 'bg-emerald-700 text-white border-emerald-800 shadow-2xs'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                  }`}
                              >
                                {isSelected ? '✓ ' : '+ '}{c.code}
                              </button>
                            );
                          })}
                      </div>
                    </div>

                    {/* Assigned Lecturer(s) Box */}
                    <div className="p-2.5 bg-emerald-50/90 border border-emerald-200 rounded-xl space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold text-emerald-950 uppercase flex items-center gap-1">
                          <span>👨‍🏫</span>
                          <span>Assigned Lecturer (Auto-Populated)</span>
                        </span>
                        <span className="text-[9px] font-bold bg-white text-emerald-800 px-1.5 py-0.5 rounded border border-emerald-200">
                          Authorized to Set Exam
                        </span>
                      </div>

                      {autoAssignedLecturers.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {autoAssignedLecturers.map(l => {
                            const isChosen = String(ttFormData.lecturer) === String(l.id);
                            return (
                              <button
                                key={l.id}
                                type="button"
                                onClick={() => setTtFormData(prev => ({ ...prev, lecturer: String(l.id), invigilator: prev.invigilator || String(l.id) }))}
                                className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold border transition-all cursor-pointer ${isChosen
                                  ? 'bg-emerald-700 text-white border-emerald-800 shadow-2xs'
                                  : 'bg-white text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                                  }`}
                              >
                                {isChosen ? '✓ ' : ''}{l.name}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[10px] text-amber-800 italic">
                          {ttFormData.course_unit || ttFormData.course
                            ? 'No default lecturer linked — select the lecturer below.'
                            : 'Select a Course Program and Unit above to auto-populate lecturer.'}
                        </p>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                        <div>
                          <label className="block text-[9.5px] text-emerald-900 font-bold uppercase mb-0.5">Examiner / Lecturer</label>
                          <select
                            value={ttFormData.lecturer}
                            onChange={(e) => setTtFormData({ ...ttFormData, lecturer: e.target.value })}
                            className="w-full px-2 py-1 bg-white border border-emerald-300 rounded-lg text-[11px] font-bold"
                          >
                            <option value="">Auto-resolve from Unit</option>
                            {lecturers.map(l => (
                              <option key={l.id} value={l.id}>
                                {l.first_name || l.username} {l.last_name || ''} (@{l.username})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-emerald-900 font-bold uppercase mb-0.5">Chief Invigilator</label>
                          <select
                            value={ttFormData.invigilator}
                            onChange={(e) => setTtFormData({ ...ttFormData, invigilator: e.target.value })}
                            className="w-full px-2 py-1 bg-white border border-emerald-300 rounded-lg text-[11px] font-bold"
                          >
                            <option value="">Same as Lecturer</option>
                            {lecturers.map(l => (
                              <option key={l.id} value={l.id}>
                                {l.first_name || l.username} {l.last_name || ''} (@{l.username})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>

                  </div>

                  {/* RIGHT COLUMN: Schedule, Venue & Timings */}
                  <div className="space-y-2.5 bg-slate-50/60 p-3.5 rounded-2xl border border-slate-200/80">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-800 block border-b border-slate-200/60 pb-1">
                      ⏱️ 2. Schedule, Timing &amp; Venue
                    </span>

                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Exam Slot Title *</label>
                      <input
                        type="text"
                        value={ttFormData.title}
                        onChange={(e) => setTtFormData({ ...ttFormData, title: e.target.value })}
                        placeholder="e.g. Final Examination - [MPH1103] Biostatistics"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Academic Year</label>
                        <input
                          type="text"
                          value={ttFormData.academic_year}
                          onChange={(e) => setTtFormData({ ...ttFormData, academic_year: e.target.value })}
                          placeholder="2026/2027"
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Year of Study</label>
                        <select
                          value={ttFormData.year_of_study}
                          onChange={(e) => setTtFormData({ ...ttFormData, year_of_study: parseInt(e.target.value) })}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                        >
                          <option value={0}>Common (Yr 0)</option>
                          <option value={1}>Year 1</option>
                          <option value={2}>Year 2</option>
                          <option value={3}>Year 3</option>
                          <option value={4}>Year 4</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Semester</label>
                        <select
                          value={ttFormData.semester}
                          onChange={(e) => setTtFormData({ ...ttFormData, semester: parseInt(e.target.value) })}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                        >
                          <option value={0}>Common (Sem 0)</option>
                          <option value={1}>Sem 1</option>
                          <option value={2}>Sem 2</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Exam Date *</label>
                        <input
                          type="date"
                          value={ttFormData.exam_date}
                          onChange={(e) => setTtFormData({ ...ttFormData, exam_date: e.target.value })}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Start Time *</label>
                        <input
                          type="time"
                          value={ttFormData.start_time}
                          onChange={(e) => setTtFormData({ ...ttFormData, start_time: e.target.value })}
                          className={`w-full px-2 py-1.5 bg-white border rounded-xl font-bold text-xs ${timetableTiming?.isBehind ? 'border-rose-400 focus:ring-rose-500' : 'border-slate-200'}`}
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Stop Time *</label>
                        <input
                          type="time"
                          value={ttFormData.end_time}
                          onChange={(e) => setTtFormData({ ...ttFormData, end_time: e.target.value })}
                          className={`w-full px-2 py-1.5 bg-white border rounded-xl font-bold text-xs ${timetableTiming?.isBehind ? 'border-rose-400 focus:ring-rose-500 text-rose-700 bg-rose-50/50' : 'border-slate-200'}`}
                          required
                        />
                      </div>
                    </div>

                    {/* Auto-Calculated Duration & Stop Time Warning Alerts */}
                    {timetableTiming && (
                      <div>
                        {timetableTiming.isBehind && (
                          <div className="p-2 bg-rose-50 border border-rose-300 rounded-xl text-rose-800 text-[11px] flex items-center gap-2 animate-fade-in font-bold">
                            <span className="text-sm">⚠️</span>
                            <div>
                              <p className="font-extrabold text-rose-900">Stop time is behind start time!</p>
                              <p className="text-[10px] font-medium text-rose-700">{timetableTiming.message}</p>
                            </div>
                          </div>
                        )}
                        {timetableTiming.isEqual && (
                          <div className="p-2 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-[11px] flex items-center gap-2 animate-fade-in font-bold">
                            <span className="text-sm">⚠️</span>
                            <div>
                              <p className="font-extrabold text-amber-950">Stop time cannot equal start time</p>
                              <p className="text-[10px] font-medium text-amber-800">{timetableTiming.message}</p>
                            </div>
                          </div>
                        )}
                        {timetableTiming.isValid && (
                          <div className="p-2 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-[11px] flex items-center justify-between animate-fade-in">
                            <div className="flex items-center gap-2 font-bold">
                              <span className="text-sm">⏱️</span>
                              <span className="text-emerald-950 font-bold">Exam Duration:</span>
                              <span className="font-extrabold text-emerald-950 font-mono bg-white px-2 py-0.5 rounded-lg border border-emerald-200 shadow-2xs">
                                {timetableTiming.formatted}
                              </span>
                            </div>
                            <span className="text-[9.5px] text-emerald-700 font-bold uppercase tracking-wider bg-emerald-100/70 px-2 py-0.5 rounded">
                              ✓ Auto-Calculated
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Examination Hall / Venue *</label>
                      <input
                        type="text"
                        value={ttFormData.venue}
                        onChange={(e) => setTtFormData({ ...ttFormData, venue: e.target.value })}
                        placeholder="e.g. Main Exam Hall / Online Examination Room"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                        required
                      />
                    </div>
                  </div>

                </div>

                {/* Symmetrical Action Buttons Bar */}
                <div className="flex items-center justify-end space-x-3 pt-2.5 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => { setShowTimetableModal(false); setEditingTimetableId(null); }}
                    className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-6 py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-extrabold rounded-xl shadow-md transition-all cursor-pointer flex items-center space-x-1.5"
                  >
                    <span>{editingTimetableId ? '💾' : '🗓️'}</span>
                    <span>{editingTimetableId ? 'Update Exam Timetable' : 'Publish Exam Timetable Slot'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: EDIT EXAM */}
      {editingExamModal && !isExecutiveReadOnly && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-4xl lg:max-w-5xl w-full p-6 md:p-7 space-y-4 shadow-2xl border border-emerald-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600">
                  📝
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-850">Edit Exam Paper Details</h3>
                  <p className="text-slate-500 text-xs">Update duration, pass marks, target semester, schedule, and candidate restrictions.</p>
                </div>
              </div>
              <button onClick={() => setEditingExamModal(null)} className="text-slate-400 hover:text-slate-600 font-bold p-1 cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleSaveEditExam} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                
                {/* Left Column: Schedule & Assessment Setup */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center space-x-2 border-b border-slate-200/60 pb-2">
                    <span className="text-sm">⏱️</span>
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">Schedule &amp; Assessment Setup</h4>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Exam Title *</label>
                    <input
                      type="text"
                      value={editExamTitle}
                      onChange={(e) => setEditExamTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1">Duration (Minutes) *</label>
                      <input
                        type="number"
                        value={editExamDuration}
                        onChange={(e) => setEditExamDuration(e.target.value)}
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
                        value={editExamPassMark}
                        onChange={(e) => setEditExamPassMark(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                        placeholder="50"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Target Semester</label>
                      <select
                        value={editExamSemester}
                        onChange={(e) => setEditExamSemester(e.target.value)}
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
                        value={editExamYearOfStudy}
                        onChange={(e) => setEditExamYearOfStudy(e.target.value)}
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
                        value={editExamAcademicYear}
                        onChange={(e) => setEditExamAcademicYear(e.target.value)}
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
                        value={editExamScheduledStart}
                        onChange={(e) => setEditExamScheduledStart(e.target.value)}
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
                        min={mounted ? (editExamScheduledStart || getUgandanNowDatetimeLocal()) : undefined}
                        value={editExamDueDate}
                        onChange={(e) => setEditExamDueDate(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-red-300 rounded-lg text-xs font-bold text-red-950 focus:ring-1 focus:ring-red-500"
                        suppressHydrationWarning
                      />
                    </div>
                  </div>
                </div>

                {/* Right Column: Special Exam Settings & Candidates */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center space-x-2 border-b border-slate-200/60 pb-2">
                    <span className="text-sm">⭐</span>
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">Candidate Access &amp; Special Exam</h4>
                  </div>

                  <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2.5">
                    <label className="flex items-center space-x-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editExamIsSpecial}
                        onChange={(e) => setEditExamIsSpecial(e.target.checked)}
                        className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer h-4 w-4"
                      />
                      <div className="text-xs">
                        <span className="font-extrabold text-amber-950">Special Examination (Designated Students Only)</span>
                        <p className="text-[10px] text-amber-800">Restrict access specifically to designated students (retakes, special sittings).</p>
                      </div>
                    </label>

                    {editExamIsSpecial ? (
                      <div className="pt-2 border-t border-amber-200/60 space-y-2 animate-slide-up">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-bold text-amber-950 uppercase">
                            Authorized Students ({editExamSpecialStudents.length} Selected)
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
                              className="w-full px-2.5 py-1.5 bg-white border border-amber-200 rounded-lg text-xs outline-none"
                            />
                            <div className="max-h-36 overflow-y-auto space-y-1 pr-1 custom-scrollbar bg-white rounded-lg p-2 border border-amber-200/60">
                              {editEnrolledStudents
                                .filter(s => {
                                  if (!editSpecialStudentSearch.trim()) return true;
                                  const term = editSpecialStudentSearch.toLowerCase().trim();
                                  return (s.name || '').toLowerCase().includes(term) || (s.username || '').toLowerCase().includes(term) || (s.reg_number || '').toLowerCase().includes(term);
                                })
                                .map(student => (
                                  <label key={student.id} className="flex items-center space-x-2 text-[11px] p-1.5 rounded hover:bg-amber-50 cursor-pointer">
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
                  onClick={() => setEditingExamModal(null)}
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

      {/* CIU EXAM BUILDING STUDIO & SCORECARD LAYOUT PREVIEW MODAL */}
      {examScorecardPreviewData && (() => {
        const isAuthorOrAdmin = isAdmin || (isLecturer && (examScorecardPreviewData.lecturer === user?.id || examScorecardPreviewData.lecturer_name === user?.username));
        const canEditThisStudio = !isExecutiveReadOnly && isAuthorOrAdmin && (!isLecturer || !examScorecardPreviewData.is_approved_by_dean);
        const allStudioQuestions = examScorecardPreviewData.questions || [];
        const filteredStudioQuestions = studioActiveSection === 'ALL'
          ? allStudioQuestions
          : allStudioQuestions.filter(q => (q.section || 'A').toUpperCase() === studioActiveSection);

        const FORMULA_SYMBOLS = ['±', '×', '÷', '√', '∑', '∏', 'Δ', 'μ', 'σ', 'σ²', 'χ²', 'β₀', 'β₁', 'R²', 'α', 'λ', '≤', '≥', '≠', '≈', '→', 'x̄', 'p̂'];
        const SAMPLE_FORMULAS = [
          { label: 'Normal Z-Score', val: 'Z = (X - μ) / σ  |  X = μ + Z·σ' },
          { label: 'Binomial P(X=k)', val: 'P(X = k) = (n! / (k!(n-k)!)) · p^k · (1-p)^(n-k)  |  E = n·p' },
          { label: 'Sample Mean & Variance', val: 'x̄ = (∑x)/n  |  s² = ∑(x - x̄)² / (n - 1)  |  s = √s²' },
          { label: 'Chi-Square (2×2)', val: 'E = (Row Total × Col Total) / Grand Total  |  χ² = ∑ [ (O - E)² / E ]  |  df = 1' },
          { label: 'Pearson Correlation (r)', val: 'r = [ n∑XY - (∑X)(∑Y) ] / √{[n∑X² - (∑X)²][n∑Y² - (∑Y)²]}  |  R² = r²' },
          { label: 'Two-Sample Pooled t-Test', val: 's_p² = [(n1-1)s1² + (n2-1)s2²] / (n1+n2-2)  |  t = (x̄1 - x̄2) / [s_p · √(1/n1 + 1/n2)]' },
          { label: 'Multiple Regression', val: 'Y = β₀ + β₁X₁ + β₂X₂ + ... + βₖXₖ + ε' },
          { label: '95% Confidence Interval', val: '95% CI = x̄ ± 1.96 × (s / √n)' },
          { label: 'Cochran Sample Size', val: 'n = (Z² × p × (1 - p)) / d²' },
          { label: 'Odds Ratio (2×2)', val: 'OR = (a × d) / (b × c)' },
          { label: 'Relative Risk (RR)', val: 'RR = [a / (a + b)] / [c / (c + d)]' },
          { label: 'Sensitivity & Specificity', val: 'Sensitivity = TP / (TP + FN) × 100%  |  Specificity = TN / (TN + FP) × 100%' }
        ];

        const applyTableTemplate = (tplKey) => {
          const templates = {
            frequency: {
              title: 'Table 1: Frequency Distribution of Study Participants',
              headers: ['Category / Variable', 'Frequency (n)', 'Percentage (%)', 'Cumulative %'],
              rows: [
                ['Age 18 - 29 years', '45', '37.5%', '37.5%'],
                ['Age 30 - 44 years', '50', '41.7%', '79.2%'],
                ['Age 45+ years', '25', '20.8%', '100.0%'],
                ['Total (N)', '120', '100.0%', '—']
              ]
            },
            regression: {
              title: 'Table: Multiple Linear Regression Output (Dependent Variable: Birth Weight in kg)',
              headers: ['Predictor Variable', 'Unstandardized B', 'Std. Error (SE)', 't-statistic', 'p-value', '95% CI (Lower, Upper)'],
              rows: [
                ['(Constant / Intercept β₀)', '2.140', '0.215', '9.95', '< 0.001', '1.71, 2.57'],
                ['Maternal Age (years)', '0.032', '0.011', '2.91', '0.004', '0.01, 0.05'],
                ['ANC Visits (count)', '0.145', '0.042', '3.45', '0.001', '0.06, 0.23'],
                ['Maternal Smoking (1=Yes, 0=No)', '-0.410', '0.120', '-3.42', '0.001', '-0.65, -0.17']
              ]
            },
            epi2x2: {
              title: 'Table: 2×2 Epidemiological Contingency Table',
              headers: ['Exposure Status', 'Diseased / Cases (a, c)', 'Non-Diseased / Controls (b, d)', 'Total'],
              rows: [
                ['Exposed (Unprotected Water)', '60 (a)', '40 (b)', '100 (a+b)'],
                ['Unexposed (Treated Water)', '20 (c)', '80 (d)', '100 (c+d)'],
                ['Total', '80 (a+c)', '120 (b+d)', '200 (N)']
              ]
            },
            accounting: {
              title: 'Schedule: Process Costing & FIFO Production Data (Department A)',
              headers: ['Production & Cost Item', 'Physical Units', 'Materials (% Complete / UGX)', 'Conversion Costs (% Complete / UGX)'],
              rows: [
                ['Opening Work-in-Progress (1st Nov)', '4,000', '100% (UGX 12,000,000)', '60% (UGX 7,200,000)'],
                ['Units Started into Production in Nov', '16,000', 'UGX 48,000,000', 'UGX 36,000,000'],
                ['Units Completed & Transferred Out', '15,000', '100%', '100%'],
                ['Closing Work-in-Progress (30th Nov)', '5,000', '100%', '40%']
              ]
            },
            matching: {
              title: 'Matching Table: Match Each Item in Column I with the Correct Description in Column II',
              headers: ['Column I (Concept / Term)', 'Column II (Options A – H)', 'Candidate Match'],
              rows: [
                ['1. Confounding Variable', 'A. Probability of rejecting a true null hypothesis (Type I error)', ''],
                ['2. Alpha (α) Level', 'B. Associated with both the exposure and outcome independently', ''],
                ['3. Incidence Density', 'C. New cases per person-time of follow-up at risk', ''],
                ['4. Selection Bias', 'D. Systematic error arising from how study subjects are recruited', '']
              ]
            },
            clinical: {
              title: 'Clinical & Laboratory Investigation Panel',
              headers: ['Parameter / Investigation', 'Patient Result', 'Normal Reference Range', 'Clinical Interpretation'],
              rows: [
                ['Hemoglobin (Hb)', '8.2 g/dL', '12.0 – 16.0 g/dL', ''],
                ['White Blood Cell Count (WBC)', '14.8 × 10⁹/L', '4.0 – 11.0 × 10⁹/L', ''],
                ['Fasting Blood Glucose', '11.4 mmol/L', '3.9 – 5.6 mmol/L', ''],
                ['Serum Creatinine', '168 µmol/L', '53 – 106 µmol/L', '']
              ]
            }
          };
          const chosen = templates[tplKey];
          if (chosen) {
            setExamQEditForm(prev => ({
              ...prev,
              table_data: JSON.parse(JSON.stringify(chosen))
            }));
          }
        };

        const renderStudioQuestionEditor = (examId, qId = null) => {
          const qType = examQEditForm.question_type || 'mcq';
          const hasTable = Boolean(examQEditForm.table_data && Array.isArray(examQEditForm.table_data.headers));

          return (
            <div className="p-5 bg-purple-50/80 border-2 border-purple-300 rounded-2xl space-y-4 animate-fade-in text-xs shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-200 pb-2.5">
                <div>
                  <h5 className="font-black text-purple-950 uppercase text-xs flex items-center gap-1.5">
                    <span>🛠️</span>
                    <span>{qId ? 'Edit Examination Question in Studio' : 'Add New Question to Examination Paper'}</span>
                  </h5>
                  <p className="text-[10.5px] text-purple-800 font-medium">
                    Supports Sections (A, B, C, D), Sub-parts (a, b, c), Calculations/Formulas, Image Uploads, and Tabular Data.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingExamQId(null);
                    setShowExamAddQ(false);
                  }}
                  className="text-slate-500 hover:text-slate-800 font-extrabold text-sm cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {/* Row 1: Section, Question Number, Marks, Question Type */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-extrabold text-[10px] text-purple-950 uppercase mb-1">Paper Section *</label>
                  <select
                    value={examQEditForm.section || 'A'}
                    onChange={(e) => setExamQEditForm({ ...examQEditForm, section: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-purple-300 rounded-xl font-extrabold text-slate-900"
                  >
                    {studioSectionsConfig.map(sec => (
                      <option key={sec.code} value={sec.code}>Section {sec.code} — {sec.title?.replace(/^SECTION [A-Z]:\s*/i, '').slice(0, 28)}</option>
                    ))}
                    {!studioSectionsConfig.some(s => s.code === 'A') && <option value="A">Section A</option>}
                    {!studioSectionsConfig.some(s => s.code === 'B') && <option value="B">Section B</option>}
                    {!studioSectionsConfig.some(s => s.code === 'C') && <option value="C">Section C</option>}
                    {!studioSectionsConfig.some(s => s.code === 'D') && <option value="D">Section D</option>}
                  </select>
                </div>

                <div>
                  <label className="block font-extrabold text-[10px] text-purple-950 uppercase mb-1">Question No. / Label</label>
                  <input
                    type="text"
                    value={examQEditForm.question_number || ''}
                    onChange={(e) => setExamQEditForm({ ...examQEditForm, question_number: e.target.value })}
                    placeholder="e.g. 1, 2a, Part 1"
                    className="w-full px-3 py-2 bg-white border border-purple-300 rounded-xl font-bold text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-extrabold text-[10px] text-purple-950 uppercase mb-1">Total Marks / Points *</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={examQEditForm.points ?? 1}
                    onChange={(e) => setExamQEditForm({ ...examQEditForm, points: parseFloat(e.target.value) || 1 })}
                    className="w-full px-3 py-2 bg-white border border-purple-300 rounded-xl font-black text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-extrabold text-[10px] text-purple-950 uppercase mb-1">Question Type *</label>
                  <select
                    value={qType}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setExamQEditForm(prev => ({
                        ...prev,
                        question_type: nextType,
                        allow_student_calculation: nextType === 'calculation' ? true : prev.allow_student_calculation,
                        allow_student_table: nextType === 'tabular' ? true : prev.allow_student_table,
                        points: nextType === 'mcq' ? (prev.points || 1) : (prev.points === 1 ? 10 : prev.points)
                      }));
                    }}
                    className="w-full px-3 py-2 bg-white border border-purple-300 rounded-xl font-extrabold text-slate-900"
                  >
                    <option value="mcq">🔘 Multiple Choice (MCQ)</option>
                    <option value="structured">✍️ Structured / Essay / Scenario</option>
                    <option value="calculation">🧮 Calculation / Quantitative / Formula</option>
                    <option value="tabular">📊 Tabular Data / Schedule / Matching</option>
                    <option value="fill_blank">🔤 Fill in Blanks / Short Answer</option>
                  </select>
                </div>
              </div>

              {/* Format Quick Pills */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'mcq', label: '🔘 Multiple Choice (MCQ)' },
                  { id: 'structured', label: '✍️ Structured / Essay' },
                  { id: 'calculation', label: '🧮 Calculation & Formulas' },
                  { id: 'tabular', label: '📊 Tabular / Accounting / SPSS' },
                  { id: 'fill_blank', label: '🔤 Fill-in-Blank / Matching' }
                ].map(t => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setExamQEditForm(prev => ({
                      ...prev,
                      question_type: t.id,
                      allow_student_calculation: t.id === 'calculation' ? true : prev.allow_student_calculation,
                      allow_student_table: t.id === 'tabular' ? true : prev.allow_student_table
                    }))}
                    className={`px-3 py-1.5 rounded-xl border text-[11px] font-extrabold transition cursor-pointer ${qType === t.id
                      ? 'bg-purple-800 text-white border-purple-900 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Question Stem / Problem Statement */}
              <div>
                <label className="block font-extrabold text-[10px] text-purple-950 uppercase mb-1">
                  Question Stem / Case Scenario / Problem Statement *
                </label>
                <textarea
                  rows={4}
                  value={examQEditForm.question_text}
                  onChange={(e) => setExamQEditForm({ ...examQEditForm, question_text: e.target.value })}
                  placeholder="Enter the main question stem, clinical vignette, accounting scenario, or quantitative problem statement..."
                  className="w-full px-3 py-2 bg-white border border-purple-300 rounded-xl font-medium text-slate-900"
                />
              </div>

              {/* MCQ Options (When question_type === 'mcq') */}
              {qType === 'mcq' && (
                <div className="p-3.5 bg-white border border-emerald-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-[10.5px] text-emerald-900 uppercase">🔘 Multiple Choice Options (A – D)</span>
                    <div className="flex items-center space-x-2">
                      <label className="font-extrabold text-[10px] text-emerald-950 uppercase">Correct Answer Key:</label>
                      <select
                        value={examQEditForm.correct_option || 'A'}
                        onChange={(e) => setExamQEditForm({ ...examQEditForm, correct_option: e.target.value })}
                        className="px-2.5 py-1 bg-emerald-50 border border-emerald-300 rounded-lg font-black text-emerald-950"
                      >
                        <option value="A">Option A</option>
                        <option value="B">Option B</option>
                        <option value="C">Option C</option>
                        <option value="D">Option D</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Option A *"
                      value={examQEditForm.option_a}
                      onChange={(e) => setExamQEditForm({ ...examQEditForm, option_a: e.target.value })}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Option B *"
                      value={examQEditForm.option_b}
                      onChange={(e) => setExamQEditForm({ ...examQEditForm, option_b: e.target.value })}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Option C"
                      value={examQEditForm.option_c}
                      onChange={(e) => setExamQEditForm({ ...examQEditForm, option_c: e.target.value })}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Option D"
                      value={examQEditForm.option_d}
                      onChange={(e) => setExamQEditForm({ ...examQEditForm, option_d: e.target.value })}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>
                </div>
              )}

              {/* Sub-parts Builder (a, b, c, d / i, ii, iii) */}
              {qType !== 'mcq' && (
                <div className="p-3.5 bg-white border border-purple-200 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-extrabold text-[10.5px] text-purple-950 uppercase block">
                        📑 Sub-Questions / Sub-Parts Builder (a, b, c... / i, ii, iii...)
                      </span>
                      <span className="text-[10px] text-slate-500">
                        Ideal for multi-part structured, calculation, or case study questions (e.g. Q1(a) 5 marks, Q1(b) 10 marks, Q1(c) 5 marks).
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const currentParts = Array.isArray(examQEditForm.sub_parts) ? examQEditForm.sub_parts : [];
                          const nextLetter = String.fromCharCode(97 + currentParts.length); // a, b, c, d...
                          setExamQEditForm({
                            ...examQEditForm,
                            sub_parts: [...currentParts, { label: `(${nextLetter})`, text: '', points: 5 }]
                          });
                        }}
                        className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-900 font-extrabold rounded-lg text-[10.5px] border border-purple-300 cursor-pointer"
                      >
                        + Add Sub-Part (a, b, c)
                      </button>
                      {(examQEditForm.sub_parts || []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const sum = (examQEditForm.sub_parts || []).reduce((acc, sp) => acc + (parseFloat(sp.points) || 0), 0);
                            if (sum > 0) setExamQEditForm(prev => ({ ...prev, points: sum }));
                          }}
                          className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold rounded-lg text-[10px] border border-emerald-200 cursor-pointer"
                        >
                          ∑ Sync Marks ({(examQEditForm.sub_parts || []).reduce((acc, sp) => acc + (parseFloat(sp.points) || 0), 0)} pts)
                        </button>
                      )}
                    </div>
                  </div>

                  {Array.isArray(examQEditForm.sub_parts) && examQEditForm.sub_parts.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {examQEditForm.sub_parts.map((sp, spIdx) => (
                        <div key={spIdx} className="flex items-start gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200">
                          <input
                            type="text"
                            value={sp.label || ''}
                            onChange={(e) => {
                              const next = [...examQEditForm.sub_parts];
                              next[spIdx] = { ...next[spIdx], label: e.target.value };
                              setExamQEditForm({ ...examQEditForm, sub_parts: next });
                            }}
                            placeholder="(a)"
                            className="w-16 px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-extrabold text-center text-xs"
                          />
                          <input
                            type="text"
                            value={sp.text || ''}
                            onChange={(e) => {
                              const next = [...examQEditForm.sub_parts];
                              next[spIdx] = { ...next[spIdx], text: e.target.value };
                              setExamQEditForm({ ...examQEditForm, sub_parts: next });
                            }}
                            placeholder="Sub-question prompt (e.g. Calculate the 95% confidence interval for the mean birth weight)..."
                            className="flex-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                          />
                          <div className="w-24 flex items-center gap-1">
                            <input
                              type="number"
                              step="0.5"
                              min="0.5"
                              value={sp.points ?? 2}
                              onChange={(e) => {
                                const next = [...examQEditForm.sub_parts];
                                next[spIdx] = { ...next[spIdx], points: parseFloat(e.target.value) || 0 };
                                setExamQEditForm({ ...examQEditForm, sub_parts: next });
                              }}
                              className="w-16 px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-bold text-xs text-center"
                            />
                            <span className="text-[10px] font-bold text-slate-500">pts</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = examQEditForm.sub_parts.filter((_, idx2) => idx2 !== spIdx);
                              setExamQEditForm({ ...examQEditForm, sub_parts: next });
                            }}
                            className="px-2 py-1.5 text-red-600 hover:bg-red-50 rounded-lg font-bold cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Calculations & Formula Studio Builder */}
              <div className="p-3.5 bg-white border border-blue-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-[10.5px] text-blue-950 uppercase flex items-center gap-1.5">
                      <span>🧮</span>
                      <span>Calculations, Equations &amp; Formula Reference Builder</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Insert statistical, epidemiological, or accounting formulas &amp; symbols into the question or formula reference box.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center space-x-1.5 cursor-pointer bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
                      <input
                        type="checkbox"
                        checked={Boolean(examQEditForm.allow_student_calculation || qType === 'calculation')}
                        onChange={(e) => setExamQEditForm({ ...examQEditForm, allow_student_calculation: e.target.checked })}
                        className="rounded text-blue-600"
                      />
                      <span className="text-[10.5px] font-bold text-blue-900">Enable Candidate Calculation Pad &amp; Symbol Toolbar</span>
                    </label>
                    <label className="flex items-center space-x-1.5 cursor-pointer bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
                      <input
                        type="checkbox"
                        checked={Boolean(examQEditForm.allow_student_graph || qType === 'calculation' || qType === 'structured')}
                        onChange={(e) => setExamQEditForm({ ...examQEditForm, allow_student_graph: e.target.checked })}
                        className="rounded text-indigo-600"
                      />
                      <span className="text-[10.5px] font-bold text-indigo-900">Enable Candidate Graph / Plotting Canvas</span>
                    </label>
                  </div>
                </div>

                {/* Studio Auto-Calculation Assistant Toggle */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowStudioCalcHelper(prev => !prev)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer flex items-center gap-1.5 ${showStudioCalcHelper ? 'bg-blue-600 text-white shadow-xs' : 'bg-blue-100 hover:bg-blue-200 text-blue-950 border-blue-300'
                      }`}
                  >
                    <span>🧮</span>
                    <span>{showStudioCalcHelper ? 'Hide Studio Expression & Auto-Calculator' : 'Open Studio Auto-Calculator & Formula Assistant'}</span>
                  </button>
                </div>

                {showStudioCalcHelper && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[10.5px] font-extrabold text-blue-900 uppercase block">
                      Examiner Formula &amp; Auto-Calculation Tool (Insert calculated steps directly into question or rubric):
                    </span>
                    <StudentCalculationPad
                      onInsertSteps={(steps) => {
                        setExamQEditForm(prev => ({
                          ...prev,
                          guidelines: prev.guidelines ? `${prev.guidelines}\n${steps}` : steps,
                          formula_data: prev.formula_data ? `${prev.formula_data}\n${steps.split('\n')[0]}` : steps.split('\n')[0],
                          allow_student_calculation: true
                        }));
                        showToastSuccess('Auto-calculated steps inserted into question guidelines and formula box!');
                      }}
                    />
                  </div>
                )}

                {/* Clickable Math / Stat Symbol Bar */}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {FORMULA_SYMBOLS.map(sym => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setExamQEditForm(prev => ({
                        ...prev,
                        formula_data: `${prev.formula_data || ''}${sym}`
                      }))}
                      className="px-2 py-1 bg-slate-100 hover:bg-blue-100 text-slate-800 hover:text-blue-900 font-mono font-bold text-xs rounded border border-slate-200 cursor-pointer"
                      title={`Insert ${sym} into formula box`}
                    >
                      {sym}
                    </button>
                  ))}
                </div>

                {/* 1-Click Sample Paper Formula Templates */}
                <div className="flex flex-wrap gap-1.5">
                  {SAMPLE_FORMULAS.map((fItem, fIdx) => (
                    <button
                      key={fIdx}
                      type="button"
                      onClick={() => setExamQEditForm(prev => ({
                        ...prev,
                        formula_data: prev.formula_data ? `${prev.formula_data}\n${fItem.val}` : fItem.val,
                        allow_student_calculation: true
                      }))}
                      className="px-2 py-1 bg-blue-50/80 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-lg text-[10px] font-bold cursor-pointer"
                    >
                      + {fItem.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={2}
                  value={examQEditForm.formula_data || ''}
                  onChange={(e) => setExamQEditForm({ ...examQEditForm, formula_data: e.target.value })}
                  placeholder="Optional formula / equation / given parameters (e.g. Y = 2.14 + 0.032(Age) + 0.145(ANC), R² = 0.68, n = 120, Z = 1.96)..."
                  className="w-full px-3 py-1.5 bg-slate-50 border border-blue-200 rounded-xl font-mono text-xs text-slate-900"
                />
              </div>

              {/* Image / Diagram Upload Studio */}
              <div className="p-3.5 bg-white border border-teal-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-[10.5px] text-teal-950 uppercase flex items-center gap-1.5">
                      <span>🖼️</span>
                      <span>Image, Diagram, Population Pyramid or Chart Upload</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Attach figures (e.g. Population Pyramids for Country A &amp; B, clinical radiographs, graphs, charts) directly to this question.
                    </span>
                  </div>
                  {examQEditForm.image_data && (
                    <button
                      type="button"
                      onClick={() => setExamQEditForm({ ...examQEditForm, image_data: '', image_caption: '' })}
                      className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 font-bold rounded-lg text-[10px] border border-red-200 cursor-pointer"
                    >
                      🗑️ Remove Image
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageUploadForQuestion}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-teal-50 file:text-teal-900 hover:file:bg-teal-100 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={examQEditForm.image_caption || ''}
                    onChange={(e) => setExamQEditForm({ ...examQEditForm, image_caption: e.target.value })}
                    placeholder="Figure caption (e.g. Figure 1: Population Pyramids of Country A and Country B)"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowStudioGraphCanvas(prev => !prev)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer flex items-center gap-1.5 ${showStudioGraphCanvas
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-indigo-100 hover:bg-indigo-200 text-indigo-950 border-indigo-300'
                      }`}
                  >
                    <span>📈</span>
                    <span>{showStudioGraphCanvas ? 'Hide Graph & Diagram Canvas' : 'Open Graph Canvas (Plot / Draw Diagram with Editable Axes & Coordinates)'}</span>
                  </button>
                </div>

                {showStudioGraphCanvas && (
                  <div className="pt-2 animate-slide-up">
                    <StudentGraphCanvas
                      initialImage={examQEditForm.image_data || null}
                      title="Author / Plot Question Graph & Curves"
                      onSaveGraph={(dataUrl) => {
                        setExamQEditForm(prev => ({
                          ...prev,
                          image_data: dataUrl,
                          allow_student_graph: true,
                          image_caption: prev.image_caption || 'Figure: Plotted Graph / Coordinate Diagram'
                        }));
                        setShowStudioGraphCanvas(false);
                        showToastSuccess('Plotted graph attached to question!');
                      }}
                      onCancel={() => setShowStudioGraphCanvas(false)}
                    />
                  </div>
                )}

                {examQEditForm.image_data && (
                  <div className="p-2.5 bg-slate-50 border border-teal-200 rounded-xl text-center space-y-1">
                    <img
                      src={examQEditForm.image_data}
                      alt={examQEditForm.image_caption || 'Question diagram'}
                      className="max-h-56 mx-auto rounded-lg border border-slate-200 object-contain bg-white p-1"
                    />
                    {examQEditForm.image_caption && (
                      <p className="text-[10.5px] font-bold text-slate-600 italic">{examQEditForm.image_caption}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Interactive Tabular Data Builder */}
              <div className="p-3.5 bg-white border border-amber-300 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-[10.5px] text-amber-950 uppercase flex items-center gap-1.5">
                      <span>📊</span>
                      <span>Tabular Data, Statistical Output &amp; Accounting Schedule Builder</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Build or paste tables for Biostatistics, SPSS Regression, 2×2 Epidemiology, Accounting Schedules, or Matching questions.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center space-x-1.5 cursor-pointer bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                      <input
                        type="checkbox"
                        checked={Boolean(examQEditForm.allow_student_table || qType === 'tabular')}
                        onChange={(e) => setExamQEditForm({ ...examQEditForm, allow_student_table: e.target.checked })}
                        className="rounded text-amber-600"
                      />
                      <span className="text-[10.5px] font-bold text-amber-950">Allow Student Table in Answer</span>
                    </label>
                    {!hasTable ? (
                      <button
                        type="button"
                        onClick={() => setExamQEditForm({
                          ...examQEditForm,
                          table_data: {
                            title: 'Question Data Table',
                            headers: ['Column 1', 'Column 2', 'Column 3'],
                            rows: [['', '', ''], ['', '', '']]
                          }
                        })}
                        className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[10.5px] cursor-pointer"
                      >
                        + Create Blank Table
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setExamQEditForm({ ...examQEditForm, table_data: null })}
                        className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 font-bold rounded-lg text-[10px] border border-red-200 cursor-pointer"
                      >
                        🗑️ Remove Table
                      </button>
                    )}
                  </div>
                </div>

                {/* 1-Click Sample Paper Table Templates */}
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => applyTableTemplate('frequency')} className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer">
                    📊 + Frequency Table
                  </button>
                  <button type="button" onClick={() => applyTableTemplate('regression')} className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer">
                    📈 + SPSS Regression Table
                  </button>
                  <button type="button" onClick={() => applyTableTemplate('epi2x2')} className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer">
                    🏥 + 2×2 Epidemiology Table
                  </button>
                  <button type="button" onClick={() => applyTableTemplate('accounting')} className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer">
                    💰 + Accounting / FIFO Schedule
                  </button>
                  <button type="button" onClick={() => applyTableTemplate('matching')} className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer">
                    🔗 + Matching Columns Table
                  </button>
                  <button type="button" onClick={() => applyTableTemplate('clinical')} className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer">
                    🧪 + Clinical Lab Panel
                  </button>
                </div>

                {/* CSV / TSV Paste Quick Importer */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={tablePasteText}
                    onChange={(e) => setTablePasteText(e.target.value)}
                    placeholder="Or paste comma/tab-separated rows here (Row 1 = Headers) and click Convert..."
                    className="flex-1 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={handleParseTablePaste}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-bold rounded-lg cursor-pointer shrink-0"
                  >
                    Convert to Table
                  </button>
                </div>

                {/* Interactive Grid Editor */}
                {hasTable && (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <input
                        type="text"
                        value={examQEditForm.table_data.title || ''}
                        onChange={(e) => setExamQEditForm({
                          ...examQEditForm,
                          table_data: { ...examQEditForm.table_data, title: e.target.value }
                        })}
                        placeholder="Table Title / Caption (e.g. Table 1: Multiple Regression Output)..."
                        className="flex-1 px-2.5 py-1 bg-slate-50 border border-amber-300 rounded-lg font-bold text-xs"
                      />
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const hdrs = [...(examQEditForm.table_data.headers || []), `Col ${(examQEditForm.table_data.headers?.length || 0) + 1}`];
                            const rws = (examQEditForm.table_data.rows || []).map(r => [...r, '']);
                            setExamQEditForm({ ...examQEditForm, table_data: { ...examQEditForm.table_data, headers: hdrs, rows: rws } });
                          }}
                          className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded text-[10px] font-bold cursor-pointer"
                        >
                          + Col
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if ((examQEditForm.table_data.headers?.length || 0) <= 1) return;
                            const hdrs = examQEditForm.table_data.headers.slice(0, -1);
                            const rws = (examQEditForm.table_data.rows || []).map(r => r.slice(0, -1));
                            setExamQEditForm({ ...examQEditForm, table_data: { ...examQEditForm.table_data, headers: hdrs, rows: rws } });
                          }}
                          className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[10px] font-bold cursor-pointer"
                        >
                          - Col
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const colCount = examQEditForm.table_data.headers?.length || 2;
                            const rws = [...(examQEditForm.table_data.rows || []), Array(colCount).fill('')];
                            setExamQEditForm({ ...examQEditForm, table_data: { ...examQEditForm.table_data, rows: rws } });
                          }}
                          className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded text-[10px] font-bold cursor-pointer"
                        >
                          + Row
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if ((examQEditForm.table_data.rows?.length || 0) <= 1) return;
                            const rws = examQEditForm.table_data.rows.slice(0, -1);
                            setExamQEditForm({ ...examQEditForm, table_data: { ...examQEditForm.table_data, rows: rws } });
                          }}
                          className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[10px] font-bold cursor-pointer"
                        >
                          - Row
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto border border-amber-200 rounded-xl">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-amber-100/70">
                            {(examQEditForm.table_data.headers || []).map((h, cIdx) => (
                              <th key={cIdx} className="p-1 border border-amber-200">
                                <input
                                  type="text"
                                  value={h}
                                  onChange={(e) => {
                                    const nextH = [...examQEditForm.table_data.headers];
                                    nextH[cIdx] = e.target.value;
                                    setExamQEditForm({ ...examQEditForm, table_data: { ...examQEditForm.table_data, headers: nextH } });
                                  }}
                                  className="w-full px-2 py-1 bg-white border border-amber-300 rounded font-extrabold text-amber-950 text-[11px]"
                                />
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {(examQEditForm.table_data.rows || []).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) => (
                                <td key={cIdx} className="p-1 border border-slate-200 bg-white">
                                  <input
                                    type="text"
                                    value={cell}
                                    onChange={(e) => {
                                      const nextRows = examQEditForm.table_data.rows.map((r, ri) =>
                                        ri === rIdx ? r.map((c, ci) => (ci === cIdx ? e.target.value : c)) : r
                                      );
                                      setExamQEditForm({ ...examQEditForm, table_data: { ...examQEditForm.table_data, rows: nextRows } });
                                    }}
                                    className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px]"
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

              {/* Examiner Marking Rubric / Guidelines */}
              <div>
                <label className="block font-extrabold text-[10px] text-purple-950 uppercase mb-1">
                  Examiner Marking Scheme / Expected Solution / Rubric (Optional)
                </label>
                <input
                  type="text"
                  value={examQEditForm.guidelines || ''}
                  onChange={(e) => setExamQEditForm({ ...examQEditForm, guidelines: e.target.value })}
                  placeholder="e.g. Award 2 marks for formula, 4 marks for working/table, 4 marks for clinical/statistical interpretation..."
                  className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl"
                />
              </div>

              {/* Save / Cancel Question Actions */}
              <div className="flex items-center justify-between pt-2 border-t border-purple-200">
                <div className="flex space-x-2">
                  <button
                    type="button"
                    onClick={() => handleSaveExamScorecardQuestion(examId, qId)}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl text-xs cursor-pointer shadow-sm transition"
                  >
                    💾 {qId ? 'Save Question Changes' : `Save Question to Section ${examQEditForm.section || 'A'}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingExamQId(null);
                      setShowExamAddQ(false);
                    }}
                    className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer transition"
                  >
                    Cancel
                  </button>
                </div>

                {qId && (
                  <button
                    type="button"
                    onClick={() => handleDeleteExamScorecardQuestion(examId, qId)}
                    className="px-3 py-1.5 bg-red-100 text-red-700 hover:bg-red-200 font-bold rounded-xl text-xs cursor-pointer"
                  >
                    🗑️ Delete Question
                  </button>
                )}
              </div>
            </div>
          );
        };

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
            <div className="bg-white rounded-3xl max-w-5xl w-full p-6 md:p-8 space-y-6 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto custom-scrollbar">

              {/* Studio Header Banner */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider bg-purple-100 text-purple-900 border border-purple-300 px-3 py-1 rounded-full">
                      🏛️ CIU Exam Building Studio &amp; Official Question Paper Preview
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${examScorecardPreviewData.is_published ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-900 border border-amber-300'}`}>
                      {examScorecardPreviewData.is_published ? '🟢 Published' : '🟡 Saved as Draft'}
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${examScorecardPreviewData.is_approved_by_dean ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-slate-100 text-slate-700 border border-slate-300'}`}>
                      {examScorecardPreviewData.is_approved_by_dean ? `✅ Approved by Dean (${examScorecardPreviewData.approved_by_name || 'Dean'})` : '⏳ Pending Faculty Dean Approval'}
                    </span>
                  </div>
                  <h3 className="text-xl font-black text-slate-850 mt-2">{examScorecardPreviewData.title}</h3>
                  <p className="text-xs text-slate-600 font-semibold mt-0.5">
                    Course: [{examScorecardPreviewData.course_code}] {examScorecardPreviewData.course_name}
                    {examScorecardPreviewData.course_unit_name ? ` · Course Unit: [${examScorecardPreviewData.course_unit_code || ''}] ${examScorecardPreviewData.course_unit_name}` : ''}
                    {` · Academic Year: ${examScorecardPreviewData.academic_year || '2026/2027'} · Semester ${examScorecardPreviewData.semester || 1}`}
                  </p>
                </div>
                <button
                  onClick={() => setExamScorecardPreviewData(null)}
                  className="text-slate-400 hover:text-slate-600 font-extrabold text-xl p-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {/* Scorecard Header Card Simulation */}
              <div className={`rounded-2xl p-5 text-white space-y-3 ${examScorecardPreviewData.is_published ? 'bg-gradient-to-r from-emerald-900 to-slate-900' : 'bg-gradient-to-r from-amber-950 to-slate-900'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${examScorecardPreviewData.is_published ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}`}>
                    {examScorecardPreviewData.is_published
                      ? (examScorecardPreviewData.is_approved_by_dean ? '🟢 PUBLISHED & DEAN APPROVED (Ready for Candidates)' : '🟢 PUBLISHED BY AUTHOR (Awaiting Faculty Dean Approval)')
                      : '🟡 DRAFT MODE (Saved as Draft — Click "Publish Exam" below when ready)'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {canEditThisStudio && (
                      <button
                        type="button"
                        onClick={() => setShowStudioSectionsEditor(prev => !prev)}
                        className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white rounded-xl text-xs font-extrabold border border-white/20 cursor-pointer"
                      >
                        ⚙️ {showStudioSectionsEditor ? 'Hide Sections Config' : 'Configure Sections (A, B, C) & Instructions'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-black/20 p-3.5 rounded-xl border border-white/10 text-xs">
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">Pass Grade Target</span>
                    <span className="font-extrabold text-emerald-300">{examScorecardPreviewData.pass_mark ?? examScorecardPreviewData.pass_percentage ?? 50.0}%</span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">Exam Duration</span>
                    <span className="font-extrabold text-white">{examScorecardPreviewData.duration_minutes} Mins</span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">Total Questions</span>
                    <span className="font-extrabold text-white">{allStudioQuestions.length} Questions</span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">Paper Sections</span>
                    <span className="font-extrabold text-purple-300">{studioSectionsConfig.map(s => `Sec ${s.code}`).join(', ')}</span>
                  </div>
                  <div>
                    <span className="text-white/60 text-[10px] uppercase font-bold block">Target Cohort</span>
                    <span className="font-extrabold text-amber-300">
                      {examScorecardPreviewData.year_of_study === 0 ? 'All Years' : `Year ${examScorecardPreviewData.year_of_study}`} · Sem {examScorecardPreviewData.semester || 1}
                    </span>
                  </div>
                </div>
              </div>

              {/* Paper Instructions & Sections Configuration Drawer (Sections A, B, C, D) */}
              {showStudioSectionsEditor && canEditThisStudio && (
                <div className="p-5 bg-slate-50 border-2 border-emerald-300 rounded-2xl space-y-4 text-xs animate-fade-in">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                    <div>
                      <h4 className="font-black text-slate-900 uppercase text-xs">
                        📐 Paper Structure: Sections (A, B, C) &amp; Candidate Instructions
                      </h4>
                      <p className="text-[10.5px] text-slate-500">
                        Configure your exam sections to match CIU university paper formats (e.g. Section A: MCQs, Section B: Structured/Calculations, Section C: Essays).
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setStudioSectionsConfig([
                          { code: 'A', title: 'SECTION A: Multiple Choice Questions (20 Marks)', instructions: 'Attempt ALL twenty (20) questions in this section. Each question carries 1 mark.', total_marks: 20, compulsory: true },
                          { code: 'B', title: 'SECTION B: Short Answer, Calculation & Tabular Questions (40 Marks)', instructions: 'Attempt ALL questions in this section. Show all statistical/mathematical formulas and working.', total_marks: 40, compulsory: true },
                          { code: 'C', title: 'SECTION C: Long Essay / Case Scenario Questions (40 Marks)', instructions: 'Answer ANY TWO (2) questions from this section. Each question carries 20 marks.', total_marks: 40, compulsory: false }
                        ])}
                        className="px-2.5 py-1 bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300 rounded-lg text-[10px] font-bold cursor-pointer"
                      >
                        Preset 1: 3-Section (A: MCQ, B: Calc/Short, C: Essay)
                      </button>
                      <button
                        type="button"
                        onClick={() => setStudioSectionsConfig([
                          { code: 'A', title: 'SECTION A: Compulsory Case Study, Tabular & Quantitative Analysis (40 Marks)', instructions: 'Question 1 is COMPULSORY. Show all accounting schedules / statistical tables and calculations clearly.', total_marks: 40, compulsory: true },
                          { code: 'B', title: 'SECTION B: Applied Problem Solving & Essay Questions (60 Marks)', instructions: 'Attempt ANY THREE (3) questions from this section. Each question carries 20 marks.', total_marks: 60, compulsory: false }
                        ])}
                        className="px-2.5 py-1 bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300 rounded-lg text-[10px] font-bold cursor-pointer"
                      >
                        Preset 2: 2-Section (A: Compulsory Case/Calc, B: Choice)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-emerald-50/50 rounded-xl border border-emerald-200">
                    <div>
                      <label className="block font-extrabold text-[10px] text-slate-800 uppercase mb-1">Pass Mark % *</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={studioPassMark}
                          onChange={(e) => setStudioPassMark(e.target.value)}
                          className="w-28 px-3 py-1.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-850 text-xs focus:ring-1 focus:ring-emerald-500"
                          placeholder="50"
                        />
                        <span className="text-[10.5px] text-slate-600 font-semibold">% required score to pass</span>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block font-extrabold text-[10px] text-slate-700 uppercase mb-1">General Candidate Instructions</label>
                    <textarea
                      rows={3}
                      value={studioPaperInstructions}
                      onChange={(e) => setStudioPaperInstructions(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-medium"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-[10px] text-slate-700 uppercase">Configured Paper Sections ({studioSectionsConfig.length})</span>
                      <button
                        type="button"
                        onClick={() => {
                          const nextCode = String.fromCharCode(65 + studioSectionsConfig.length);
                          setStudioSectionsConfig(prev => [
                            ...prev,
                            { code: nextCode, title: `SECTION ${nextCode}: Additional Section`, instructions: 'Attempt questions as instructed.', total_marks: 20, compulsory: false }
                          ]);
                        }}
                        className="px-2.5 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-bold rounded-lg text-[10px] cursor-pointer"
                      >
                        + Add Section
                      </button>
                    </div>

                    {studioSectionsConfig.map((sec, sIdx) => (
                      <div key={sIdx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 bg-white p-2.5 rounded-xl border border-slate-200 items-center">
                        <div className="sm:col-span-1">
                          <input
                            type="text"
                            value={sec.code}
                            onChange={(e) => {
                              const next = [...studioSectionsConfig];
                              next[sIdx] = { ...next[sIdx], code: e.target.value.toUpperCase() };
                              setStudioSectionsConfig(next);
                            }}
                            className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-black text-center"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <input
                            type="text"
                            value={sec.title}
                            onChange={(e) => {
                              const next = [...studioSectionsConfig];
                              next[sIdx] = { ...next[sIdx], title: e.target.value };
                              setStudioSectionsConfig(next);
                            }}
                            placeholder="Section Title"
                            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-bold"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <input
                            type="text"
                            value={sec.instructions}
                            onChange={(e) => {
                              const next = [...studioSectionsConfig];
                              next[sIdx] = { ...next[sIdx], instructions: e.target.value };
                              setStudioSectionsConfig(next);
                            }}
                            placeholder="Section Instructions"
                            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div className="sm:col-span-2 flex items-center gap-1">
                          <input
                            type="number"
                            value={sec.total_marks || 20}
                            onChange={(e) => {
                              const next = [...studioSectionsConfig];
                              next[sIdx] = { ...next[sIdx], total_marks: parseInt(e.target.value) || 0 };
                              setStudioSectionsConfig(next);
                            }}
                            className="w-16 px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-bold text-center"
                          />
                          <span className="text-[10px] font-bold text-slate-500">Marks</span>
                        </div>
                        <div className="sm:col-span-1 text-right">
                          {studioSectionsConfig.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setStudioSectionsConfig(studioSectionsConfig.filter((_, i) => i !== sIdx))}
                              className="px-2 py-1 text-red-600 hover:bg-red-50 rounded font-bold cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingPaperConfig}
                      onClick={() => handleSavePaperConfig(examScorecardPreviewData.id)}
                      className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold rounded-xl text-xs shadow-sm cursor-pointer"
                    >
                      {savingPaperConfig ? 'Saving...' : '💾 Save Paper Instructions & Sections'}
                    </button>
                  </div>
                </div>
              )}

              {/* Candidate Instructions Display Banner */}
              {studioPaperInstructions && !showStudioSectionsEditor && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold uppercase text-[10.5px] text-amber-950">📋 Official Candidate Instructions</span>
                    {canEditThisStudio && (
                      <button
                        type="button"
                        onClick={() => setShowStudioSectionsEditor(true)}
                        className="text-[10px] font-bold text-amber-900 underline cursor-pointer"
                      >
                        ✏️ Edit Instructions &amp; Sections
                      </button>
                    )}
                  </div>
                  <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{studioPaperInstructions}</p>
                </div>
              )}

              {/* Section Filter Tabs & Add Question Toolbar */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setStudioActiveSection('ALL')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${studioActiveSection === 'ALL'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                    >
                      All Sections ({allStudioQuestions.length})
                    </button>
                    {studioSectionsConfig.map(sec => {
                      const count = allStudioQuestions.filter(q => (q.section || 'A').toUpperCase() === sec.code).length;
                      return (
                        <button
                          key={sec.code}
                          type="button"
                          onClick={() => setStudioActiveSection(sec.code)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${studioActiveSection === sec.code
                            ? 'bg-purple-700 text-white shadow-xs'
                            : 'bg-purple-50 text-purple-900 border border-purple-200 hover:bg-purple-100'
                            }`}
                        >
                          Section {sec.code} ({count})
                        </button>
                      );
                    })}
                  </div>

                  {canEditThisStudio && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={downloadSampleAikenExam}
                        className="px-3 py-2 bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 text-xs font-extrabold rounded-xl transition-all cursor-pointer"
                        title="Download the official CIU Question Paper .TXT Template with Sections A, B, C, Calculations, Images & Tabular Data"
                      >
                        📥 Sample .TXT Template
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedExam(examScorecardPreviewData);
                          setExamTxtMode('append');
                          setExamTxtFile(null);
                          setExamTxtText('');
                          setExamTxtImageMap({});
                          setShowExamTxtModal(true);
                        }}
                        className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold rounded-xl shadow-sm transition-all cursor-pointer"
                        title="Upload or paste a .TXT Question Paper containing Sections (A, B, C), Calculations, Diagrams/Images, and Tabular Data"
                      >
                        📄 Upload .TXT Question Paper
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingExamQId(null);
                          resetStudioQuestionForm(studioActiveSection === 'ALL' ? 'A' : studioActiveSection);
                          setShowExamAddQ(true);
                        }}
                        className="px-3.5 py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-extrabold rounded-xl shadow-sm transition-all cursor-pointer"
                      >
                        ➕ Add Question ({studioActiveSection === 'ALL' ? 'Section A/B/C' : `Section ${studioActiveSection}`})
                      </button>
                    </div>
                  )}
                </div>

                {/* Add New Question Studio Form */}
                {showExamAddQ && !editingExamQId && renderStudioQuestionEditor(examScorecardPreviewData.id, null)}

                {/* Questions Breakdown Grouped by Section */}
                {filteredStudioQuestions.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-slate-500 text-xs italic">
                    No examination questions in {studioActiveSection === 'ALL' ? 'this paper' : `Section ${studioActiveSection}`} yet. Click &quot;➕ Add Question&quot; above to add MCQs, Structured, Calculations, Images, or Tabular questions.
                  </div>
                ) : (
                  <div className="space-y-5">
                    {(studioActiveSection === 'ALL' ? studioSectionsConfig : studioSectionsConfig.filter(s => s.code === studioActiveSection)).map(secObj => {
                      const secQuestions = filteredStudioQuestions.filter(q => (q.section || 'A').toUpperCase() === secObj.code);
                      if (secQuestions.length === 0 && studioActiveSection === 'ALL') return null;

                      return (
                        <div key={secObj.code} className="space-y-3">
                          <div className="p-3 bg-slate-900 text-white rounded-2xl flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h5 className="font-black text-xs uppercase tracking-wide text-emerald-300">
                                {secObj.title || `SECTION ${secObj.code}`}
                              </h5>
                              {secObj.instructions && (
                                <p className="text-[11px] text-slate-300">{secObj.instructions}</p>
                              )}
                            </div>
                            <span className="px-2.5 py-1 rounded-lg bg-white/10 text-[10px] font-extrabold">
                              {secQuestions.length} Question{secQuestions.length === 1 ? '' : 's'} · {secObj.total_marks || secQuestions.reduce((a, b) => a + (b.points || 1), 0)} Marks
                            </span>
                          </div>

                          {secQuestions.map((q, idx) => {
                            const isEditing = editingExamQId === q.id;
                            if (isEditing) {
                              return (
                                <Fragment key={q.id}>
                                  {renderStudioQuestionEditor(examScorecardPreviewData.id, q.id)}
                                </Fragment>
                              );
                            }

                            const qType = q.question_type || 'mcq';
                            const qPoints = q.points || 1.0;
                            const typeBadges = {
                              mcq: { label: '🔘 Multiple Choice', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
                              structured: { label: '✍️ Structured / Essay', cls: 'bg-purple-100 text-purple-900 border-purple-200' },
                              calculation: { label: '🧮 Calculation & Formula', cls: 'bg-blue-100 text-blue-900 border-blue-200' },
                              tabular: { label: '📊 Tabular / Schedule', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
                              fill_blank: { label: '🔤 Fill-in-Blank / Matching', cls: 'bg-teal-100 text-teal-900 border-teal-200' }
                            };
                            const badge = typeBadges[qType] || typeBadges.structured;

                            return (
                              <div key={q.id || idx} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="space-y-1.5 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[9.5px] font-black uppercase">
                                        Section {q.section || 'A'}
                                      </span>
                                      <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase border ${badge.cls}`}>
                                        {badge.label}
                                      </span>
                                      <span className="text-[10px] font-extrabold bg-white text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                                        {qPoints} Mark{qPoints > 1 ? 's' : ''}
                                      </span>
                                      {q.allow_student_calculation && (
                                        <span className="text-[9.5px] font-bold bg-blue-50 text-blue-800 px-2 py-0.5 rounded border border-blue-200">
                                          🧮 Calc Pad Enabled
                                        </span>
                                      )}
                                      {q.allow_student_table && (
                                        <span className="text-[9.5px] font-bold bg-amber-50 text-amber-900 px-2 py-0.5 rounded border border-amber-200">
                                          📊 Student Table Enabled
                                        </span>
                                      )}
                                      {q.allow_student_graph && (
                                        <span className="text-[9.5px] font-bold bg-indigo-50 text-indigo-900 px-2 py-0.5 rounded border border-indigo-200">
                                          📈 Graph Canvas Enabled
                                        </span>
                                      )}
                                    </div>
                                    <span className="font-bold text-slate-900 text-xs block whitespace-pre-wrap leading-relaxed">
                                      Q{q.question_number || idx + 1}: {q.question_text}
                                    </span>
                                  </div>

                                  {canEditThisStudio && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingExamQId(q.id);
                                        setShowExamAddQ(false);
                                        setExamQEditForm({
                                          section: q.section || 'A',
                                          question_number: q.question_number || '',
                                          question_type: q.question_type || 'mcq',
                                          question_text: q.question_text || '',
                                          points: q.points || 1.0,
                                          guidelines: q.guidelines || '',
                                          option_a: q.option_a || '',
                                          option_b: q.option_b || '',
                                          option_c: q.option_c || '',
                                          option_d: q.option_d || '',
                                          correct_option: q.correct_option || 'A',
                                          sub_parts: Array.isArray(q.sub_parts) ? q.sub_parts : [],
                                          table_data: q.table_data || null,
                                          image_data: q.image_data || '',
                                          image_caption: q.image_caption || '',
                                          formula_data: q.formula_data || '',
                                          allow_student_table: Boolean(q.allow_student_table),
                                          allow_student_calculation: Boolean(q.allow_student_calculation),
                                          allow_student_graph: Boolean(q.allow_student_graph)
                                        });
                                      }}
                                      className="px-2.5 py-1 bg-amber-100 text-amber-900 hover:bg-amber-200 text-[10px] font-extrabold rounded-lg border border-amber-300 cursor-pointer shrink-0"
                                    >
                                      ✏️ Edit Question &amp; Attach Tables/Images
                                    </button>
                                  )}
                                </div>

                                {/* Formula Reference Box */}
                                {q.formula_data && (
                                  <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                                    <span className="text-[9.5px] font-sans font-extrabold uppercase text-blue-800 block mb-0.5">🧮 Formula / Given Parameters:</span>
                                    {q.formula_data}
                                  </div>
                                )}

                                {/* Uploaded Question Image / Diagram with Lightbox Preview */}
                                {q.image_data && (
                                  <div className="p-3 bg-white border border-slate-200 rounded-xl text-center space-y-1 group">
                                    <div
                                      className="relative inline-block cursor-pointer"
                                      onClick={() => setLightboxImage({ src: q.image_data, caption: q.image_caption || 'Question diagram' })}
                                      title="Click to view full size diagram"
                                    >
                                      <img
                                        src={q.image_data}
                                        alt={q.image_caption || 'Question diagram'}
                                        className="max-h-64 mx-auto rounded-lg object-contain hover:brightness-95 transition"
                                      />
                                      <div className="absolute bottom-1 right-1 px-2 py-0.5 bg-black/70 hover:bg-black/90 text-white text-[9.5px] font-bold rounded flex items-center gap-1 shadow-xs">
                                        🔍 Enlarge
                                      </div>
                                    </div>
                                    {q.image_caption && (
                                      <p className="text-[11px] font-bold text-slate-600 italic">{q.image_caption}</p>
                                    )}
                                  </div>
                                )}

                                {/* Question Tabular Data */}
                                <QuestionTableViewer tableData={q.table_data} rawText={q.question_text} />

                                {/* Sub-parts Display (a, b, c...) */}
                                {Array.isArray(q.sub_parts) && q.sub_parts.length > 0 && (
                                  <div className="space-y-1.5 pl-3 border-l-2 border-purple-300">
                                    {q.sub_parts.map((sp, spIdx) => (
                                      <div key={spIdx} className="flex items-start justify-between gap-2 bg-white p-2 rounded-lg border border-slate-200 text-xs">
                                        <div>
                                          <strong className="text-purple-900 mr-1.5">{sp.label || `(${String.fromCharCode(97 + spIdx)})`}</strong>
                                          <span className="text-slate-800">{sp.text}</span>
                                        </div>
                                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-900 font-extrabold text-[10px] shrink-0">
                                          {sp.points || 1} Marks
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* MCQ Options */}
                                {qType === 'mcq' && (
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

                                {q.guidelines && (
                                  <p className="text-[10.5px] text-slate-500 italic bg-white p-2 rounded-lg border border-slate-200">
                                    <strong className="not-italic text-slate-700">📋 Marking Scheme / Rubric:</strong> {q.guidelines}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Studio Modal Footer Actions (Download, Author Publish, Faculty Dean Approve) */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setExamScorecardPreviewData(null)}
                    className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer"
                  >
                    Close Studio
                  </button>
                  <button
                    onClick={() => handleDownloadExamTxt(examScorecardPreviewData)}
                    className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title="Download Exam Paper in TXT Format"
                  >
                    <span>📄 Download TXT Paper</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!isExecutiveReadOnly && isAuthorOrAdmin && (!isLecturer || !examScorecardPreviewData.is_approved_by_dean) && (
                    <button
                      onClick={async () => {
                        await handleToggleExamPublish(examScorecardPreviewData);
                        const updated = await api.get(`/exams/${examScorecardPreviewData.id}/preview_scorecard/`);
                        setExamScorecardPreviewData(updated);
                      }}
                      className={`px-5 py-2 text-xs font-extrabold rounded-xl transition-all shadow-sm cursor-pointer ${examScorecardPreviewData.is_published
                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                    >
                      {examScorecardPreviewData.is_published ? '📁 Revert to Draft (Unpublish)' : '🚀 Publish Exam (Submit for Dean Approval)'}
                    </button>
                  )}

                  {canApproveExam && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!isAdmin && !examScorecardPreviewData.is_published && !examScorecardPreviewData.is_approved_by_dean}
                        onClick={() => handleToggleDeanApproval(examScorecardPreviewData)}
                        className={`px-5 py-2 text-xs font-extrabold rounded-xl transition-all shadow-sm cursor-pointer disabled:opacity-50 ${examScorecardPreviewData.is_approved_by_dean
                          ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                          : 'bg-emerald-800 hover:bg-emerald-900 text-white'
                          }`}
                      >
                        {examScorecardPreviewData.is_approved_by_dean
                          ? '↩️ Revoke Faculty Dean Approval'
                          : '✅ Approve Published Exam (Faculty Dean)'}
                      </button>
                      {(examScorecardPreviewData.is_published || examScorecardPreviewData.is_approved_by_dean) && (
                        <button
                          type="button"
                          onClick={() => handleOpenSendBackModal(examScorecardPreviewData)}
                          className="px-4 py-2 text-xs font-extrabold rounded-xl bg-amber-500 hover:bg-amber-600 text-white transition-all shadow-sm cursor-pointer"
                        >
                          ↩️ Send Back for Revision
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

            </div>
          </div>
        );
      })()}

      {/* MODAL: RICH STUDIO & AIKEN TXT EXAM IMPORT & TRANSLATION */}
      {showExamTxtModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-5xl lg:max-w-6xl w-full p-6 md:p-7 space-y-4 shadow-2xl border border-teal-200">
            <div className="flex justify-between items-start border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-teal-100 text-teal-900 border border-teal-300">
                    📄 CIU Studio .TXT Question Paper Importer
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-200">
                    Sections A, B, C · Calc · Tables · Images
                  </span>
                </div>
                <h3 className="text-base font-black text-slate-900 mt-1.5">
                  {examTxtMode === 'append'
                    ? `Import .TXT Question Paper into "${(examScorecardPreviewData || selectedExam)?.title}"`
                    : 'Upload & Translate .TXT Question Paper into Draft Exam'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  Supports multi-section exams (Sections A, B, C), MCQs, Calculations/Formulas, Pipe Tables, Sub-parts (a, b, c), and Diagram Uploads.
                </p>
              </div>
              <button onClick={() => setShowExamTxtModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleUploadTxtExam} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                
                {/* Left Column: Template Syntax & Exam Metadata */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  {/* Template Format Reference Card */}
                  <div className="p-3 bg-teal-50/90 border border-teal-200 rounded-xl space-y-2 text-teal-950">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-extrabold text-[10.5px] uppercase tracking-wide text-teal-900">
                        📐 Template Syntax Guide:
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setExamTxtFile(null);
                            setExamTxtText(SAMPLE_STUDIO_QUESTION_PAPER_TXT);
                          }}
                          className="px-2 py-0.5 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-[10px] font-extrabold shadow-2xs cursor-pointer"
                        >
                          ✨ Load Sample Paper
                        </button>
                        <button
                          type="button"
                          onClick={downloadSampleAikenExam}
                          className="px-2 py-0.5 bg-white hover:bg-teal-100 text-teal-900 border border-teal-300 rounded-lg text-[10px] font-extrabold cursor-pointer"
                        >
                          📥 Download Template
                        </button>
                      </div>
                    </div>
                    <div className="font-mono text-[9.5px] bg-white p-2 rounded-lg border border-teal-200 text-slate-700 leading-relaxed overflow-x-auto max-h-24 custom-scrollbar">
                      <strong className="text-emerald-800">SECTION A: MCQs (20 MARKS)</strong> — Q1. [TYPE: mcq] [MARKS: 2] ... ANSWER: B<br />
                      <strong className="text-blue-800">SECTION B: CALCULATIONS &amp; TABLES</strong> — FORMULA: NPV = ∑ [CF_t / (1 + r)^t] - C_0<br />
                      <strong>TABLE_TITLE:</strong> Projected Cash Flows | Year | Inflow | Outflow |<br />
                      <strong>IMAGE:</strong> diagram1.png | <strong>MARKING GUIDE:</strong> Award 6 marks for working.
                    </div>
                  </div>

                  {examTxtMode === 'new' && (
                    <div className="space-y-2.5">
                      {/* Pick from Exam Timetable Slot */}
                      <div>
                        <label className="block text-[11px] font-extrabold text-emerald-900 uppercase mb-1">
                          🗓️ {isAdmin ? 'Pick Exam Timetable Slot (Optional for Admins)' : 'Pick Exam Timetable Slot (Required for Lecturers) *'}
                        </label>
                        <select
                          value={examTxtTimetableId}
                          onChange={(e) => {
                            const ttId = e.target.value;
                            setExamTxtTimetableId(ttId);
                            const slot = myTimetableSlots.find(s => String(s.id) === String(ttId));
                            if (slot) {
                              if (slot.course_unit) setExamTxtCourseUnit(String(slot.course_unit));
                              if (slot.title) setExamTxtTitle(slot.title);
                              if (slot.duration_minutes) setExamTxtDuration(slot.duration_minutes);
                              if (slot.exam_date && slot.start_time) {
                                setExamTxtScheduledStart(`${slot.exam_date}T${String(slot.start_time).slice(0, 5)}`);
                              }
                              if (slot.exam_date && slot.end_time) {
                                setExamTxtDueDate(`${slot.exam_date}T${String(slot.end_time).slice(0, 5)}`);
                              }
                            }
                          }}
                          className="w-full px-2.5 py-1.5 bg-white border border-emerald-300 rounded-lg text-xs font-bold text-slate-800"
                        >
                          <option value="">-- {isAdmin ? 'Optional: Select Timetabled Slot' : 'Select Timetabled Slot (Auto-fills details)'} --</option>
                          {myTimetableSlots.map(slot => {
                            const slotTaken = Boolean(slot.exam) || exams.some(e => e.id === slot.exam);
                            return (
                              <option key={slot.id} value={slot.id} disabled={slotTaken}>
                                {slotTaken ? '✅ [Exam Already Set] ' : ''}[{slot.course_unit_code || slot.course_code}] {slot.course_unit_name || slot.title} — {slot.exam_date} ({String(slot.start_time || '').slice(0, 5)} - {String(slot.end_time || '').slice(0, 5)})
                              </option>
                            );
                          })}
                        </select>

                        {isAdmin && (
                          <div className="p-2 bg-indigo-50/90 border border-indigo-200 rounded-lg space-y-1 mt-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-extrabold text-indigo-900 uppercase">
                                ⚡ Admin Direct Action
                              </span>
                              <span className="text-[9px] font-mono font-bold bg-indigo-200 text-indigo-900 px-1 py-0.2 rounded">ADMIN</span>
                            </div>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <label className="flex items-center space-x-1.5 text-slate-700 cursor-pointer font-medium p-1 bg-white rounded border border-indigo-100">
                                <input
                                  type="checkbox"
                                  checked={adminDirectApproval}
                                  onChange={(e) => setAdminDirectApproval(e.target.checked)}
                                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                                />
                                <span className="font-bold text-[10.5px] text-slate-800">Direct Approval</span>
                              </label>
                              <label className="flex items-center space-x-1.5 text-slate-700 cursor-pointer font-medium p-1 bg-white rounded border border-indigo-100">
                                <input
                                  type="checkbox"
                                  checked={adminDirectPublish}
                                  onChange={(e) => setAdminDirectPublish(e.target.checked)}
                                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                                />
                                <span className="font-bold text-[10.5px] text-slate-800">Publish Immediately</span>
                              </label>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[11px] font-bold text-slate-700 uppercase">Target Course Unit *</label>
                            <span className="text-[10px] text-slate-400 font-semibold">{filteredTxtCourseUnits.length} avail</span>
                          </div>
                          <input
                            type="text"
                            placeholder="🔍 Filter unit..."
                            value={examTxtUnitSearchQuery}
                            onChange={(e) => setExamTxtUnitSearchQuery(e.target.value)}
                            className="w-full px-2 py-1 mb-1 bg-white border border-slate-200 rounded text-[11px] placeholder:text-slate-400 focus:ring-1 focus:ring-brand-light"
                          />
                          <select
                            value={examTxtCourseUnit}
                            onChange={(e) => setExamTxtCourseUnit(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                            required={!examTxtTimetableId}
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
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold"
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
                          placeholder="e.g. End of Semester Final Examination"
                          value={examTxtTitle}
                          onChange={(e) => setExamTxtTitle(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
                          required
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Duration (mins)</label>
                          <input
                            type="number"
                            value={examTxtDuration}
                            onChange={(e) => setExamTxtDuration(e.target.value)}
                            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Pass Mark % *</label>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            value={examTxtPassMark}
                            onChange={(e) => setExamTxtPassMark(e.target.value)}
                            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                            placeholder="50"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Start Time (EAT)</label>
                          <input
                            type="datetime-local"
                            value={examTxtScheduledStart}
                            onChange={(e) => setExamTxtScheduledStart(e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 font-bold uppercase mb-0.5">Due Date (EAT)</label>
                          <input
                            type="datetime-local"
                            value={examTxtDueDate}
                            onChange={(e) => setExamTxtDueDate(e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Column: File Upload, Diagrams & Direct Editor */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  {/* Step 1: Select .TXT File & Optional Companion Images */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="p-2.5 bg-white border border-slate-200 rounded-xl space-y-1">
                      <label className="block text-slate-800 font-extrabold uppercase text-[10px]">
                        1. Select .TXT File
                      </label>
                      <input
                        type="file"
                        accept=".txt"
                        onChange={(e) => setExamTxtFile(e.target.files[0])}
                        className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[11px] file:font-bold file:bg-teal-600 file:text-white hover:file:bg-teal-700 cursor-pointer"
                      />
                      {examTxtFile && (
                        <p className="text-[10px] font-bold text-emerald-700">✓ {examTxtFile.name}</p>
                      )}
                    </div>

                    <div className="p-2.5 bg-white border border-slate-200 rounded-xl space-y-1">
                      <label className="block text-slate-800 font-extrabold uppercase text-[10px]">
                        2. Companion Images (Optional)
                      </label>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleTxtCompanionImagesChange}
                        className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[11px] file:font-bold file:bg-purple-600 file:text-white hover:file:bg-purple-700 cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Attached Companion Images Preview Chips */}
                  {Object.keys(examTxtImageMap).length > 0 && (
                    <div className="p-2 bg-purple-50 border border-purple-200 rounded-xl space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase text-purple-900">
                          🖼️ Attached Images ({Object.keys(examTxtImageMap).length}):
                        </span>
                        <button
                          type="button"
                          onClick={() => setExamTxtImageMap({})}
                          className="text-[10px] font-bold text-red-600 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto custom-scrollbar">
                        {Object.entries(examTxtImageMap).map(([fname, dataUri]) => (
                          <button
                            key={fname}
                            type="button"
                            onClick={() => {
                              setExamTxtText(prev => `${prev}\nIMAGE: ${fname}\nIMAGE_CAPTION: Figure - ${fname.replace(/\.[^/.]+$/, '')}\n`);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white hover:bg-purple-100 text-purple-950 border border-purple-300 rounded-md text-[10px] font-bold cursor-pointer"
                          >
                            <img src={dataUri} alt={fname} className="w-3.5 h-3.5 rounded object-cover" />
                            <span>+ {fname}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="relative flex py-0.5 items-center">
                    <div className="flex-grow border-t border-slate-200"></div>
                    <span className="flex-shrink mx-2 text-slate-400 text-[10px] uppercase font-bold">Or Paste / Edit .TXT Content Directly</span>
                    <div className="flex-grow border-t border-slate-200"></div>
                  </div>

                  <div>
                    <textarea
                      rows={examTxtMode === 'new' ? 7 : 11}
                      value={examTxtText}
                      onChange={(e) => setExamTxtText(e.target.value)}
                      placeholder="Paste your multi-section question paper (.txt) with SECTION A, SECTION B, SECTION C, FORMULA:, TABLE_TITLE:, | Col1 | Col2 |, IMAGE:, (a) sub-parts, or Aiken MCQs here..."
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono text-[11px] resize-none custom-scrollbar"
                    />
                  </div>
                </div>

              </div>

              {/* Symmetrical Action Buttons */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={downloadSampleAikenExam}
                  className="text-teal-700 hover:text-teal-900 text-[11px] font-extrabold underline flex items-center space-x-1 cursor-pointer"
                >
                  <span>📥 Download Sample Question Paper Template (.TXT)</span>
                </button>

                <div className="grid grid-cols-2 gap-3 sm:w-auto min-w-[280px]">
                  <button
                    type="button"
                    onClick={() => setShowExamTxtModal(false)}
                    className="py-2.5 px-4 bg-slate-100 text-slate-600 font-bold rounded-xl hover:bg-slate-200 transition-all text-center cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="py-2.5 px-4 bg-teal-600 hover:bg-teal-700 text-white font-extrabold rounded-xl shadow-md disabled:opacity-50 transition-all text-center cursor-pointer"
                  >
                    {submitting ? 'Translating...' : examTxtMode === 'append' ? '⚡ Translate & Import' : '⚡ Translate & Create Exam'}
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
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase border ${(liveStudentsModal.data?.exam_status || liveStudentsModal.data?.test_status) === 'In Progress'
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
                      className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${liveStudentsModal.statusFilter === st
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
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${std.status === 'Submitted'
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
              {/* Proctoring & Camera Integrity Reference Panel for Lecturer / Admin Grading */}
              {(() => {
                const pSum = gradingAttempt.proctoring_summary || {};
                const camState = (pSum.camera_state || gradingAttempt.camera_state || 'unknown').toLowerCase();
                const hasViolation = Boolean(
                  pSum.has_proctoring_violation ||
                  ['camera_off', 'camera_blocked', 'face_not_visible'].includes(camState) ||
                  (gradingAttempt.camera_violation_count || 0) > 0
                );
                return (
                  <div className={`rounded-2xl p-4 border text-xs space-y-2 ${hasViolation ? 'bg-red-50 border-red-300 text-red-950' : 'bg-emerald-50/60 border-emerald-200 text-emerald-950'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black uppercase tracking-wide text-[11px] flex items-center gap-1.5">
                        <span>{hasViolation ? '🚨' : '📷'}</span>
                        <span>Proctoring &amp; Camera Integrity Summary (Consider While Grading)</span>
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${hasViolation ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white'}`}>
                        {pSum.camera_state_label || camState.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] font-bold">
                      <span>Camera On: <strong className="text-emerald-700">{Number(pSum.camera_on_incidents ?? 0)}</strong></span>
                      <span>•</span>
                      <span>Camera Off: <strong className={Number(pSum.camera_off_incidents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}>{Number(pSum.camera_off_incidents ?? 0)}</strong></span>
                      <span>•</span>
                      <span>Camera Blocked/Tape: <strong className={Number(pSum.camera_blocked_incidents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}>{Number(pSum.camera_blocked_incidents ?? 0)}</strong></span>
                      <span>•</span>
                      <span>No Face Detected: <strong className={Number(pSum.face_not_visible_incidents ?? 0) > 0 ? 'text-amber-700' : 'text-emerald-700'}>{Number(pSum.face_not_visible_incidents ?? 0)}</strong></span>
                      <span>•</span>
                      <span>Total Camera Violations: <strong className={Number(pSum.total_camera_violations ?? gradingAttempt.camera_violation_count ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'}>{Number(pSum.total_camera_violations ?? gradingAttempt.camera_violation_count ?? 0)}</strong></span>
                      <span>•</span>
                      <span>Tab Switches: <strong className={(gradingAttempt.tab_switches_count || 0) > 0 ? 'text-amber-700' : 'text-emerald-700'}>{gradingAttempt.tab_switches_count || 0}</strong></span>
                    </div>
                    {pSum.grading_advisory && (
                      <p className="text-[11px] font-semibold leading-snug pt-1 border-t border-slate-200/70">
                        {pSum.grading_advisory}
                      </p>
                    )}
                    <div className="pt-1.5 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleOpenCandidateSnapshots({
                          student: gradingAttempt.student,
                          name: gradingAttempt.student_name || gradingAttempt.student_username,
                          student_username: gradingAttempt.student_username,
                          exam: gradingAttempt.exam,
                          attempt_id: gradingAttempt.id,
                        })}
                        className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-extrabold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                      >
                        <span>🖼️</span>
                        <span>Inspect Stored Snapshots ({Number(pSum.snapshots_count ?? 0)})</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {gradingLoading ? (
                <div className="py-16 text-center space-y-3">
                  <div className="w-10 h-10 border-4 border-brand-light border-t-transparent rounded-full animate-spin mx-auto"></div>
                  <p className="text-xs font-bold text-slate-500">Loading structured questions and candidate responses...</p>
                </div>
              ) : (() => {
                const structuredQuestions = (gradingQuestions || []).filter(q => q.question_type !== 'mcq');
                if (structuredQuestions.length === 0) {
                  return (
                    <div className="bg-blue-50 border border-blue-200 rounded-2xl p-6 text-center space-y-2">
                      <span className="text-2xl">ℹ️</span>
                      <h4 className="text-sm font-black text-blue-900">All Questions Are Autograded MCQs</h4>
                      <p className="text-xs text-blue-700 max-w-md mx-auto">
                        This examination does not contain open-ended, calculation, or tabular questions. The candidate's score ({gradingAttempt.score}%) was autograded directly against official question keys.
                      </p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-6">
                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-4 text-xs text-emerald-950 flex items-center justify-between">
                      <div className="space-y-0.5">
                        <span className="font-extrabold uppercase text-[11px] tracking-wide text-emerald-800">Lecturer Evaluation Guidelines</span>
                        <p className="text-slate-600">Review student typed answers, calculations, and tabular work below, assign points awarded against each question's max points, and optionally provide examiner feedback.</p>
                      </div>
                      <span className="bg-emerald-700 text-white font-black px-2.5 py-1 rounded-xl text-xs whitespace-nowrap">
                        {structuredQuestions.length} Written {structuredQuestions.length === 1 ? 'Question' : 'Questions'}
                      </span>
                    </div>

                    {structuredQuestions.map((q, idx) => {
                      const rawAns = (gradingAttempt.answers || {})[String(q.id)] ?? (gradingAttempt.answers || {})[Number(q.id)] ?? '';
                      const rawAnsText = (typeof rawAns === 'object' && rawAns !== null) ? (rawAns.text || '') : (typeof rawAns === 'string' ? rawAns : '');
                      // Clean written answer without raw pipe table text lines
                      const studentAnswer = (rawAnsText || '')
                        .split('\n')
                        .filter(line => !line.trim().startsWith('|'))
                        .join('\n')
                        .trim();
                      const studentGraph = (typeof rawAns === 'object' && rawAns !== null) ? rawAns.graph_image : (gradingAttempt.answers?.[`${q.id}_graph`] || null);
                      const studentTable = (typeof rawAns === 'object' && rawAns !== null) ? (rawAns.table_data || rawAns.table) : null;
                      const wordCount = studentAnswer ? studentAnswer.trim().split(/\s+/).filter(Boolean).length : 0;
                      const maxPts = q.points || 1.0;
                      const gradeItem = gradingForm.grades?.[String(q.id)] || { points_awarded: 0, comment: '', max_points: maxPts };
                      const typeLabels = {
                        structured: '✍️ Structured / Essay',
                        calculation: '🧮 Calculation & Formula',
                        tabular: '📊 Tabular / Schedule',
                        fill_blank: '🔤 Fill-in-Blank / Matching'
                      };

                      return (
                        <div key={q.id} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
                          {/* Question Title & Max Points */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-black text-white uppercase tracking-wider bg-slate-800 px-2 py-0.5 rounded-md">
                                  Section {q.section || 'A'}
                                </span>
                                <span className="text-[10px] font-black text-brand-dark uppercase tracking-wider bg-brand-light/10 px-2 py-0.5 rounded-md">
                                  Question {q.question_number || idx + 1} • {typeLabels[q.question_type] || '✍️ Written'}
                                </span>
                              </div>
                              <h4 className="text-sm font-extrabold text-slate-850 whitespace-pre-wrap">{q.text || q.question_text}</h4>
                            </div>
                            <span className="text-xs font-black bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200 whitespace-nowrap">
                              Max: {maxPts} pts
                            </span>
                          </div>

                          {/* Formula / Given Parameters */}
                          {q.formula_data && (
                            <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl font-mono text-xs text-blue-950 whitespace-pre-wrap">
                              <span className="text-[9.5px] font-sans font-extrabold uppercase text-blue-800 block mb-0.5">🧮 Formula / Given Data:</span>
                              {q.formula_data}
                            </div>
                          )}

                          {/* Uploaded Question Image */}
                          {q.image_data && (
                            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1">
                              <img src={q.image_data} alt={q.image_caption || 'Question diagram'} className="max-h-48 mx-auto rounded-lg object-contain" />
                              {q.image_caption && <p className="text-[10.5px] font-bold text-slate-600 italic">{q.image_caption}</p>}
                            </div>
                          )}

                          {/* Tabular Data */}
                          {q.table_data && Array.isArray(q.table_data.headers) && q.table_data.headers.length > 0 && (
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
                                        <th key={hi} className="px-2.5 py-1.5 border-r border-slate-200 font-extrabold text-slate-800">{h}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {(q.table_data.rows || []).map((r, ri) => (
                                      <tr key={ri}>
                                        {r.map((c, ci) => (
                                          <td key={ci} className="px-2.5 py-1 border-r border-slate-100 text-slate-700">{c}</td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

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
                              <span className="font-mono text-slate-400">
                                {wordCount} words
                                {studentGraph && <span className="ml-1.5 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9.5px] font-black border border-emerald-300">✓ Graph Attached</span>}
                              </span>
                            </div>
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-800 font-normal leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto custom-scrollbar font-sans selection:bg-brand-light/20">
                              {studentAnswer ? (
                                studentAnswer
                              ) : (
                                <span className="text-slate-400 italic font-medium">[Candidate left this question blank / No answer provided]</span>
                              )}
                            </div>
                          </div>

                          {/* Candidate Submitted Plotted Graph */}
                          {studentGraph && (
                            <div className="p-3.5 bg-sky-50 border border-sky-300 rounded-xl space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-[10.5px] font-black text-sky-950 uppercase tracking-wide flex items-center gap-1.5">
                                  <span>📈</span>
                                  <span>Candidate Submitted Graph / Curve Plot</span>
                                </span>
                                <span className="text-[9.5px] font-bold text-sky-700 bg-sky-100 px-2 py-0.5 rounded border border-sky-200">
                                  Plotted &amp; Attached by Candidate
                                </span>
                              </div>
                              <div
                                className="text-center group relative cursor-pointer inline-block"
                                onClick={() => setLightboxImage({ src: studentGraph, caption: `Candidate Plotted Graph for Question ${q.question_number || idx + 1}` })}
                                title="Click to view full-size diagram"
                              >
                                <img
                                  src={studentGraph}
                                  alt="Candidate Submitted Graph"
                                  className="max-h-60 mx-auto rounded-lg object-contain border border-sky-300 bg-white p-1 hover:brightness-95 transition shadow-sm"
                                />
                                <div className="absolute bottom-2 right-2 px-2 py-0.5 bg-black/75 text-white text-[9.5px] font-bold rounded flex items-center gap-1">
                                  🔍 Enlarge Plot
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Candidate Submitted Attached Table */}
                          {studentTable && Array.isArray(studentTable.headers) && studentTable.headers.length > 0 ? (
                            <div className="p-3.5 bg-amber-50/70 border border-amber-300 rounded-xl space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-[10.5px] font-black text-amber-950 uppercase tracking-wide flex items-center gap-1.5">
                                  <span>📊</span>
                                  <span>Candidate Attached Table / Schedule</span>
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
                                        <th key={hi} className="px-2.5 py-1.5 border-r border-amber-200 font-extrabold text-amber-950">{h}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {(studentTable.rows || []).map((r, ri) => (
                                      <tr key={ri} className="hover:bg-amber-50/30">
                                        {r.map((c, ci) => (
                                          <td key={ci} className="px-2.5 py-1.5 border-r border-slate-100 text-slate-800 font-medium">{c || '-'}</td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          ) : (!studentTable && typeof rawAnsText === 'string' && rawAnsText.includes('|')) ? (
                            <div className="p-3.5 bg-amber-50/70 border border-amber-300 rounded-xl space-y-2">
                              <QuestionTableViewer rawText={rawAnsText} title="Candidate Attached Schedule / Table" />
                            </div>
                          ) : null}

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

      {/* Proctor Warning / Termination Modal */}
      {proctorModal.isOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
          onClick={() => {
            if (!proctorModal.loading) setProctorModal(prev => ({ ...prev, isOpen: false }));
          }}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className={`text-2xl p-2 rounded-2xl border ${proctorModal.actionType === 'terminate' ? 'bg-red-50 border-red-200 text-red-600' : 'bg-amber-50 border-amber-200 text-amber-600'}`}>
                  {proctorModal.actionType === 'terminate' ? '🛑' : '⚠️'}
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">
                    {proctorModal.actionType === 'terminate' ? 'Terminate Assessment Attempt' : 'Issue Proctor Warning'}
                  </h3>
                  <p className="text-slate-500 text-xs">
                    Candidate: <strong>{proctorModal.studentName}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={proctorModal.loading}
                onClick={() => setProctorModal(prev => ({ ...prev, isOpen: false }))}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmProctorAction} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">
                  {proctorModal.actionType === 'terminate' ? 'Termination Reason' : 'Alert Message'}
                </label>
                <textarea
                  rows={3}
                  value={proctorModal.message}
                  onChange={(e) => setProctorModal(prev => ({ ...prev, message: e.target.value }))}
                  placeholder="Enter message for candidate..."
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20 resize-none"
                  required
                />
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <button
                  type="button"
                  disabled={proctorModal.loading}
                  onClick={() => setProctorModal(prev => ({ ...prev, isOpen: false }))}
                  className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={proctorModal.loading || !proctorModal.message.trim()}
                  className={`flex-1 py-2 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer disabled:opacity-50 ${proctorModal.actionType === 'terminate'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                >
                  {proctorModal.loading ? 'Processing...' : (proctorModal.actionType === 'terminate' ? '🛑 Confirm Terminate' : '⚠️ Send Warning')}
                </button>
              </div>
            </form>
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

      {/* MODAL: DEAN SEND BACK EXAM WITH COMMENTS */}
      {sendBackModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2">
                <span className="text-xl">↩️</span>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm">Send Back Examination for Revision</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Faculty Dean &amp; Authorised Academic Reviewer Feedback</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSendBackModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Target Examination:</span>
              <p className="font-bold text-slate-800">{sendBackTargetExam?.title}</p>
              <p className="text-[11px] text-slate-500 font-medium">
                Course: [{sendBackTargetExam?.course_code}] {sendBackTargetExam?.course_name} · Lecturer: {sendBackTargetExam?.lecturer_name || 'Author'}
              </p>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="font-bold text-slate-700 block">
                Revision Instructions &amp; Dean Review Comments: <span className="text-red-500">*</span>
              </label>
              <textarea
                value={sendBackComments}
                onChange={(e) => setSendBackComments(e.target.value)}
                placeholder="Detail what the setting lecturer must revise (e.g., question weights, formatting, diagram clarity, or missing formulas) before this examination can be approved..."
                rows={4}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 outline-none leading-relaxed"
                required
              />
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSendBackModalOpen(false)}
                disabled={sendingBack}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSendBack}
                disabled={sendingBack || !sendBackComments.trim()}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs rounded-xl shadow-sm transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                {sendingBack ? 'Sending...' : '↩️ Send Back to Lecturer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PROCTORING SNAPSHOT HISTORY & RETENTION VIEWER */}
      {snapshotHistoryModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
              <div className="flex items-center space-x-2">
                <span className="text-xl">🖼️</span>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm">Stored Proctoring Surveillance Snapshots</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Candidate: {selectedSnapshotCandidate?.name || selectedSnapshotCandidate?.student_username || 'Student'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSnapshotHistoryModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 p-1 custom-scrollbar">
              {loadingSnapshots ? (
                <div className="py-12 text-center text-xs text-slate-500">Loading stored candidate snapshots...</div>
              ) : candidateSnapshots.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 bg-slate-50 rounded-2xl border border-slate-200">
                  No surveillance snapshot frames recorded for this candidate.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {candidateSnapshots.map(snap => (
                    <div
                      key={snap.id}
                      onClick={() => setInspectedSnapshot(snap)}
                      className="bg-slate-50 hover:bg-emerald-50/40 p-2.5 rounded-xl border border-slate-200 hover:border-emerald-400 space-y-1.5 text-xs cursor-pointer transition group"
                      title="Click to inspect individual snapshot details and prune date"
                    >
                      {snap.image_data ? (
                        <img src={snap.image_data} alt={`Surveillance frame #${snap.id}`} className="w-full h-32 object-cover rounded-lg bg-black" />
                      ) : (
                        <div className="w-full h-32 bg-slate-200 rounded-lg flex items-center justify-center text-slate-500 font-bold text-[11px]">Camera Off (No Frame)</div>
                      )}
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono text-slate-500" suppressHydrationWarning>#{snap.id} · {snap.captured_at_eat || formatUgandanTime(snap.captured_at)}</span>
                        <span className={`px-1.5 py-0.5 rounded font-bold ${snap.is_camera_active ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                          {snap.is_camera_active ? 'Camera OK' : 'Camera Off'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[9.5px]">
                        <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-bold">
                          {snap.effective_prune_at ? `🗓️ Prunes in ${snap.days_until_prune ?? '?'}d` : '📌 Pinned'}
                        </span>
                        <span className="text-emerald-700 font-extrabold group-hover:underline">🔍 View</span>
                      </div>
                      {snap.tab_switches_count > 0 && (
                        <span className="text-[10px] text-amber-700 font-bold block">⚠️ Tabs: {snap.tab_switches_count}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 shrink-0 text-xs">
              <span className="text-slate-400 text-[11px] font-medium">Automatic deletion after configured retention window ({proctoringSetting.snapshot_retention_days || 30} days).</span>
              <button
                type="button"
                onClick={() => setSnapshotHistoryModalOpen(false)}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Modal for Question Diagrams */}
      <ImageLightboxModal
        isOpen={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        src={lightboxImage?.src}
        caption={lightboxImage?.caption}
      />

      {/* Individual Database Snapshot Inspector Modal */}
      <SnapshotDetailModal
        snapshot={inspectedSnapshot}
        snapshotsList={candidateSnapshots}
        onClose={() => setInspectedSnapshot(null)}
        onSelectSnapshot={(snap) => setInspectedSnapshot(snap)}
        canManagePrune={Boolean(user?.is_superuser || ['admin', 'platform_coordinator', 'faculty_admin', 'dean'].includes(user?.role))}
        onSnapshotUpdated={(updated) => {
          setCandidateSnapshots((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        }}
        onSnapshotDeleted={(deletedId) => {
          setCandidateSnapshots((prev) => prev.filter((s) => s.id !== deletedId));
        }}
      />

      {/* MODAL: ALLOW REATTEMPT FOR FALSE SUBMISSION (SYSTEM ADMIN ONLY) */}
      {reattemptModal.isOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700">🔄</span>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">Allow Examination Reattempt</h3>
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
              <p>Exam: <strong className="text-slate-900">[{reattemptModal.courseCode}] {reattemptModal.paperTitle}</strong></p>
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
                  <span className="text-slate-700 font-semibold">Force override if scheduled examination deadline has passed</span>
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

    </div>
  );
}
