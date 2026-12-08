'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api, getApiBaseUrl, downloadProtectedFile } from '@/lib/api';
import ConfirmationModal from '@/components/ConfirmationModal';
import BulkPasswordResetModal from '@/components/BulkPasswordResetModal';
import { TableSkeleton } from '@/components/PortalSkeletons';
import ProctoringExportBar from '@/components/ProctoringExportBar';
import ProctoringSnapshotArchive, { SnapshotDetailModal } from '@/components/ProctoringSnapshotArchive';

export default function AdminPage() {
  const { user, refreshUserProfile } = useAuth();
  const [users, setUsers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [systemLogs, setSystemLogs] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [proctoringSetting, setProctoringSetting] = useState({ is_proctoring_enabled: true });
  const [loading, setLoading] = useState(true);

  // Tabs: 'users', 'temp_clearance', 'excel_onboarding', 'proctoring_monitor', 'ciu_cleared', 'invites', 'logs'
  const [activeTab, setActiveTab] = useState('users');

  // Temporary Clearance State
  const [tempClearances, setTempClearances] = useState([]);
  const [loadingTempClearances, setLoadingTempClearances] = useState(false);
  const [selectedStudentForClearance, setSelectedStudentForClearance] = useState('');
  const [clearanceScope, setClearanceScope] = useState('both');
  const [clearanceDurationDays, setClearanceDurationDays] = useState('7');
  const [clearanceReason, setClearanceReason] = useState('');
  const [studentSearchTerm, setStudentSearchTerm] = useState('');
  const [bulkClearanceFile, setBulkClearanceFile] = useState(null);
  const [uploadingBulkClearance, setUploadingBulkClearance] = useState(false);

  // Excel / Single Student Onboarding State
  const [onboardingMode, setOnboardingMode] = useState('single'); // 'single' or 'excel'
  const [singleRegNumber, setSingleRegNumber] = useState('');
  const [singleFullName, setSingleFullName] = useState('');
  const [singleEmail, setSingleEmail] = useState('');
  const [singleGender, setSingleGender] = useState('other');
  const [singleFaculty, setSingleFaculty] = useState('');
  const [singleYearOfStudy, setSingleYearOfStudy] = useState(1);
  const [singleSemester, setSingleSemester] = useState(1);
  const [singleInitialPassword, setSingleInitialPassword] = useState('');
  const [excelFile, setExcelFile] = useState(null);
  const [customDefaultPass, setCustomDefaultPass] = useState('');
  const [onboardingResults, setOnboardingResults] = useState([]);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [batchEntryYear, setBatchEntryYear] = useState(2026);
  const [batchIntake, setBatchIntake] = useState('August Intake');
  const [batchFacultyId, setBatchFacultyId] = useState('');
  const [onboardingSummary, setOnboardingSummary] = useState(null);
  const [singleEntryYear, setSingleEntryYear] = useState(2026);
  const [singleIntake, setSingleIntake] = useState('August Intake');

  // Bulk User Selection & Deletion State
  const [selectedUserIds, setSelectedUserIds] = useState([]);

  // User Directory Grouping, Filtering & Pagination State
  const [userGroupFilter, setUserGroupFilter] = useState('all'); // 'all', 'students', 'staff'
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('ALL');
  const [userGenderFilter, setUserGenderFilter] = useState('ALL');
  const [userYearFilter, setUserYearFilter] = useState('ALL');
  const [userSemesterFilter, setUserSemesterFilter] = useState('ALL');
  const [userIntakeFilter, setUserIntakeFilter] = useState('ALL');
  const [userClearanceFilter, setUserClearanceFilter] = useState('ALL'); // 'ALL', 'cleared', 'barred'
  const [userFacultyFilter, setUserFacultyFilter] = useState('ALL');
  const [userCourseFilter, setUserCourseFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Live Proctoring State
  const [liveProctorFeeds, setLiveProctorFeeds] = useState([]);
  const [loadingProctorFeeds, setLoadingProctorFeeds] = useState(false);
  const [proctorCategoryFilter, setProctorCategoryFilter] = useState('ALL');
  const [proctorFeedSearch, setProctorFeedSearch] = useState('');
  const [proctorFacultyFilter, setProctorFacultyFilter] = useState('ALL');
  const [proctorCourseFilter, setProctorCourseFilter] = useState('ALL');
  const [proctorUnitFilter, setProctorUnitFilter] = useState('ALL');
  const [retentionDaysInput, setRetentionDaysInput] = useState(30);
  const [snapshotHistoryModalOpen, setSnapshotHistoryModalOpen] = useState(false);
  const [proctorSubView, setProctorSubView] = useState('live'); // 'live' | 'archive'
  const [inspectedSnapshot, setInspectedSnapshot] = useState(null);
  const [candidateSnapshots, setCandidateSnapshots] = useState([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [selectedSnapshotCandidate, setSelectedSnapshotCandidate] = useState(null);

  // Logs filters & server pagination
  const [logLevelFilter, setLogLevelFilter] = useState('ALL');
  const [logSearch, setLogSearch] = useState('');
  const [logCurrentPage, setLogCurrentPage] = useState(1);
  const [logTotalPages, setLogTotalPages] = useState(1);
  const [logTotalCount, setLogTotalCount] = useState(0);
  const [logPageSize, setLogPageSize] = useState(50);

  // Form states (Create Invite)
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('student');
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteRoleFilter, setInviteRoleFilter] = useState('ALL');
  const [inviteStatusFilter, setInviteStatusFilter] = useState('ALL');
  const [invitePage, setInvitePage] = useState(1);
  const invitePageSize = 20;
  
  // UI states
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Form states (Edit User)
  const [courses, setCourses] = useState([]);
  const [courseUnits, setCourseUnits] = useState([]);
  const [editingUser, setEditingUser] = useState(null);
  const [editUsername, setEditUsername] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editGender, setEditGender] = useState('other');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState('student');
  const [editPassword, setEditPassword] = useState('');
  const [editTuitionPaid, setEditTuitionPaid] = useState(100.0);
  const [editRegNumber, setEditRegNumber] = useState('');
  const [editYearOfStudy, setEditYearOfStudy] = useState(1);
  const [editSemester, setEditSemester] = useState(1);
  const [editIntake, setEditIntake] = useState('August Intake');
  const [editEntryYear, setEditEntryYear] = useState(2026);
  const [editFaculty, setEditFaculty] = useState('');
  const [editAssignedCourses, setEditAssignedCourses] = useState([]);
  const [editAssignedFaculties, setEditAssignedFaculties] = useState([]);
  const [editAssignedCourseUnits, setEditAssignedCourseUnits] = useState([]);
  const [staffAssignedFaculties, setStaffAssignedFaculties] = useState([]);
  const [staffAssignedCourseUnits, setStaffAssignedCourseUnits] = useState([]);

  // Bulk Student Allocation State
  const [showBulkAssignModal, setShowBulkAssignModal] = useState(false);
  const [bulkYearOfStudy, setBulkYearOfStudy] = useState(1);
  const [bulkSemester, setBulkSemester] = useState(1);
  const [bulkFacultyId, setBulkFacultyId] = useState('');
  const [bulkCourseIds, setBulkCourseIds] = useState([]);

  // Bulk Staff Onboarding State (Excel .xls / .xlsx / .csv)
  const [showBulkStaffModal, setShowBulkStaffModal] = useState(false);
  const [bulkStaffFile, setBulkStaffFile] = useState(null);
  const [bulkStaffRole, setBulkStaffRole] = useState('lecturer');
  const [bulkStaffFacultyId, setBulkStaffFacultyId] = useState('');
  const [bulkStaffDefaultPassword, setBulkStaffDefaultPassword] = useState('Kampus@2026');
  const [uploadingBulkStaff, setUploadingBulkStaff] = useState(false);
  const [bulkStaffResult, setBulkStaffResult] = useState(null);

  // Bulk Course Units State (Excel .xls / .xlsx / .csv)
  const [showBulkCourseUnitsModal, setShowBulkCourseUnitsModal] = useState(false);
  const [bulkCourseUnitsFile, setBulkCourseUnitsFile] = useState(null);
  const [bulkCourseUnitsFacultyId, setBulkCourseUnitsFacultyId] = useState('');
  const [bulkCourseUnitsCourseId, setBulkCourseUnitsCourseId] = useState('');
  const [uploadingBulkCourseUnits, setUploadingBulkCourseUnits] = useState(false);
  const [bulkCourseUnitsResult, setBulkCourseUnitsResult] = useState(null);

  // Form state (Reset Password)
  const [resetUserObj, setResetUserObj] = useState(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [showResetPassVisibility, setShowResetPassVisibility] = useState(false);
  const [showEditPasswordVisibility, setShowEditPasswordVisibility] = useState(false);
  const [showStaffPasswordVisibility, setShowStaffPasswordVisibility] = useState(false);

  // Single Staff Onboarding State (Platform Coordinator & System Admin)
  const [showSingleStaffModal, setShowSingleStaffModal] = useState(false);
  const [staffFullName, setStaffFullName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState('lecturer');
  const [staffFacultyId, setStaffFacultyId] = useState('');
  const [staffGender, setStaffGender] = useState('other');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffPasswordMode, setStaffPasswordMode] = useState('auto');
  const [staffCustomPassword, setStaffCustomPassword] = useState('');
  const [createdStaffCredentials, setCreatedStaffCredentials] = useState(null);
  const [createdStudentCredentials, setCreatedStudentCredentials] = useState(null);
  const [submittingStaff, setSubmittingStaff] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [loadingInvites, setLoadingInvites] = useState(false);

  // Institutional Clearance Gate Settings (50% Tests & 100% Exams Requirements)
  const [clearanceGateSetting, setClearanceGateSetting] = useState({
    is_test_50_gate_enabled: true,
    is_exam_100_gate_enabled: true
  });
  const [togglingGate, setTogglingGate] = useState(false);

  // System Notice & Pre-Login Maintenance Broadcast State
  const [noticeData, setNoticeData] = useState(null);
  const [noticeActive, setNoticeActive] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState('System Update in Progress');
  const [noticeMessage, setNoticeMessage] = useState(
    'The myKampus portal is currently undergoing scheduled system updates and maintenance. You may experience brief intermittent connectivity. All exam and test submissions are safely preserved.'
  );
  const [noticeType, setNoticeType] = useState('warning');
  const [noticeBlocking, setNoticeBlocking] = useState(false);
  const [savingNotice, setSavingNotice] = useState(false);
  const [noticeSuccessMsg, setNoticeSuccessMsg] = useState('');
  const [noticeErrorMsg, setNoticeErrorMsg] = useState('');

  // Cleared Faculty Data & API Stream Segment Filter
  const [clearedFacultyData, setClearedFacultyData] = useState(null);
  const [loadingCleared, setLoadingCleared] = useState(false);
  const [selectedExamType, setSelectedExamType] = useState('ALL'); // 'ALL', 'EXAMS', 'TESTS'
  const [selectedClearanceAcad, setSelectedClearanceAcad] = useState('2026/2027');
  const [selectedClearanceSem, setSelectedClearanceSem] = useState('both'); // '1', '2', or 'both'
  const [selectedFacultyClearanceLevel, setSelectedFacultyClearanceLevel] = useState('ALL'); // 'ALL', '100', '50', '0'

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

  // Bulk Password Reset Modal State
  const [showBulkResetModal, setShowBulkResetModal] = useState(false);
  const [submittingBulkReset, setSubmittingBulkReset] = useState(false);

  // Fluid Proctor Action Modal State
  const [proctorModal, setProctorModal] = useState({
    isOpen: false,
    studentId: null,
    actionType: 'warning',
    message: '',
    loading: false
  });

  // Fluid Escape key dismiss for existing modals
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting && !proctorModal.loading) {
        if (resetUserObj) setResetUserObj(null);
        if (editingUser) setEditingUser(null);
        if (proctorModal.isOpen) setProctorModal(prev => ({ ...prev, isOpen: false }));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [resetUserObj, editingUser, submitting, proctorModal.isOpen, proctorModal.loading]);

  useEffect(() => {
    if (user && (user.role === 'admin' || user.role === 'platform_coordinator' || user.role === 'accounts')) {
      if (user.role === 'accounts') {
        setActiveTab('temp_clearance');
      }
      loadAdminData();
    }
  }, [user]);

  async function loadAdminData() {
    try {
      setLoading(true);
      const [usersData, facsData, crsData, unitsData, procData, noticeRes, gateRes] = await Promise.all([
        api.get('/admin/users/').catch(() => []),
        api.get('/faculties/').catch(() => []),
        api.get('/courses/').catch(() => []),
        api.get('/course-units/').catch(() => []),
        api.get('/proctoring-settings/').catch(() => ({ is_proctoring_enabled: true })),
        api.get('/system-notice/').catch(() => null),
        api.get('/clearance-gate-settings/').catch(() => ({ is_test_50_gate_enabled: true, is_exam_100_gate_enabled: true }))
      ]);
      setUsers(Array.isArray(usersData) ? usersData : (usersData?.results || []));
      setFaculties(Array.isArray(facsData) ? facsData : (facsData?.results || []));
      setCourses(Array.isArray(crsData) ? crsData : (crsData?.results || []));
      setCourseUnits(Array.isArray(unitsData) ? unitsData : (unitsData?.results || []));
      setProctoringSetting(procData || { is_proctoring_enabled: true });
      if (procData?.snapshot_retention_days) {
        setRetentionDaysInput(procData.snapshot_retention_days);
      }
      if (gateRes) {
        setClearanceGateSetting(gateRes);
      }
      if (noticeRes) {
        setNoticeData(noticeRes);
        setNoticeActive(Boolean(noticeRes.is_active));
        if (noticeRes.title) setNoticeTitle(noticeRes.title);
        if (noticeRes.message) setNoticeMessage(noticeRes.message);
        if (noticeRes.notice_type) setNoticeType(noticeRes.notice_type);
        setNoticeBlocking(Boolean(noticeRes.is_blocking));
      }
    } catch (err) {
      setErrorMsg('Failed to load admin resources.');
    } finally {
      setLoading(false);
    }
  }

  const loadSystemLogs = async (page = 1, pageSize = logPageSize, level = logLevelFilter, search = logSearch) => {
    setLoadingLogs(true);
    try {
      const params = new URLSearchParams();
      params.append('page', String(page));
      params.append('page_size', String(pageSize));
      if (level && level !== 'ALL') params.append('level', level);
      if (search && search.trim()) params.append('search', search.trim());

      const logsData = await api.get(`/system-logs/?${params.toString()}`).catch(() => ({ results: [], count: 0, total_pages: 1 }));
      if (logsData && typeof logsData === 'object' && 'results' in logsData) {
        setSystemLogs(logsData.results || []);
        setLogTotalCount(typeof logsData.count === 'number' ? logsData.count : (logsData.results || []).length);
        setLogTotalPages(logsData.total_pages || Math.max(1, Math.ceil((logsData.count || 1) / pageSize)));
        setLogCurrentPage(logsData.current_page || page);
      } else if (Array.isArray(logsData)) {
        setSystemLogs(logsData);
        setLogTotalCount(logsData.length);
        setLogTotalPages(1);
        setLogCurrentPage(1);
      }
    } catch (err) {
      console.error('Failed to load system logs:', err);
    } finally {
      setLoadingLogs(false);
    }
  };

  const loadInvitations = async () => {
    setLoadingInvites(true);
    try {
      const invitesData = await api.get('/invitations/').catch(() => []);
      setInvitations(Array.isArray(invitesData) ? invitesData : (invitesData?.results || []));
    } catch (err) {
      console.error('Failed to load invitations:', err);
    } finally {
      setLoadingInvites(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'logs' && systemLogs.length === 0) {
      loadSystemLogs(1, logPageSize, logLevelFilter, logSearch);
    } else if (activeTab === 'invites' && invitations.length === 0) {
      loadInvitations();
    } else if (activeTab === 'temp_clearance' && tempClearances.length === 0) {
      loadTemporaryClearances();
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'logs') return;
    const timer = setTimeout(() => {
      loadSystemLogs(1, logPageSize, logLevelFilter, logSearch);
    }, 350);
    return () => clearTimeout(timer);
  }, [logSearch, logLevelFilter, logPageSize]);

  const handleSaveNotice = async (overrideData = null) => {
    setSavingNotice(true);
    setNoticeSuccessMsg('');
    setNoticeErrorMsg('');
    try {
      const payload = overrideData || {
        is_active: noticeActive,
        title: noticeTitle.trim() || 'System Update in Progress',
        message: noticeMessage.trim(),
        notice_type: noticeType,
        is_blocking: noticeBlocking
      };
      const res = await api.post('/system-notice/', payload);
      setNoticeData(res);
      setNoticeActive(Boolean(res.is_active));
      setNoticeTitle(res.title);
      setNoticeMessage(res.message);
      setNoticeType(res.notice_type);
      setNoticeBlocking(Boolean(res.is_blocking));
      setNoticeSuccessMsg(
        res.is_active
          ? `📢 System Update Notice ACTIVATED & broadcast to all login portals (${res.notice_type.toUpperCase()})!`
          : '✓ System Notice deactivated. Normal portal operations resumed.'
      );
    } catch (err) {
      setNoticeErrorMsg(err.message || 'Failed to save system notice.');
    } finally {
      setSavingNotice(false);
    }
  };

  const applyNoticePreset = (presetKey) => {
    setNoticeSuccessMsg('');
    setNoticeErrorMsg('');
    if (presetKey === 'quick_update') {
      setNoticeActive(true);
      setNoticeTitle('System Update in Progress');
      setNoticeMessage('The myKampus portal is currently undergoing scheduled platform updates and performance optimizations. Some pages may take a few moments to load. All ongoing exam and test submissions are safely preserved.');
      setNoticeType('warning');
      setNoticeBlocking(false);
    } else if (presetKey === 'db_maintenance') {
      setNoticeActive(true);
      setNoticeTitle('Database Maintenance Underway');
      setNoticeMessage('Routine database indexing and maintenance is currently in progress. Portal services will remain accessible with potential momentary delays.');
      setNoticeType('warning');
      setNoticeBlocking(false);
    } else if (presetKey === 'lockout') {
      setNoticeActive(true);
      setNoticeTitle('Critical System Maintenance - Logins Restricted');
      setNoticeMessage('The portal is currently undergoing essential infrastructure upgrades. Regular student and staff logins are temporarily paused to protect data integrity. We will be back online shortly.');
      setNoticeType('critical');
      setNoticeBlocking(true);
    } else if (presetKey === 'off') {
      setNoticeActive(false);
      setNoticeBlocking(false);
    }
  };

  const loadTemporaryClearances = async () => {
    setLoadingTempClearances(true);
    try {
      const res = await api.get('/temporary-clearances/');
      const list = Array.isArray(res) ? res : (res?.results || []);
      setTempClearances(list);
    } catch (err) {
      setErrorMsg('Failed to load temporary clearance records.');
    } finally {
      setLoadingTempClearances(false);
    }
  };

  const fetchLiveProctorFeeds = async (
    type = proctorCategoryFilter,
    search = proctorFeedSearch,
    faculty = proctorFacultyFilter,
    course = proctorCourseFilter,
    unit = proctorUnitFilter
  ) => {
    setLoadingProctorFeeds(true);
    try {
      const params = new URLSearchParams();
      if (type && type !== 'ALL') params.append('type', type.toLowerCase());
      if (search && search.trim()) params.append('search', search.trim());
      if (faculty && faculty !== 'ALL') params.append('faculty', faculty);
      if (course && course !== 'ALL') params.append('course', course);
      if (unit && unit !== 'ALL') params.append('course_unit', unit);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await api.get(`/proctoring-monitor/live_feeds/${query}`);
      setLiveProctorFeeds(res || []);
    } catch (err) {
      setErrorMsg('Failed to load live proctoring feeds.');
    } finally {
      setLoadingProctorFeeds(false);
    }
  };

  const fetchClearedFacultyData = async (
    examtype = selectedExamType,
    acad = selectedClearanceAcad,
    sem = selectedClearanceSem,
    clearanceLevel = selectedFacultyClearanceLevel
  ) => {
    setLoadingCleared(true);
    try {
      const params = new URLSearchParams();
      if (examtype && examtype !== 'ALL') params.append('examtype', examtype);
      if (acad && acad !== 'ALL') params.append('acad', acad);
      if (sem && sem !== 'ALL') params.append('sem', sem);
      if (clearanceLevel && clearanceLevel !== 'ALL') params.append('clearance_level', clearanceLevel);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await api.get(`/admin/users/ciu_cleared_students/${query}`);
      setClearedFacultyData(res);
    } catch (err) {
      setErrorMsg('Failed to load CIU Cleared Students data.');
    } finally {
      setLoadingCleared(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'temp_clearance') {
      loadTemporaryClearances();
    } else if (activeTab === 'proctoring_monitor') {
      fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
      const interval = setInterval(() => {
        fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
      }, 10000);
      return () => clearInterval(interval);
    } else if (activeTab === 'ciu_cleared') {
      fetchClearedFacultyData(selectedExamType, selectedClearanceAcad, selectedClearanceSem, selectedFacultyClearanceLevel);
    }
  }, [activeTab]);

  // Handle Account Suspension (System Admin Only)
  const handleToggleSuspendUser = (targetUser) => {
    if (user?.role !== 'admin') {
      setErrorMsg('Permission Denied: Only the System Administrator can suspend or reactivate user accounts.');
      return;
    }
    const isSuspending = targetUser.is_active !== false;
    showConfirm({
      title: isSuspending ? 'Suspend User Account' : 'Reactivate User Account',
      description: isSuspending
        ? `Are you sure you want to suspend @${targetUser.username} (${targetUser.email})? They will be immediately blocked from logging in.`
        : `Are you sure you want to reactivate @${targetUser.username}? Their login and portal privileges will be restored immediately.`,
      confirmText: isSuspending ? 'Suspend Account' : 'Reactivate Account',
      variant: isSuspending ? 'danger' : 'success',
      icon: isSuspending ? '⛔' : '✅',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        try {
          const res = await api.post(`/admin/users/${targetUser.id}/toggle_suspend/`);
          setSuccessMsg(res.detail || (isSuspending ? `Account @${targetUser.username} suspended successfully.` : `Account @${targetUser.username} reactivated successfully.`));
          setUsers(prev => prev.map(u => u.id === targetUser.id ? { ...u, is_active: !isSuspending } : u));
          closeConfirm();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to toggle account suspension.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleBulkSuspendUsers = (setActiveStatus) => {
    if (user?.role !== 'admin') {
      setErrorMsg('Permission Denied: Only the System Administrator can bulk suspend or reactivate accounts.');
      return;
    }
    const actionLabel = setActiveStatus ? 'Reactivate' : 'Suspend';
    showConfirm({
      title: `${actionLabel} Selected Accounts`,
      description: `Are you sure you want to ${actionLabel.toLowerCase()} ${selectedUserIds.length} selected user account(s)?`,
      confirmText: `${actionLabel} ${selectedUserIds.length} Accounts`,
      variant: setActiveStatus ? 'success' : 'danger',
      icon: setActiveStatus ? '✅' : '⛔',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        try {
          const res = await api.post('/admin/users/bulk_suspend/', {
            user_ids: selectedUserIds,
            is_active: setActiveStatus
          });
          setSuccessMsg(res.detail || `Successfully ${actionLabel.toLowerCase()}ed ${res.count || selectedUserIds.length} accounts.`);
          setUsers(prev => prev.map(u => selectedUserIds.includes(u.id) ? { ...u, is_active: setActiveStatus } : u));
          setSelectedUserIds([]);
          closeConfirm();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || `Failed to ${actionLabel.toLowerCase()} accounts.`);
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  // Handle Single Staff Onboarding (Platform Coordinator & System Admin)
  const handleOnboardSingleStaff = async (e) => {
    e.preventDefault();
    if (!staffFullName.trim() || !staffEmail.trim()) {
      setErrorMsg('Staff Full Name and Email address are required.');
      return;
    }
    if (staffPasswordMode === 'custom' && (!staffCustomPassword || staffCustomPassword.length < 6)) {
      setErrorMsg('Custom initial password must be at least 6 characters.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmittingStaff(true);

    try {
      const payload = {
        full_name: staffFullName.trim(),
        email: staffEmail.trim(),
        role: staffRole === 'secretary' ? 'faculty_admin' : staffRole,
        faculty: staffFacultyId || (staffAssignedFaculties.length > 0 ? staffAssignedFaculties[0] : undefined),
        assigned_faculties: staffAssignedFaculties.map(id => parseInt(id)),
        assigned_course_units: staffAssignedCourseUnits.map(id => parseInt(id)),
        gender: staffGender,
        phone: staffPhone.trim() || undefined,
        phone_number: staffPhone.trim() || undefined,
        initial_password: staffPasswordMode === 'custom' ? staffCustomPassword : undefined
      };

      const res = await api.post('/admin/users/onboard_single_staff/', payload);
      setSuccessMsg(res.detail || 'Staff member onboarded successfully!');
      const creds = res.credentials || {};
      const initialPass = creds.one_time_password || creds.temporary_password || creds.initial_password || res.one_time_password || res.initial_password || (staffPasswordMode === 'custom' ? staffCustomPassword : 'Kampus@2026');
      setCreatedStaffCredentials({
        user: res.staff || res.user,
        initial_password: initialPass,
        role: staffRole,
        full_name: staffFullName.trim(),
        email: creds.email || staffEmail.trim(),
        username: creds.username || res.user?.username || res.staff?.username
      });
      setShowSingleStaffModal(false);
      setStaffFullName('');
      setStaffEmail('');
      setStaffRole('lecturer');
      setStaffFacultyId('');
      setStaffAssignedFaculties([]);
      setStaffAssignedCourseUnits([]);
      setStaffGender('other');
      setStaffPhone('');
      setStaffCustomPassword('');
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to onboard staff member.');
    } finally {
      setSubmittingStaff(false);
    }
  };

  const handleGrantTemporaryClearance = async (e) => {
    e.preventDefault();
    if (user?.role !== 'admin' && user?.role !== 'accounts') {
      setErrorMsg('Permission Denied: Temporary clearance can only be issued by Accounts Personnel or the System Administrator.');
      return;
    }
    if (!selectedStudentForClearance) {
      setErrorMsg('Please select a student for temporary clearance.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      await api.post('/temporary-clearances/', {
        student: parseInt(selectedStudentForClearance),
        clearance_type: clearanceScope,
        duration_days: parseInt(clearanceDurationDays),
        reason: clearanceReason || 'Financial arrangement approved by Accounts'
      });
      setSuccessMsg('Temporary exam/test clearance granted successfully!');
      setSelectedStudentForClearance('');
      setClearanceReason('');
      loadTemporaryClearances();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to grant temporary clearance.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkTempClearanceExcelUpload = async (e) => {
    e.preventDefault();
    if (user?.role !== 'admin' && user?.role !== 'accounts') {
      setErrorMsg('Permission Denied: Bulk temporary clearance can only be uploaded by Accounts Personnel or the System Administrator.');
      return;
    }
    if (!bulkClearanceFile) {
      setErrorMsg('Please select an Excel (.xlsx/.xls) or CSV file for bulk clearance.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setUploadingBulkClearance(true);

    try {
      const formData = new FormData();
      formData.append('file', bulkClearanceFile);
      formData.append('duration_days', clearanceDurationDays);
      formData.append('clearance_type', clearanceScope);
      formData.append('reason', clearanceReason || 'Excel Batch Temporary Clearance');

      const API_BASE_URL = getApiBaseUrl();
      const tokensStr = localStorage.getItem('ciu_tokens');
      let token = '';
      if (tokensStr) {
        try { token = JSON.parse(tokensStr).access; } catch (e) {}
      }

      const res = await fetch(`${API_BASE_URL}/temporary-clearances/upload_bulk_clearance/`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        },
        body: formData
      });

      const data = await res.json();
      if (res.ok) {
        setSuccessMsg(data.detail || `Granted bulk temporary clearance for ${data.count} students!`);
        setBulkClearanceFile(null);
        loadTemporaryClearances();
      } else {
        setErrorMsg(data.detail || 'Failed to process bulk temporary clearance Excel file.');
      }
    } catch (err) {
      setErrorMsg('Failed to process bulk temporary clearance file.');
    } finally {
      setUploadingBulkClearance(false);
    }
  };

  const handleRevokeClearance = (id) => {
    if (user?.role !== 'admin' && user?.role !== 'accounts') {
      setErrorMsg('Permission Denied: Temporary clearance can only be revoked by Accounts Personnel or the System Administrator.');
      return;
    }
    showConfirm({
      title: 'Revoke Temporary Clearance',
      description: 'Are you sure you want to revoke this student\'s temporary clearance? The student will immediately lose test and exam clearance privileges.',
      confirmText: 'Revoke Clearance',
      variant: 'warning',
      icon: '⚠️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          await api.post(`/temporary-clearances/${id}/revoke/`);
          setSuccessMsg('Temporary clearance revoked successfully.');
          closeConfirm();
          loadTemporaryClearances();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to revoke temporary clearance.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleExtendClearance = async (id, days) => {
    if (user?.role !== 'admin' && user?.role !== 'accounts') {
      setErrorMsg('Permission Denied: Temporary clearance can only be extended by Accounts Personnel or the System Administrator.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post(`/temporary-clearances/${id}/extend/`, { days });
      setSuccessMsg(res.detail || `Clearance extended by ${days} days.`);
      loadTemporaryClearances();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to extend temporary clearance.');
    }
  };

  const handleExcelOnboardingSubmit = async (e) => {
    e.preventDefault();
    if (!excelFile) {
      setErrorMsg('Please select an Excel (.xlsx/.xls) or CSV file to upload.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setUploadingExcel(true);

    try {
      const formData = new FormData();
      formData.append('file', excelFile);
      if (batchEntryYear) formData.append('entry_year', batchEntryYear);
      if (batchIntake) formData.append('intake', batchIntake);
      if (batchFacultyId) formData.append('faculty_id', batchFacultyId);
      if (customDefaultPass.trim()) {
        formData.append('default_password', customDefaultPass.trim());
      }
      
      const API_BASE_URL = getApiBaseUrl();
      const tokensStr = localStorage.getItem('ciu_tokens');
      let token = '';
      if (tokensStr) {
        try { token = JSON.parse(tokensStr).access; } catch (e) {}
      }

      const res = await fetch(`${API_BASE_URL}/admin/users/upload_students/`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        },
        body: formData
      });

      const data = await res.json();
      if (res.ok) {
        setSuccessMsg(data.detail || 'Batch student onboarding complete!');
        setOnboardingSummary(data);
        setOnboardingResults(data.students || []);
        loadAdminData();
      } else {
        setErrorMsg(data.detail || 'Failed to process Excel onboarding file.');
      }
    } catch (err) {
      setErrorMsg('Failed to process Excel file.');
    } finally {
      setUploadingExcel(false);
    }
  };

  const handleToggleSelectUser = (id) => {
    const target = users.find(u => u.id === id);
    if (user?.role === 'platform_coordinator' && (target?.role === 'admin' || target?.username === 'admin')) {
      setErrorMsg('Platform Coordinators cannot select System Administrator accounts for batch operations.');
      return;
    }
    if (user && id === user.id) {
      setErrorMsg('You cannot select your own active administrator account for batch deletion.');
      return;
    }
    setSelectedUserIds(prev =>
      prev.includes(id) ? prev.filter(uId => uId !== id) : [...prev, id]
    );
  };

  const handleToggleSelectAllUsers = () => {
    const selectableUsers = users.filter(u => {
      if (user?.role === 'platform_coordinator' && (u.role === 'admin' || u.username === 'admin')) return false;
      if (user && u.id === user.id) return false;
      return true;
    });
    if (selectedUserIds.length >= selectableUsers.length && selectableUsers.length > 0) {
      setSelectedUserIds([]);
    } else {
      setSelectedUserIds(selectableUsers.map(u => u.id));
    }
  };

  const handleBulkDeleteUsers = () => {
    if (selectedUserIds.length === 0) return;

    showConfirm({
      title: 'Bulk Delete User Accounts',
      description: (
        <span>
          Are you sure you want to permanently delete <strong className="text-red-700 font-bold">{selectedUserIds.length}</strong> selected user account(s)? This action cannot be reversed.
        </span>
      ),
      confirmText: `Delete ${selectedUserIds.length} Accounts`,
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          const res = await api.post('/admin/users/bulk_delete/', { user_ids: selectedUserIds });
          setSuccessMsg(res?.detail || `Deleted ${selectedUserIds.length} selected user account(s).`);
          setSelectedUserIds([]);
          closeConfirm();
          loadAdminData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete selected users.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleBulkResetPasswords = () => {
    if (selectedUserIds.length === 0) return;
    setShowBulkResetModal(true);
  };

  const handleConfirmBulkReset = async (newPassword) => {
    setErrorMsg('');
    setSuccessMsg('');
    setSubmittingBulkReset(true);
    try {
      const res = await api.post('/admin/users/bulk_reset_passwords/', {
        user_ids: selectedUserIds,
        new_password: newPassword
      });
      setSuccessMsg(res?.detail || `Successfully reset passwords for ${selectedUserIds.length} selected user account(s)!`);
      setSelectedUserIds([]);
      setShowBulkResetModal(false);
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to reset passwords for selected users.');
    } finally {
      setSubmittingBulkReset(false);
    }
  };

  const handleSingleStudentOnboarding = async (e) => {
    e.preventDefault();
    if (!singleRegNumber || !singleFullName) {
      setErrorMsg('Registration Number and Student Full Name are required.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        reg_number: singleRegNumber.trim(),
        full_name: singleFullName.trim(),
        email: singleEmail.trim(),
        gender: singleGender || 'other',
        faculty: singleFaculty || (faculties[0]?.code || ''),
        entry_year: singleEntryYear,
        intake: singleIntake,
        year_of_study: singleYearOfStudy || 1,
        semester: singleSemester || 1,
        password: singleInitialPassword.trim() || undefined
      };

      const res = await api.post('/admin/users/onboard_single_student/', payload);
      setSuccessMsg(`Single student '${singleFullName}' onboarded successfully!`);
      const creds = res.credentials || {};
      const generatedPass = creds.one_time_password || creds.temporary_password || creds.initial_password || res.one_time_password || res.initial_password || singleInitialPassword.trim() || 'CIU-TEMP';
      setCreatedStudentCredentials({
        student: res.student || {},
        full_name: singleFullName.trim(),
        reg_number: creds.reg_number || singleRegNumber.trim(),
        username: creds.username || singleRegNumber.trim(),
        email: creds.email || singleEmail.trim(),
        faculty: creds.faculty || singleFaculty || 'N/A',
        year_of_study: singleYearOfStudy || 1,
        semester: singleSemester || 1,
        initial_password: generatedPass
      });

      setSingleRegNumber('');
      setSingleFullName('');
      setSingleEmail('');
      setSingleGender('other');
      setSingleYearOfStudy(1);
      setSingleSemester(1);
      setSingleInitialPassword('');

      api.get('/admin/users/').then(data => {
        setUsers(Array.isArray(data) ? data : (data?.results || []));
      }).catch(() => {});
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to onboard single student.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenProctorModal = (studentId, actionType) => {
    setProctorModal({
      isOpen: true,
      studentId,
      actionType,
      message: actionType === 'terminate' ? 'Violation of proctoring rules' : 'Please remain visible in front of webcam stream',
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
      setSuccessMsg(res?.detail || 'Proctor action dispatched successfully.');
      setProctorModal({ isOpen: false, studentId: null, actionType: 'warning', message: '', loading: false });
      fetchLiveProctorFeeds();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to issue proctor action.');
      setProctorModal(prev => ({ ...prev, loading: false }));
    }
  };

  const handleToggleProctoring = async () => {
    if (user?.role !== 'admin' && !user?.is_superuser) {
      setErrorMsg('Institutional Policy: Only system administrators are authorized to toggle live proctoring settings.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-settings/toggle/');
      setSuccessMsg(res.detail);
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle proctoring.');
    }
  };

  const handleToggleAutoSubmit = async () => {
    if (user?.role !== 'admin' && !user?.is_superuser) {
      setErrorMsg('Institutional Policy: Only system administrators are authorized to toggle the 3-tab auto-submit policy.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-settings/toggle_autosubmit/');
      setSuccessMsg(res.detail || 'Tab switch auto-submission setting updated.');
      setProctoringSetting(prev => ({
        ...prev,
        auto_submit_on_tab_switch: res.auto_submit_on_tab_switch
      }));
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to toggle tab switch auto-submission.');
    }
  };

  const handleToggle50TestGate = async () => {
    if (user?.role !== 'admin' && !user?.is_superuser) {
      setErrorMsg('Institutional Policy: Only system administrators are authorized to toggle the 50% tuition clearance gate for tests.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setTogglingGate(true);
    try {
      const res = await api.post('/clearance-gate-settings/toggle_50_test_gate/');
      const newGateState = res.setting || {
        ...clearanceGateSetting,
        is_test_50_gate_enabled: res.is_test_50_gate_enabled
      };
      setClearanceGateSetting(newGateState);
      setSuccessMsg(res.detail || '50% Test Tuition Gate setting updated successfully.');
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to toggle 50% test tuition gate.');
    } finally {
      setTogglingGate(false);
    }
  };

  const handleToggle100ExamGate = async () => {
    if (user?.role !== 'admin' && !user?.is_superuser) {
      setErrorMsg('Institutional Policy: Only system administrators are authorized to toggle the 100% tuition clearance gate for final exams.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setTogglingGate(true);
    try {
      const res = await api.post('/clearance-gate-settings/toggle_100_exam_gate/');
      const newGateState = res.setting || {
        ...clearanceGateSetting,
        is_exam_100_gate_enabled: res.is_exam_100_gate_enabled
      };
      setClearanceGateSetting(newGateState);
      setSuccessMsg(res.detail || '100% Exam Tuition Gate setting updated successfully.');
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to toggle 100% exam tuition gate.');
    } finally {
      setTogglingGate(false);
    }
  };

  const handleUpdateRetentionDays = async () => {
    if (user?.role !== 'admin' && !user?.is_superuser) return;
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
    if (user?.role !== 'admin' && !user?.is_superuser) return;
    if (!window.confirm('Are you sure you want to purge all proctoring snapshots older than the configured retention period?')) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-monitor/delete_snapshots/', { delete_expired: true });
      setSuccessMsg(res?.detail || 'Expired snapshots deleted successfully.');
      fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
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

  const handlePurgeCandidateSnapshots = async (candidate) => {
    if (user?.role !== 'admin' && !user?.is_superuser) return;
    const studentId = candidate?.student || candidate?.id;
    if (!studentId) return;
    if (!window.confirm(`Are you sure you want to delete all stored snapshots for candidate ${candidate.student_name || candidate.student_reg_number}?`)) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/proctoring-monitor/delete_snapshots/', { student_id: studentId });
      setSuccessMsg(res?.detail || 'Candidate snapshots deleted successfully.');
      setCandidateSnapshots([]);
      setSnapshotHistoryModalOpen(false);
      fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete candidate snapshots.');
    }
  };

  const handleSyncCIUClearance = async (acad = '2026/2027', sem = selectedClearanceSem || 'both') => {
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const res = await api.post('/admin/users/sync_clearance/', { acad: '2026/2027', sem });
      setSuccessMsg(res.detail || `Successfully synced CIU Cleared Students API for 2026/2027 (${sem === 'both' ? 'Semesters 1 & 2' : `Semester ${sem}`})!`);
      loadAdminData();
      if (activeTab === 'ciu_cleared') fetchClearedFacultyData(selectedExamType, '2026/2027', sem, selectedFacultyClearanceLevel);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to sync CIU Cleared Students API.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateInvite = async (e) => {
    e.preventDefault();
    if (!inviteEmail || !inviteRole) {
      setErrorMsg('Please specify email and role.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const newInvite = await api.post('/invitations/', {
        email: inviteEmail,
        role: inviteRole
      });
      setSuccessMsg(`Invitation code generated and automated email dispatched to ${inviteEmail}! Code: ${newInvite.id}`);
      setInviteEmail('');
      setInviteRole('student');
      loadInvitations();
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteInvite = (id) => {
    showConfirm({
      title: 'Delete Invitation Token',
      description: 'Are you sure you want to delete this invitation token? Anyone holding this token will no longer be able to use it to register.',
      confirmText: 'Delete Token',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          await api.delete(`/invitations/${id}/`);
          setSuccessMsg('Invitation token deleted successfully.');
          closeConfirm();
          loadAdminData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete invitation token.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const handleStartEdit = (u) => {
    if (user?.role === 'platform_coordinator' && (u.role === 'admin' || u.username === 'admin')) {
      setErrorMsg('Platform Coordinators cannot edit or modify System Administrator credentials.');
      return;
    }
    setEditingUser(u);
    setEditUsername(u.username);
    setEditEmail(u.email);
    setEditFirstName(u.first_name || '');
    setEditLastName(u.last_name || '');
    setEditGender(u.gender || 'other');
    setEditPhone(u.phone || '');
    setEditRole(u.role);
    setEditPassword('');
    setEditTuitionPaid(u.tuition_paid_percentage ?? 100.0);
    setEditRegNumber(u.reg_number || u.registration_number || '');
    setEditYearOfStudy(u.year_of_study || 1);
    setEditSemester(u.semester || 1);
    setEditIntake(u.intake || 'August Intake');
    setEditEntryYear(u.entry_year || 2026);
    setEditFaculty(u.faculty || '');
    setEditAssignedCourses(u.assigned_courses || []);
    const initialFacs = Array.isArray(u.assigned_faculties) && u.assigned_faculties.length > 0
      ? u.assigned_faculties.map(f => typeof f === 'object' ? f.id : parseInt(f))
      : (u.faculty ? [parseInt(u.faculty)] : []);
    const initialUnits = Array.isArray(u.assigned_course_units)
      ? u.assigned_course_units.map(unit => typeof unit === 'object' ? unit.id : parseInt(unit))
      : [];
    setEditAssignedFaculties(initialFacs);
    setEditAssignedCourseUnits(initialUnits);
    setErrorMsg('');
    setSuccessMsg('');
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    if (!editUsername || !editEmail) {
      setErrorMsg('Username and email are required.');
      return;
    }
    if (user?.role === 'platform_coordinator' && (editingUser?.role === 'admin' || editingUser?.username === 'admin')) {
      setErrorMsg('Platform Coordinators cannot edit or modify System Administrator credentials.');
      return;
    }
    if (user?.role === 'platform_coordinator' && editRole === 'admin') {
      setErrorMsg('Platform Coordinators cannot assign or elevate accounts to System Administrator.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payload = {
        username: editUsername.trim(),
        email: editEmail.trim(),
        first_name: editFirstName.trim(),
        last_name: editLastName.trim(),
        gender: editGender,
        phone: editPhone ? editPhone.trim().slice(0, 20) : '',
        role: editRole,
        tuition_paid_percentage: parseFloat(editTuitionPaid ?? 100.0),
        reg_number: editRegNumber.trim(),
        year_of_study: parseInt(editYearOfStudy || 1),
        semester: parseInt(editSemester || 1),
        intake: editIntake,
        entry_year: parseInt(editEntryYear || 2026),
        faculty: editFaculty ? parseInt(editFaculty) : (editAssignedFaculties.length > 0 ? editAssignedFaculties[0] : null),
        assigned_courses: editAssignedCourses ? editAssignedCourses.map(id => parseInt(id)) : [],
        assigned_faculties: editAssignedFaculties ? editAssignedFaculties.map(id => parseInt(id)) : [],
        assigned_course_units: editAssignedCourseUnits ? editAssignedCourseUnits.map(id => parseInt(id)) : []
      };

      if (editPassword && editPassword.trim()) {
        payload.password = editPassword.trim();
        payload.new_password = editPassword.trim();
      }

      await api.patch(`/admin/users/${editingUser.id}/`, payload);
      if (editingUser.id === user?.id && refreshUserProfile) {
        refreshUserProfile();
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('ciu:user-profile-refresh'));
      }
      setSuccessMsg(`User account "${editUsername}" updated successfully!`);
      setEditingUser(null);
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to update user.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkAssignYearAndCourses = async (e) => {
    e.preventDefault();
    if (selectedUserIds.length === 0) {
      setErrorMsg('Please select at least one student user account.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await api.post('/admin/users/bulk_assign_year_and_courses/', {
        user_ids: selectedUserIds,
        year_of_study: parseInt(bulkYearOfStudy || 1),
        semester: parseInt(bulkSemester || 1),
        faculty_id: bulkFacultyId ? parseInt(bulkFacultyId) : null,
        course_ids: bulkCourseIds ? bulkCourseIds.map(id => parseInt(id)) : []
      });
      setSuccessMsg(res.detail || `Bulk student allocation completed for ${selectedUserIds.length} accounts!`);
      setShowBulkAssignModal(false);
      setSelectedUserIds([]);
      loadAdminData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to apply bulk student allocation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkStaffUpload = async (e) => {
    e.preventDefault();
    if (!bulkStaffFile) {
      setErrorMsg('Please select an Excel (.xls/.xlsx) or CSV file containing staff members.');
      return;
    }
    try {
      setUploadingBulkStaff(true);
      setErrorMsg('');
      setSuccessMsg('');
      setBulkStaffResult(null);

      const formData = new FormData();
      formData.append('file', bulkStaffFile);
      formData.append('default_role', bulkStaffRole);
      if (bulkStaffFacultyId) {
        formData.append('faculty_id', bulkStaffFacultyId);
      }
      formData.append('default_password', bulkStaffDefaultPassword || 'Kampus@2026');

      const API_BASE_URL = getApiBaseUrl();

      const data = await api.post('/admin/users/bulk_onboard_staff/', formData);
      setSuccessMsg(data.detail || `Bulk Staff Onboarding: Successfully processed staff roster!`);
      setBulkStaffResult(data);
      setBulkStaffFile(null);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to onboard staff from file.');
    } finally {
      setUploadingBulkStaff(false);
    }
  };

  const handleBulkCourseUnitsUpload = async (e) => {
    e.preventDefault();
    if (!bulkCourseUnitsFile) {
      setErrorMsg('Please select an Excel (.xlsx/.xls) or CSV file containing course units.');
      return;
    }
    setUploadingBulkCourseUnits(true);
    setErrorMsg('');
    setSuccessMsg('');
    setBulkCourseUnitsResult(null);

    try {
      const formData = new FormData();
      formData.append('file', bulkCourseUnitsFile);
      if (bulkCourseUnitsFacultyId) formData.append('faculty_code', bulkCourseUnitsFacultyId);
      if (bulkCourseUnitsCourseId) formData.append('course_code', bulkCourseUnitsCourseId);

      const data = await api.post('/course-units/bulk_upload/', formData);
      setSuccessMsg(data.detail || `Course Units Bulk Import: Successfully processed ${data.count} units!`);
      setBulkCourseUnitsResult(data);
      setBulkCourseUnitsFile(null);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to bulk import course units.');
    } finally {
      setUploadingBulkCourseUnits(false);
    }
  };

  const handleDownloadCourseUnitsSample = async (format = 'xlsx') => {
    try {
      const tokensStr = localStorage.getItem('ciu_tokens');
      let token = '';
      if (tokensStr) {
        try { token = JSON.parse(tokensStr).access; } catch (e) {}
      }
      const API_BASE_URL = getApiBaseUrl();
      const res = await fetch(`${API_BASE_URL}/course-units/sample_file/?format=${format}`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = format === 'xlsx' ? 'sample_course_units.xlsx' : 'sample_course_units.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.warn('Fallback download:', err);
    }
  };

  const downloadSampleFile = async (type, format = 'csv') => {
    try {
      const API_BASE_URL = getApiBaseUrl();
      const tokensStr = localStorage.getItem('ciu_tokens');
      let token = '';
      if (tokensStr) {
        try { token = JSON.parse(tokensStr).access; } catch (e) {}
      }

      const endpoint = type === 'staff'
        ? `${API_BASE_URL}/admin/users/sample_staff_file/?format=${format}`
        : `${API_BASE_URL}/admin/users/sample_student_file/?format=${format}`;

      const res = await fetch(endpoint, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });

      if (!res.ok) throw new Error(`HTTP error ${res.status}`);

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = type === 'staff'
        ? (format === 'xlsx' ? 'sample_staff_list.xlsx' : 'sample_staff_list.csv')
        : (format === 'xlsx' ? 'sample_student_onboarding.xlsx' : 'sample_student_onboarding.csv');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.warn('Blob download fallback to direct window open:', err);
      const API_BASE_URL = getApiBaseUrl();
      window.open(`${API_BASE_URL}/admin/users/sample_${type}_file/?format=${format}`, '_blank');
    }
  };

  const handleDownloadStaffSample = (format = 'csv') => {
    downloadSampleFile('staff', format);
  };

  const handleDownloadStudentSample = (format = 'csv') => {
    downloadSampleFile('student', format);
  };

  const handleConfirmResetPassword = async (e) => {
    e.preventDefault();
    if (!resetUserObj || !newPasswordInput.trim()) {
      setErrorMsg('Please enter a new password.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const res = await api.post(`/admin/users/${resetUserObj.id}/reset_password/`, {
        new_password: newPasswordInput.trim()
      });
      setSuccessMsg(res.detail || `Password for ${resetUserObj.username} has been reset successfully!`);
      setResetUserObj(null);
      setNewPasswordInput('');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to reset user password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteUser = (id) => {
    if (user && user.id === id) {
      setErrorMsg('You cannot delete your own active administrator account.');
      return;
    }
    const target = users.find(u => u.id === id);
    if (user?.role === 'platform_coordinator' && (target?.role === 'admin' || target?.username === 'admin')) {
      setErrorMsg('Platform Coordinators cannot delete System Administrator accounts.');
      return;
    }

    showConfirm({
      title: 'Delete User Account',
      description: (
        <span>
          Are you sure you want to permanently delete user account <strong className="text-slate-900 font-bold">"{target?.username || id}"</strong> ({target?.role || 'user'})? This will erase their profile and credentials.
        </span>
      ),
      confirmText: 'Delete Account',
      variant: 'danger',
      icon: '🗑️',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, loading: true }));
        setErrorMsg('');
        setSuccessMsg('');
        try {
          const res = await api.delete(`/admin/users/${id}/`);
          setSuccessMsg(res?.detail || `User account "${target?.username || id}" deleted successfully.`);
          closeConfirm();
          loadAdminData();
        } catch (err) {
          setErrorMsg(err.response?.data?.detail || err.message || 'Failed to delete user.');
          setConfirmModal(prev => ({ ...prev, loading: false }));
        }
      }
    });
  };

  const downloadAuditLogsCSV = () => {
    downloadProtectedFile(`/system-logs/export_csv/?level=${logLevelFilter}&search=${encodeURIComponent(logSearch)}`);
  };

  // Page shell renders immediately without blocking; sub-views render TableSkeleton while fetching

  // Filtered students for dropdown
  const allStudentUsers = users.filter(u => u.role === 'student');
  const filteredStudentOptions = allStudentUsers.filter(u => {
    const term = studentSearchTerm.toLowerCase();
    return !term || 
      u.username.toLowerCase().includes(term) ||
      (u.email && u.email.toLowerCase().includes(term)) ||
      (u.reg_number && u.reg_number.toLowerCase().includes(term)) ||
      (u.first_name && u.first_name.toLowerCase().includes(term)) ||
      (u.last_name && u.last_name.toLowerCase().includes(term));
  });

  // Group Counts
  const studentUsersCount = users.filter(u => u.role === 'student').length;
  const staffUsersCount = users.filter(u => u.role !== 'student').length;

  // Filtered Users List
  const filteredUsers = users.filter((u) => {
    // 1. Group filter
    if (userGroupFilter === 'students' && u.role !== 'student') return false;
    if (userGroupFilter === 'staff' && u.role === 'student') return false;

    // 2. Role filter
    if (userRoleFilter !== 'ALL' && u.role !== userRoleFilter) return false;

    // 3. Clearance filter (for students: 0%, 50%, 100%)
    if (userClearanceFilter !== 'ALL') {
      if (u.role !== 'student') {
        if (userClearanceFilter !== '100' && userClearanceFilter !== 'cleared') return false;
      } else {
        const clevel = u.clearance_level !== undefined 
          ? u.clearance_level 
          : ((u.is_exam_cleared || (u.tuition_paid_percentage >= 100)) 
              ? 100 
              : ((u.is_test_cleared || (u.tuition_paid_percentage >= 50)) ? 50 : 0));
        if ((userClearanceFilter === '100' || userClearanceFilter === 'cleared') && clevel !== 100) return false;
        if (userClearanceFilter === '50' && clevel !== 50) return false;
        if ((userClearanceFilter === '0' || userClearanceFilter === 'barred') && clevel !== 0) return false;
      }
    }

    // 4. Search filter (Name, Username, Email, Reg Number)
    if (userSearchTerm.trim()) {
      const term = userSearchTerm.toLowerCase().trim();
      const fullName = `${u.first_name || ''} ${u.last_name || ''}`.toLowerCase();
      const username = (u.username || '').toLowerCase();
      const email = (u.email || '').toLowerCase();
      const regNumber = (u.reg_number || u.registration_number || '').toLowerCase();
      if (!fullName.includes(term) && !username.includes(term) && !email.includes(term) && !regNumber.includes(term)) {
        return false;
      }
    }

    // 5. Faculty filter
    if (userFacultyFilter !== 'ALL') {
      const facId = String(u.faculty);
      const facCode = u.faculty_code || '';
      const inAssignedFacs = Array.isArray(u.assigned_faculties) && u.assigned_faculties.some(f => String(f) === userFacultyFilter || String(f?.id) === userFacultyFilter);
      const inAssignedFacDetails = Array.isArray(u.assigned_faculty_details) && u.assigned_faculty_details.some(f => String(f.id) === userFacultyFilter || f.code === userFacultyFilter);
      if (facId !== userFacultyFilter && facCode !== userFacultyFilter && !inAssignedFacs && !inAssignedFacDetails) return false;
    }

    // 6. Course filter
    if (userCourseFilter !== 'ALL') {
      const assignedIds = (u.assigned_courses || []).map(c => String(c));
      const assignedCodes = (u.assigned_course_codes || []).map(c => String(c).toUpperCase());
      const selectedCourse = courses.find(c => String(c.id) === userCourseFilter || c.code?.toUpperCase() === userCourseFilter.toUpperCase());
      const targetCode = (selectedCourse?.code || userCourseFilter).toUpperCase();
      const targetId = selectedCourse ? String(selectedCourse.id) : userCourseFilter;

      const matchesCode = assignedCodes.includes(targetCode);
      const matchesId = assignedIds.includes(targetId);

      if (!matchesCode && !matchesId) return false;
    }

    // 7. Gender filter
    if (userGenderFilter !== 'ALL') {
      const g = (u.gender || '').toLowerCase();
      if (g !== userGenderFilter.toLowerCase()) return false;
    }

    // 8. Year of study filter
    if (userYearFilter !== 'ALL') {
      const yr = String(u.year_of_study || 1);
      if (yr !== String(userYearFilter)) return false;
    }

    // 9. Semester filter
    if (userSemesterFilter !== 'ALL') {
      const sem = String(u.semester || 1);
      if (sem !== String(userSemesterFilter)) return false;
    }

    // 10. Intake filter
    if (userIntakeFilter !== 'ALL') {
      const intk = (u.intake || '').toLowerCase();
      if (!intk.includes(userIntakeFilter.toLowerCase())) return false;
    }

    return true;
  });

  // Pagination Slice
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const paginatedUsers = filteredUsers.slice(startIndex, startIndex + pageSize);

  const handleToggleSelectAllPaginated = () => {
    const selectablePageUsers = paginatedUsers.filter(u => {
      if (user?.role === 'platform_coordinator' && (u.role === 'admin' || u.username === 'admin')) return false;
      if (user && u.id === user.id) return false;
      return true;
    });
    const pageIds = selectablePageUsers.map(u => u.id);
    const allPageSelected = pageIds.length > 0 && pageIds.every(id => selectedUserIds.includes(id));
    if (allPageSelected) {
      setSelectedUserIds(prev => prev.filter(id => !pageIds.includes(id)));
    } else {
      setSelectedUserIds(prev => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  // Filtered logs
  const filteredLogs = systemLogs.filter((log) => {
    const matchesLevel = logLevelFilter === 'ALL' || log.level === logLevelFilter;
    const matchesSearch = log.action.toLowerCase().includes(logSearch.toLowerCase()) ||
                          (log.details && log.details.toLowerCase().includes(logSearch.toLowerCase())) ||
                          (log.username && log.username.toLowerCase().includes(logSearch.toLowerCase()));
    return matchesLevel && matchesSearch;
  });

  return (
    <div className="space-y-8 animate-fade-in w-full pb-12">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-bold text-slate-850">Manage Users & Invites</h2>
          <p className="text-slate-500 text-xs font-medium">Manage user accounts, temporary exam clearances, student onboarding, invitations, and system audit logs.</p>
        </div>

        <div className="flex items-center space-x-3">
          <button
            onClick={() => handleSyncCIUClearance('2026/2027', 'both')}
            disabled={submitting}
            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1"
            title="Synchronize student clearance across all current year semesters (1 & 2) live APIs for strict test/exam access"
          >
            <span>⚡ Sync Current Year Clearance (Sem 1 & 2)</span>
          </button>

          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${proctoringSetting.is_proctoring_enabled ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            <span className="w-2.5 h-2.5 rounded-full bg-red-600"></span>
            <span className="text-xs font-extrabold uppercase">
              {proctoringSetting.is_proctoring_enabled ? 'Proctoring: ACTIVE' : 'Proctoring: OFF'}
            </span>
            {(user?.role === 'admin' || user?.is_superuser) && (
              <button
                onClick={handleToggleProctoring}
                className="ml-2 px-2 py-0.5 bg-brand-dark text-white text-[10px] font-bold rounded hover:bg-brand-medium transition-all cursor-pointer"
              >
                Toggle
              </button>
            )}
          </div>

          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${proctoringSetting.auto_submit_on_tab_switch !== false ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            <span className={`w-2.5 h-2.5 rounded-full ${proctoringSetting.auto_submit_on_tab_switch !== false ? 'bg-amber-500' : 'bg-slate-400'}`}></span>
            <span className="text-xs font-extrabold uppercase">
              3 Tab Switches Auto-Submit: {proctoringSetting.auto_submit_on_tab_switch !== false ? 'ON' : 'OFF'}
            </span>
            {(user?.role === 'admin' || user?.is_superuser) && (
              <button
                onClick={handleToggleAutoSubmit}
                className={`ml-2 px-2.5 py-0.5 text-white text-[10px] font-bold rounded transition-all cursor-pointer ${proctoringSetting.auto_submit_on_tab_switch !== false ? 'bg-amber-700 hover:bg-amber-800' : 'bg-slate-700 hover:bg-slate-800'}`}
                title="Turn on/off automatic submissions when candidate reaches 3 tab switches. Tab switches are logged in security audit logs regardless."
              >
                {proctoringSetting.auto_submit_on_tab_switch !== false ? 'Turn OFF' : 'Turn ON'}
              </button>
            )}
          </div>

          {/* 50% Test Clearance Gate Toggle Switch */}
          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-emerald-50 text-emerald-900 border-emerald-300' : 'bg-amber-50 text-amber-900 border-amber-300 animate-pulse'}`}>
            <span className={`w-2.5 h-2.5 rounded-full ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-emerald-600' : 'bg-amber-600'}`}></span>
            <span className="text-xs font-extrabold uppercase">
              50% Test Gate: {clearanceGateSetting.is_test_50_gate_enabled !== false ? 'ACTIVE' : 'BYPASS (OFF)'}
            </span>
            {(user?.role === 'admin' || user?.is_superuser) ? (
              <button
                type="button"
                onClick={handleToggle50TestGate}
                disabled={togglingGate}
                className={`ml-2 px-2.5 py-0.5 text-white text-[10px] font-bold rounded transition-all cursor-pointer ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-amber-700 hover:bg-amber-800' : 'bg-emerald-700 hover:bg-emerald-800'}`}
                title={clearanceGateSetting.is_test_50_gate_enabled !== false ? 'Turn OFF 50% gate so all students can take tests without fee restriction' : 'Turn ON 50% fee gate enforcement for tests'}
              >
                {clearanceGateSetting.is_test_50_gate_enabled !== false ? 'Turn OFF' : 'Turn ON'}
              </button>
            ) : (
              <span className="text-[10px] text-slate-400 font-bold ml-1" title="Only System Administrators can toggle tuition clearance gates">🔒 Admin Only</span>
            )}
          </div>

          {/* 100% Exam Clearance Gate Toggle Switch */}
          <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-emerald-50 text-emerald-900 border-emerald-300' : 'bg-amber-50 text-amber-900 border-amber-300 animate-pulse'}`}>
            <span className={`w-2.5 h-2.5 rounded-full ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-emerald-600' : 'bg-amber-600'}`}></span>
            <span className="text-xs font-extrabold uppercase">
              100% Exam Gate: {clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'ACTIVE' : 'BYPASS (OFF)'}
            </span>
            {(user?.role === 'admin' || user?.is_superuser) ? (
              <button
                type="button"
                onClick={handleToggle100ExamGate}
                disabled={togglingGate}
                className={`ml-2 px-2.5 py-0.5 text-white text-[10px] font-bold rounded transition-all cursor-pointer ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-amber-700 hover:bg-amber-800' : 'bg-emerald-700 hover:bg-emerald-800'}`}
                title={clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'Turn OFF 100% gate so all students can take final exams without fee restriction' : 'Turn ON 100% fee gate enforcement for final exams'}
              >
                {clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'Turn OFF' : 'Turn ON'}
              </button>
            ) : (
              <span className="text-[10px] text-slate-400 font-bold ml-1" title="Only System Administrators can toggle tuition clearance gates">🔒 Admin Only</span>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border-l-4 border-red-500 rounded-xl text-red-700 text-xs font-semibold animate-slide-up">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border-l-4 border-brand-emerald rounded-xl text-brand-medium text-xs font-semibold animate-slide-up">
          {successMsg}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex space-x-4 border-b border-slate-200 pb-3 flex-wrap gap-y-2">
        {user?.role === 'accounts' ? (
          <>
            <button
              onClick={() => setActiveTab('temp_clearance')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'temp_clearance' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              ⏳ Temporary Clearance Manager ({tempClearances.length})
            </button>
            <button
              onClick={() => setActiveTab('ciu_cleared')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'ciu_cleared' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              🎓 Cleared Students (Exams & Tests Streams)
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => setActiveTab('users')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'users' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              👥 User Directory ({users.length})
            </button>
            <button
              onClick={() => setActiveTab('temp_clearance')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'temp_clearance' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              ⏳ Temporary Clearance Manager ({tempClearances.length})
            </button>
            <button
              onClick={() => setActiveTab('excel_onboarding')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'excel_onboarding' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              📥 Student Onboarding
            </button>
            <button
              onClick={() => setActiveTab('proctoring_monitor')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'proctoring_monitor' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              🎥 Live Proctoring Monitor
            </button>
            <button
              onClick={() => setActiveTab('ciu_cleared')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'ciu_cleared' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              🎓 Cleared Students
            </button>
            <button
              onClick={() => setActiveTab('invites')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'invites' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              ✉️ Invitations ({invitations.length})
            </button>
            <button
              onClick={() => setActiveTab('logs')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all ${activeTab === 'logs' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              🛡️ Audit Logs ({logTotalCount > 0 ? logTotalCount : systemLogs.length})
            </button>
            <button
              onClick={() => setActiveTab('system_notice')}
              className={`pb-3 text-xs font-bold border-b-2 transition-all flex items-center space-x-1.5 ${activeTab === 'system_notice' ? 'border-brand-light text-brand-dark' : 'border-transparent text-slate-400 hover:text-slate-600'}`}
            >
              <span>📢 System Update Notice</span>
              {noticeActive && (
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                </span>
              )}
            </button>
          </>
        )}
      </div>

      {/* TAB 1: USERS DIRECTORY WITH USER GROUPS, SEARCH & ROLE FILTERS, PAGINATION & BULK DELETE */}
      {activeTab === 'users' && (
        <div className="space-y-6 w-full animate-fade-in">
            
            {/* Group Navigation Segmented Pills */}
            <div className="flex items-center justify-between bg-slate-100/80 p-1.5 rounded-2xl border border-slate-200/80">
              <div className="flex space-x-1">
                <button
                  type="button"
                  onClick={() => { setUserGroupFilter('all'); setCurrentPage(1); }}
                  className={`px-4 py-2 text-xs font-extrabold rounded-xl transition-all ${userGroupFilter === 'all' ? 'bg-white text-slate-900 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  🌐 All Accounts ({users.length})
                </button>
                <button
                  type="button"
                  onClick={() => { setUserGroupFilter('students'); setCurrentPage(1); }}
                  className={`px-4 py-2 text-xs font-extrabold rounded-xl transition-all flex items-center space-x-1.5 ${userGroupFilter === 'students' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  <span>🎓 Students</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${userGroupFilter === 'students' ? 'bg-emerald-800 text-emerald-100' : 'bg-slate-200 text-slate-700'}`}>
                    {studentUsersCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => { setUserGroupFilter('staff'); setCurrentPage(1); }}
                  className={`px-4 py-2 text-xs font-extrabold rounded-xl transition-all flex items-center space-x-1.5 ${userGroupFilter === 'staff' ? 'bg-brand-dark text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  <span>👔 Staff & Executives</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${userGroupFilter === 'staff' ? 'bg-brand-medium text-white' : 'bg-slate-200 text-slate-700'}`}>
                    {staffUsersCount}
                  </span>
                </button>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setShowSingleStaffModal(true)}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1.5"
                  title="Onboard individual lecturer, dean, registrar, secretary or staff member"
                >
                  <span>➕ Onboard Single Staff</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkStaffModal(true)}
                  className="px-3.5 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1.5"
                >
                  <span>👔 Bulk Onboard Staff</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkCourseUnitsModal(true)}
                  className="px-3.5 py-1.5 bg-brand-dark hover:bg-slate-850 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1.5"
                >
                  <span>📚 Bulk Upload Course Units</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSyncCIUClearance('2026/2027', 'both')}
                  disabled={submitting}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1 hidden sm:flex"
                  title="Synchronize student clearance across all current year semesters (1 & 2) live APIs for strict test/exam access"
                >
                  <span>⚡ Sync Current Year Clearance (Sem 1 & 2)</span>
                </button>
              </div>
            </div>

            {/* Filter Controls Bar */}
            <div className="green-card rounded-2xl p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                
                {/* Search Input */}
                <div className="sm:col-span-2 md:col-span-1">
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Search User</label>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Name, username (e.g. CIU006), reg no..."
                      value={userSearchTerm}
                      onChange={(e) => { setUserSearchTerm(e.target.value); setCurrentPage(1); }}
                      className="w-full pl-7 pr-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-brand-light focus:bg-white transition-all"
                    />
                    <span className="absolute left-2 top-2.5 text-slate-400 text-xs">🔍</span>
                  </div>
                </div>

                {/* Faculty Filter Dropdown */}
                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Filter Faculty</label>
                  <select
                    value={['student', 'faculty_admin', 'dean'].includes(user?.role) && (user?.faculty_code || user?.faculty) ? (user.faculty_code || String(user.faculty)) : userFacultyFilter}
                    disabled={['student', 'faculty_admin', 'dean'].includes(user?.role) && Boolean(user?.faculty_code || user?.faculty)}
                    onChange={(e) => { setUserFacultyFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white disabled:opacity-85"
                  >
                    <option value="ALL">All Faculties</option>
                    {faculties.map(f => (
                      <option key={f.id} value={f.code}>{f.code} - {f.name}</option>
                    ))}
                  </select>
                  {['lecturer', 'student', 'faculty_admin', 'dean'].includes(user?.role) && (user?.faculty_code || user?.faculty) && (
                    <span className="text-[10px] text-amber-700 font-bold mt-0.5 block">🔒 Locked to assigned faculty</span>
                  )}
                </div>

                {/* Course Filter Dropdown */}
                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Filter Course</label>
                  <select
                    value={userCourseFilter}
                    onChange={(e) => { setUserCourseFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All Courses ({courses.length})</option>
                    {courses.map(c => (
                      <option key={c.id} value={c.code}>[{c.code}] {c.name}</option>
                    ))}
                  </select>
                </div>

                {/* Role Filter Dropdown */}
                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Filter Role</label>
                  <select
                    value={userRoleFilter}
                    onChange={(e) => { setUserRoleFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All Roles</option>
                    <option value="student">Student</option>
                    <option value="lecturer">Lecturer</option>
                    <option value="faculty_admin">Faculty Secretary</option>
                    <option value="registrar">Academic Registrar</option>
                    <option value="accounts">Accounts Personnel</option>
                    <option value="dean">School Dean</option>
                    <option value="dvc">Chancellor (DVC)</option>
                    <option value="vc">Vice-Chancellor (VC)</option>
                    <option value="admin">System Admin</option>
                  </select>
                </div>

                {/* Clearance Filter Dropdown */}
                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Clearance Status</label>
                  <select
                    value={userClearanceFilter}
                    onChange={(e) => { setUserClearanceFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All Clearance Levels</option>
                    <option value="100">100% Cleared (Exams & Tests)</option>
                    <option value="50">50% Cleared (Tests Only)</option>
                    <option value="0">0% Barred (Uncleared)</option>
                  </select>
                </div>
              </div>

              {/* Advanced Demographic & Academic Cohort Filters */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Filter Gender</label>
                  <select
                    value={userGenderFilter}
                    onChange={(e) => { setUserGenderFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All Genders</option>
                    <option value="male">♂ Male</option>
                    <option value="female">♀ Female</option>
                    <option value="other">⚥ Other</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Year of Study</label>
                  <select
                    value={userYearFilter}
                    onChange={(e) => { setUserYearFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All Years</option>
                    <option value="1">Year 1</option>
                    <option value="2">Year 2</option>
                    <option value="3">Year 3</option>
                    <option value="4">Year 4</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Semester</label>
                  <select
                    value={userSemesterFilter}
                    onChange={(e) => { setUserSemesterFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All Semesters</option>
                    <option value="1">Semester 1</option>
                    <option value="2">Semester 2</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 font-bold uppercase mb-1 text-[10px]">Cohort Intake</label>
                  <select
                    value={userIntakeFilter}
                    onChange={(e) => { setUserIntakeFilter(e.target.value); setCurrentPage(1); }}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="ALL">All 12 Intakes</option>
                    <option value="January Intake">January Intake</option>
                    <option value="February Intake">February Intake</option>
                    <option value="March Intake">March Intake</option>
                    <option value="April Intake">April Intake</option>
                    <option value="May Intake">May Intake</option>
                    <option value="June Intake">June Intake</option>
                    <option value="July Intake">July Intake</option>
                    <option value="August Intake">August Intake</option>
                    <option value="September Intake">September Intake</option>
                    <option value="October Intake">October Intake</option>
                    <option value="November Intake">November Intake</option>
                    <option value="December Intake">December Intake</option>
                  </select>
                </div>
              </div>
            </div>

            {/* User Directory Main Table Card */}
            <div className="green-card rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-100 pb-3">
                <div className="flex items-center space-x-2">
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">
                    {userGroupFilter === 'students' ? '🎓 Registered Students' : userGroupFilter === 'staff' ? '👔 Staff & Executive Roster' : 'Registered System Accounts'}
                  </h3>
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {filteredUsers.length} Match{filteredUsers.length !== 1 ? 'es' : ''}
                  </span>
                </div>

                <div className="flex items-center space-x-3">
                  {selectedUserIds.length > 0 && (
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => {
                          setBulkYearOfStudy(1);
                          setBulkFacultyId(faculties[0]?.id || '');
                          setBulkCourseIds([]);
                          setShowBulkAssignModal(true);
                        }}
                        disabled={submitting}
                        className="px-3 py-1 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1"
                      >
                        <span>🎓 Bulk Assign Year & Courses ({selectedUserIds.length})</span>
                      </button>
                      <button
                        onClick={handleBulkResetPasswords}
                        disabled={submitting}
                        className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1"
                      >
                        <span>🔑 Reset Passwords ({selectedUserIds.length})</span>
                      </button>
                      {user?.role === 'admin' && (
                        <>
                          <button
                            onClick={() => handleBulkSuspendUsers(false)}
                            disabled={submitting}
                            className="px-3 py-1 bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1"
                            title="Suspend selected accounts"
                          >
                            <span>⛔ Bulk Suspend</span>
                          </button>
                          <button
                            onClick={() => handleBulkSuspendUsers(true)}
                            disabled={submitting}
                            className="px-3 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1"
                            title="Reactivate selected accounts"
                          >
                            <span>✅ Bulk Reactivate</span>
                          </button>
                        </>
                      )}
                      <button
                        onClick={handleBulkDeleteUsers}
                        disabled={submitting}
                        className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1"
                      >
                        <span>🗑️ Delete Selected ({selectedUserIds.length})</span>
                      </button>
                    </div>
                  )}

                  {/* Page Size Selector */}
                  <div className="flex items-center space-x-1 text-xs font-bold text-slate-600">
                    <span>Show:</span>
                    <select
                      value={pageSize}
                      onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
                      className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold focus:bg-white"
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-sm">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                      <th className="px-3 py-3 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={paginatedUsers.length > 0 && paginatedUsers.every(u => selectedUserIds.includes(u.id))}
                          onChange={handleToggleSelectAllPaginated}
                          className="rounded border-slate-300 text-brand-dark focus:ring-brand-light cursor-pointer"
                          title="Select / Deselect Page Users"
                        />
                      </th>
                      <th className="px-4 py-3">User & Registration</th>
                      <th className="px-4 py-3">Role & Permissions</th>
                      <th className="px-4 py-3 text-center">Account Status</th>
                      <th className="px-4 py-3 text-center">Clearance Status</th>
                      <th className="px-4 py-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {loading ? (
                      Array.from({ length: 6 }).map((_, idx) => (
                        <tr key={`skel-user-${idx}`} className="animate-pulse">
                          <td className="px-3 py-3 text-center">
                            <div className="w-4 h-4 bg-slate-200 rounded mx-auto"></div>
                          </td>
                          <td className="px-4 py-3 space-y-1.5">
                            <div className="w-36 h-3.5 bg-slate-200 rounded"></div>
                            <div className="w-24 h-2.5 bg-slate-100 rounded"></div>
                          </td>
                          <td className="px-4 py-3 space-y-1">
                            <div className="w-20 h-3 bg-slate-200 rounded"></div>
                            <div className="w-28 h-2 bg-slate-100 rounded"></div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <div className="w-16 h-5 bg-slate-200 rounded-full mx-auto"></div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <div className="w-20 h-5 bg-slate-200 rounded-full mx-auto"></div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <div className="w-24 h-6 bg-slate-200 rounded-lg mx-auto"></div>
                          </td>
                        </tr>
                      ))
                    ) : paginatedUsers.length === 0 ? (
                      <tr>
                        <td colSpan="6" className="px-4 py-8 text-center text-slate-500 font-medium">
                          No users match the selected group, filters, or search criteria.
                        </td>
                      </tr>
                    ) : (
                      paginatedUsers.map((u) => (
                        <tr key={u.id} className={`hover:bg-slate-50/80 transition-all ${selectedUserIds.includes(u.id) ? 'bg-emerald-50/50' : ''}`}>
                          <td className="px-3 py-3 text-center">
                            <input
                              type="checkbox"
                              checked={selectedUserIds.includes(u.id)}
                              disabled={(user?.role === 'platform_coordinator' && (u.role === 'admin' || u.username === 'admin')) || (user && u.id === user.id)}
                              onChange={() => handleToggleSelectUser(u.id)}
                              className="rounded border-slate-300 text-brand-dark focus:ring-brand-light cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                              title={(user?.role === 'platform_coordinator' && (u.role === 'admin' || u.username === 'admin')) ? 'Platform Coordinators cannot select System Admin accounts' : (user && u.id === user.id) ? 'Cannot select own active account' : 'Select user'}
                            />
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-850">
                            <div className="font-bold text-slate-900 flex items-center flex-wrap gap-1">
                              <span>{u.first_name ? `${u.first_name} ${u.last_name || ''}` : u.username}</span>
                              {u.gender && (
                                <span className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold ${u.gender === 'female' ? 'bg-pink-50 text-pink-700 border border-pink-200' : u.gender === 'male' ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-slate-100 text-slate-700 border border-slate-200'}`}>
                                  {u.gender === 'female' ? '♀ Female' : u.gender === 'male' ? '♂ Male' : '⚥ ' + (u.gender_display || u.gender)}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-brand-dark font-mono font-bold">Username: @{u.username}</div>
                            <div className="text-[11px] text-slate-500 font-medium">{u.email}</div>
                            {u.role === 'student' && (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {(u.reg_number || u.registration_number) && (
                                  <span className="text-[10px] text-brand-medium font-extrabold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                    Reg: {u.reg_number || u.registration_number}
                                  </span>
                                )}
                                <span className="text-[10px] text-teal-800 font-extrabold bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                                  Year {u.year_of_study || 1} · Sem {u.semester || 1}
                                </span>
                                {u.intake && (
                                  <span className="text-[10px] text-purple-800 font-extrabold bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">
                                    📅 {u.intake}
                                  </span>
                                )}
                                {u.faculty_code && (
                                  <span className="text-[10px] text-blue-800 font-extrabold bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                    {u.faculty_code}
                                  </span>
                                )}
                                {u.assigned_course_codes && u.assigned_course_codes.length > 0 && (
                                  <span className="text-[10px] text-brand-dark font-extrabold bg-brand-light/10 px-1.5 py-0.5 rounded border border-brand-light/20" title={u.assigned_course_codes.join(', ')}>
                                    📚 {u.assigned_course_codes.slice(0, 2).join(', ')}{u.assigned_course_codes.length > 2 ? ` +${u.assigned_course_codes.length - 2}` : ''}
                                  </span>
                                )}
                              </div>
                            )}
                            {u.role === 'lecturer' && u.assigned_course_codes && u.assigned_course_codes.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                <span className="text-[10px] text-indigo-800 font-extrabold bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200" title={u.assigned_course_codes.join(', ')}>
                                  👨‍🏫 Teaches: {u.assigned_course_codes.slice(0, 2).join(', ')}{u.assigned_course_codes.length > 2 ? ` +${u.assigned_course_codes.length - 2}` : ''}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2.5 py-0.5 rounded text-[10px] font-extrabold uppercase border ${u.role === 'student' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : u.role === 'admin' ? 'bg-purple-50 text-purple-800 border-purple-200' : u.role === 'platform_coordinator' ? 'bg-purple-900 text-white border-purple-900 font-bold' : u.role === 'accounts' ? 'bg-amber-100 text-amber-900 border-amber-300 font-bold' : 'bg-blue-50 text-blue-800 border-blue-200'}`}>
                              {u.role === 'faculty_admin' ? 'Faculty Secretary' : u.role === 'accounts' ? 'Accounts Personnel' : u.role.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            {u.is_active === false ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-red-100 text-red-800 border border-red-300 inline-flex items-center space-x-1">
                                <span>⛔ Suspended</span>
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center space-x-1">
                                <span>✅ Active</span>
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            {u.role === 'student' ? (
                              (() => {
                                const clevel = u.clearance_level !== undefined ? u.clearance_level : (
                                  (u.is_exam_cleared || u.tuition_paid_percentage >= 100) ? 100 :
                                  (u.is_test_cleared || u.tuition_paid_percentage >= 50) ? 50 : 0
                                );
                                return (
                                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border shadow-2xs inline-flex items-center space-x-1 ${clevel === 100 ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : clevel === 50 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                    <span>{clevel === 100 ? '✅ 100% Cleared' : clevel === 50 ? `📝 50% Cleared (${u.tuition_paid_percentage ?? 50}%)` : '🚫 0% Barred'}</span>
                                  </span>
                                );
                              })()
                            ) : (
                              <span className="text-[10px] text-slate-400 font-extrabold bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                Staff Bypass
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center space-x-1 whitespace-nowrap">
                            {user?.role === 'platform_coordinator' && (u.role === 'admin' || u.username === 'admin') ? (
                              <span className="text-[10px] text-slate-400 font-semibold italic px-2.5 py-1 bg-slate-100 rounded-lg border border-slate-200 inline-block" title="Platform Coordinators cannot edit or delete System Admin credentials">
                                🛡️ Admin Protected
                              </span>
                            ) : (
                              <>
                              <div className="inline-flex items-center gap-1.5 flex-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(u)}
                                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-w-[74px] bg-white border border-emerald-200 hover:bg-emerald-50 text-slate-800 text-[11px] font-bold rounded-xl transition-all shadow-2xs cursor-pointer"
                                  title="Edit user details and credentials"
                                >
                                  <span>✏️ Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setResetUserObj(u); setNewPasswordInput(''); setShowResetPassVisibility(false); }}
                                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-w-[74px] bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold rounded-xl border border-amber-200 transition-all shadow-2xs cursor-pointer"
                                  title="Quick reset user password"
                                >
                                  <span>🔑 Reset</span>
                                </button>
                                {user?.role === 'admin' && user?.id !== u.id && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleSuspendUser(u)}
                                    className={`inline-flex items-center justify-center gap-1 px-3 py-1.5 min-w-[85px] text-[11px] font-bold rounded-xl border transition-all shadow-2xs cursor-pointer ${
                                      u.is_active === false
                                        ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                                        : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                                    }`}
                                    title={u.is_active === false ? "Reactivate user account" : "Suspend user account"}
                                  >
                                    <span>{u.is_active === false ? '✅ Active' : '⛔ Suspend'}</span>
                                  </button>
                                )}
                                {user?.id !== u.id && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(u.id)}
                                    className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-w-[74px] bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold rounded-xl border border-red-200 transition-all shadow-2xs cursor-pointer"
                                    title="Delete user account"
                                  >
                                    <span>🗑️ Delete</span>
                                  </button>
                                )}
                              </div>
                              </>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200 text-xs">
                <div className="text-slate-500 font-medium text-[11px]">
                  Showing <span className="font-bold text-slate-800">{filteredUsers.length === 0 ? 0 : startIndex + 1}</span> to <span className="font-bold text-slate-800">{Math.min(startIndex + pageSize, filteredUsers.length)}</span> of <span className="font-bold text-slate-800">{filteredUsers.length}</span> user accounts {filteredUsers.length !== users.length && `(filtered from ${users.length} total)`}
                </div>

                <div className="flex items-center space-x-1">
                  <button
                    onClick={() => setCurrentPage(1)}
                    disabled={safeCurrentPage <= 1}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:hover:bg-white text-[11px] font-bold transition-all"
                  >
                    « First
                  </button>
                  <button
                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                    disabled={safeCurrentPage <= 1}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:hover:bg-white text-[11px] font-bold transition-all"
                  >
                    ‹ Prev
                  </button>
                  <span className="px-3 py-1 bg-emerald-50 text-emerald-800 font-extrabold border border-emerald-200 rounded-lg text-[11px]">
                    Page {safeCurrentPage} of {totalPages}
                  </span>
                  <button
                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                    disabled={safeCurrentPage >= totalPages}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:hover:bg-white text-[11px] font-bold transition-all"
                  >
                    Next ›
                  </button>
                  <button
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={safeCurrentPage >= totalPages}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:hover:bg-white text-[11px] font-bold transition-all"
                  >
                    Last »
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      {/* TAB 2: TEMPORARY EXAM / TEST CLEARANCE MANAGER WITH EXCEL BULK UPLOAD */}
      {activeTab === 'temp_clearance' && (
        <div className="space-y-8">
          {(user?.role === 'admin' || user?.role === 'accounts') ? (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-900 text-xs font-semibold flex items-center justify-between shadow-2xs">
              <div className="flex items-center space-x-2">
                <span className="text-xl">✅</span>
                <div>
                  <span className="font-extrabold uppercase tracking-wide text-brand-dark">Clearance Authority Verified:</span>
                  <span className="ml-1 text-slate-700">You are logged in as {user?.role === 'accounts' ? 'Accounts Personnel' : 'System Administrator'} with active authority to grant, extend, and revoke temporary financial clearance.</span>
                </div>
              </div>
              <span className="px-2.5 py-1 bg-brand-light text-white text-[10px] font-black rounded-lg uppercase tracking-wider shrink-0">
                {user?.role === 'accounts' ? 'ACCOUNTS OFFICER' : 'SYSTEM ADMIN'}
              </span>
            </div>
          ) : (
            <div className="p-4 bg-amber-50 border-l-4 border-amber-500 rounded-2xl text-amber-900 text-xs font-semibold flex items-center space-x-3 shadow-2xs">
              <span className="text-2xl">🔒</span>
              <div>
                <p className="font-bold text-slate-850 text-sm">Clearance Issuance Restricted</p>
                <p className="text-[11px] text-slate-600">Temporary fee clearance overrides can only be granted, extended, or revoked by Accounts Personnel or the System Administrator. Your role has read-only clearance viewing access.</p>
              </div>
            </div>
          )}

          {/* Institutional Tuition Clearance Requirement Gates Panel */}
          <div className="bg-white border-2 border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 pb-3">
              <div>
                <h4 className="font-extrabold text-slate-850 text-sm flex items-center gap-2">
                  <span>🏛️ Institutional Tuition Clearance Gate Requirements</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                    System Admin Switches
                  </span>
                </h4>
                <p className="text-slate-500 text-xs mt-0.5">
                  Institutional policy controls governing whether students must satisfy 50% tuition clearance for continuous assessment tests and 100% tuition clearance for final examinations. When turned OFF, all enrolled students can access assessments without fee blocks.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 50% Test Gate Card */}
              <div className={`p-4 rounded-2xl border-2 transition-all ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-emerald-50/50 border-emerald-300' : 'bg-amber-50/50 border-amber-300'}`}>
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">{clearanceGateSetting.is_test_50_gate_enabled !== false ? '🟢' : '🟡'}</span>
                      <h5 className="font-bold text-slate-900 text-xs">50% Tuition Gate (Tests & Quizzes)</h5>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {clearanceGateSetting.is_test_50_gate_enabled !== false
                        ? 'Enforced: Students must satisfy at least 50% tuition fee clearance (via CIU TESTS API, Accounts Temporary Clearance, or manual record) to access continuous assessment tests.'
                        : 'Bypassed (OFF): All enrolled students are permitted to attempt quizzes and continuous assessment tests without tuition fee clearance requirements.'}
                    </p>
                  </div>
                  {(user?.role === 'admin' || user?.is_superuser) ? (
                    <button
                      type="button"
                      onClick={handleToggle50TestGate}
                      disabled={togglingGate}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer shrink-0 ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                    >
                      {clearanceGateSetting.is_test_50_gate_enabled !== false ? 'Switch OFF' : 'Switch ON'}
                    </button>
                  ) : (
                    <span className="px-2 py-1 bg-slate-100 text-slate-500 text-[10px] font-bold rounded-lg border border-slate-200 shrink-0" title="Only System Administrators can toggle tuition clearance gates">
                      🔒 Admin Controlled
                    </span>
                  )}
                </div>
              </div>

              {/* 100% Exam Gate Card */}
              <div className={`p-4 rounded-2xl border-2 transition-all ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-emerald-50/50 border-emerald-300' : 'bg-amber-50/50 border-amber-300'}`}>
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">{clearanceGateSetting.is_exam_100_gate_enabled !== false ? '🟢' : '🟡'}</span>
                      <h5 className="font-bold text-slate-900 text-xs">100% Tuition Gate (Final Examinations)</h5>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {clearanceGateSetting.is_exam_100_gate_enabled !== false
                        ? 'Enforced: Students must satisfy 100% full tuition fee clearance (via CIU EXAMS API, Accounts Temporary Clearance, or manual record) to sit for final examinations.'
                        : 'Bypassed (OFF): All enrolled students are permitted to attempt final examinations without tuition fee clearance requirements.'}
                    </p>
                  </div>
                  {(user?.role === 'admin' || user?.is_superuser) ? (
                    <button
                      type="button"
                      onClick={handleToggle100ExamGate}
                      disabled={togglingGate}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer shrink-0 ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                    >
                      {clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'Switch OFF' : 'Switch ON'}
                    </button>
                  ) : (
                    <span className="px-2 py-1 bg-slate-100 text-slate-500 text-[10px] font-bold rounded-lg border border-slate-200 shrink-0" title="Only System Administrators can toggle tuition clearance gates">
                      🔒 Admin Controlled
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {(user?.role === 'admin' || user?.role === 'accounts') && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
              {/* Single Student Grant Form */}
              <div className="green-card rounded-2xl p-6 space-y-4">
                <div className="border-b border-emerald-100 pb-3">
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Grant Single Student Temporary Clearance</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Select an individual student to temporarily override exam/test fee clearance.</p>
                </div>

                <form onSubmit={handleGrantTemporaryClearance} className="space-y-4 text-xs">
                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Search & Select Student</label>
                    <input
                      type="text"
                      placeholder="Search by Reg No, Name, or Email..."
                      value={studentSearchTerm}
                      onChange={(e) => setStudentSearchTerm(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs mb-2"
                    />
                    <select
                      value={selectedStudentForClearance}
                      onChange={(e) => setSelectedStudentForClearance(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      required
                    >
                      <option value="">-- Choose Student Account --</option>
                      {filteredStudentOptions.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.reg_number || s.registration_number} - {s.first_name} {s.last_name} ({s.tuition_paid_percentage}%)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Clearance Scope</label>
                    <select
                      value={clearanceScope}
                      onChange={(e) => setClearanceScope(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                    >
                      <option value="both">Both Tests & Exams (50% & 100% Gates)</option>
                      <option value="tests">Tests Only (50% Fee Gate Bypass)</option>
                      <option value="exams">Exams Only (100% Fee Gate Bypass)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Duration Presets</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { label: '3 Days', days: '3' },
                        { label: '1 Week', days: '7' },
                        { label: '2 Weeks', days: '14' },
                        { label: '3 Weeks', days: '21' },
                        { label: '1 Month', days: '30' },
                        { label: '60 Days', days: '60' },
                      ].map(p => (
                        <button
                          key={p.days}
                          type="button"
                          onClick={() => setClearanceDurationDays(p.days)}
                          className={`py-1.5 px-2 rounded-lg text-xs font-bold border transition-all ${clearanceDurationDays === p.days ? 'bg-brand-dark text-white border-brand-dark shadow-sm' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Reason / Note</label>
                    <input
                      type="text"
                      value={clearanceReason}
                      onChange={(e) => setClearanceReason(e.target.value)}
                      placeholder="e.g. Approved fee installment agreement"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-1"
                  >
                    <span>⚡ Grant Single Temporary Clearance</span>
                  </button>
                </form>
              </div>

              {/* Excel / CSV Bulk Temporary Clearance Upload Form */}
              <div className="green-card rounded-2xl p-6 space-y-4 border border-emerald-300">
                <div className="border-b border-emerald-100 pb-3">
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">📥 Multiple Student Excel Bulk Clearance</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Upload an Excel (.xlsx / .csv) file of student registration numbers to grant temporary clearance in bulk.</p>
                </div>

                <form onSubmit={handleBulkTempClearanceExcelUpload} className="space-y-4 text-xs">
                  <div className="border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-xl p-5 text-center bg-slate-50/50 transition-all">
                    <input
                      type="file"
                      accept=".xlsx, .xls, .csv"
                      onChange={(e) => setBulkClearanceFile(e.target.files[0])}
                      className="hidden"
                      id="bulk_clearance_file_input"
                    />
                    <label htmlFor="bulk_clearance_file_input" className="cursor-pointer font-bold text-brand-dark hover:underline text-xs block">
                      {bulkClearanceFile ? `Selected: ${bulkClearanceFile.name}` : 'Click to select Excel (.xlsx) or CSV file'}
                    </label>
                    <p className="text-[10px] text-slate-400 mt-1">Header required: reg_number, registration_number, or student_no</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1">Scope</label>
                      <select
                        value={clearanceScope}
                        onChange={(e) => setClearanceScope(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                      >
                        <option value="both">Both Tests & Exams</option>
                        <option value="tests">Tests Only</option>
                        <option value="exams">Exams Only</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1">Duration Days</label>
                      <select
                        value={clearanceDurationDays}
                        onChange={(e) => setClearanceDurationDays(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                      >
                        <option value="3">3 Days</option>
                        <option value="7">1 Week (7 Days)</option>
                        <option value="14">2 Weeks (14 Days)</option>
                        <option value="21">3 Weeks (21 Days)</option>
                        <option value="30">1 Month (30 Days)</option>
                      </select>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={uploadingBulkClearance || !bulkClearanceFile}
                    className="w-full py-2.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
                  >
                    {uploadingBulkClearance ? 'Processing Excel File...' : '⚡ Upload Excel & Grant Bulk Clearance'}
                  </button>
                </form>
              </div>

            </div>
          )}

          {/* Active Clearances Table */}
          <div className="green-card rounded-2xl p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-emerald-100 pb-3">
              <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Active & Historical Temporary Clearances</h3>
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl border border-emerald-200">
                Total Active: {tempClearances.filter(c => c.is_currently_valid).length}
              </span>
            </div>

            {loadingTempClearances ? (
              <div className="flex items-center justify-center py-10">
                <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
              </div>
            ) : tempClearances.length > 0 ? (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                      <th className="px-4 py-3">Student & Reg No.</th>
                      <th className="px-4 py-3">Scope</th>
                      <th className="px-4 py-3">Status / Expiry</th>
                      <th className="px-4 py-3">Granted By</th>
                      <th className="px-4 py-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {tempClearances.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50 transition-all">
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{c.student_name}</div>
                          <div className="text-[11px] font-mono text-brand-medium font-bold">{c.student_reg_number}</div>
                          <div className="text-[10px] text-slate-500">{c.student_email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                            {c.clearance_type === 'both' ? 'Tests & Exams' : c.clearance_type === 'tests' ? 'Tests Only' : 'Exams Only'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center space-x-1.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${c.is_currently_valid ? 'bg-emerald-50 text-emerald-800 border border-emerald-300' : 'bg-red-50 text-red-700 border border-red-200'}`}>
                              {c.status}
                            </span>
                            <span className="text-[11px] text-slate-600 font-medium">Expires: {new Date(c.expires_at).toLocaleDateString()}</span>
                          </div>
                          {c.reason && (
                            <p className="text-[10px] text-slate-400 italic mt-0.5">"{c.reason}"</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600 font-medium">
                          {c.granted_by_username || 'Accounts / Admin'}
                        </td>
                        <td className="px-4 py-3 text-center space-x-1">
                          {c.is_currently_valid && (user?.role === 'admin' || user?.role === 'accounts') && (
                            <>
                              <button
                                onClick={() => handleExtendClearance(c.id, 7)}
                                className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded border border-emerald-200 transition-all"
                                title="Extend clearance by 7 days"
                              >
                                +7 Days
                              </button>
                              <button
                                onClick={() => handleRevokeClearance(c.id)}
                                className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold rounded border border-red-200 transition-all"
                              >
                                Revoke
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-10 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs font-semibold space-y-2">
                <div className="w-12 h-12 bg-emerald-50 text-emerald-700 rounded-2xl flex items-center justify-center mx-auto text-xl font-bold border border-emerald-200">
                  ⏳
                </div>
                <p className="font-bold text-slate-800 text-sm">No Temporary Clearance Records Found</p>
                <p className="text-[11px] text-slate-400 font-medium">Total Active Overrides Count: 0 | Total Clearance History: 0</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: STUDENT ONBOARDING (SINGLE & BATCH EXCEL) */}
      {activeTab === 'excel_onboarding' && (
        <div className="space-y-6 w-full">
          <div className="green-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">🎓 Student Onboarding Portal</h3>
                <p className="text-slate-500 text-xs mt-0.5">Onboard single students or import batch student registration files with One-Time Passwords.</p>
              </div>

              {/* Mode Selector */}
              <div className="flex items-center space-x-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  onClick={() => setOnboardingMode('single')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${onboardingMode === 'single' ? 'bg-brand-dark text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  👤 Single Student
                </button>
                <button
                  onClick={() => setOnboardingMode('excel')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${onboardingMode === 'excel' ? 'bg-brand-dark text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  📥 Batch Excel / CSV
                </button>
              </div>
            </div>

            {/* SINGLE STUDENT ONBOARDING FORM */}
            {onboardingMode === 'single' ? (
              <form onSubmit={handleSingleStudentOnboarding} className="space-y-4 text-xs animate-fade-in">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Registration Number *</label>
                    <input
                      type="text"
                      value={singleRegNumber}
                      onChange={(e) => setSingleRegNumber(e.target.value)}
                      placeholder="e.g. 2026SOBAT-A001"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs text-slate-900"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Student Full Name *</label>
                    <input
                      type="text"
                      value={singleFullName}
                      onChange={(e) => setSingleFullName(e.target.value)}
                      placeholder="e.g. John Doe Kakungulu"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Email Address</label>
                    <input
                      type="email"
                      value={singleEmail}
                      onChange={(e) => setSingleEmail(e.target.value)}
                      placeholder="e.g. j.doe@student.ciu.ac.ug"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Gender</label>
                    <select
                      value={singleGender}
                      onChange={(e) => setSingleGender(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                    >
                      <option value="male">♂ Male</option>
                      <option value="female">♀ Female</option>
                      <option value="other">⚥ Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Assigned Faculty</label>
                    <select
                      value={singleFaculty}
                      onChange={(e) => setSingleFaculty(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                    >
                      <option value="">-- Choose Faculty --</option>
                      {faculties.map(f => (
                        <option key={f.id} value={f.code}>[{f.code}] {f.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Year of Study</label>
                    <select
                      value={singleYearOfStudy}
                      onChange={(e) => setSingleYearOfStudy(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                    >
                      <option value={1}>Year 1</option>
                      <option value={2}>Year 2</option>
                      <option value={3}>Year 3</option>
                      <option value={4}>Year 4</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Semester</label>
                    <select
                      value={singleSemester}
                      onChange={(e) => setSingleSemester(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                    >
                      <option value={1}>Semester 1</option>
                      <option value={2}>Semester 2</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Entry Year</label>
                    <input
                      type="number"
                      value={singleEntryYear}
                      onChange={(e) => setSingleEntryYear(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      placeholder="2026"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">Intake</label>
                    <select
                      value={singleIntake}
                      onChange={(e) => setSingleIntake(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      required
                    >
                      <option value="January Intake">January Intake</option>
                      <option value="February Intake">February Intake</option>
                      <option value="March Intake">March Intake</option>
                      <option value="April Intake">April Intake</option>
                      <option value="May Intake">May Intake</option>
                      <option value="June Intake">June Intake</option>
                      <option value="July Intake">July Intake</option>
                      <option value="August Intake">August Intake</option>
                      <option value="September Intake">September Intake</option>
                      <option value="October Intake">October Intake</option>
                      <option value="November Intake">November Intake</option>
                      <option value="December Intake">December Intake</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1">Initial One-Time Password (Optional)</label>
                  <input
                    type="text"
                    value={singleInitialPassword}
                    onChange={(e) => setSingleInitialPassword(e.target.value)}
                    placeholder="e.g. CIU2026! (Leave blank to generate random OTP)"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                  <span className="text-[10px] text-slate-500 font-medium mt-1 block">
                    🔒 Student will be prompted to set a new permanent password on first login. Default tuition clearance is set to 0.0%.
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-2"
                >
                  <span>⚡ Onboard Single Student & Issue OTP</span>
                </button>
              </form>
            ) : (
              /* BATCH EXCEL ONBOARDING FORM */
              <form onSubmit={handleExcelOnboardingSubmit} className="space-y-4 text-xs animate-fade-in">
                {/* Sample Template Download Bar */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-emerald-50/80 border border-emerald-200 rounded-2xl">
                  <div className="flex items-center space-x-2.5">
                    <span className="text-xl">📋</span>
                    <div>
                      <h4 className="font-bold text-emerald-950 text-xs">Official Student Onboarding Spreadsheet Template</h4>
                      <p className="text-[10px] text-emerald-700 font-medium">Download the standard template, populate your student roster, and upload below.</p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDownloadStudentSample('xlsx')}
                      className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl transition-all shadow-xs flex items-center space-x-1"
                    >
                      <span>📥 Download Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadStudentSample('csv')}
                      className="px-3 py-1.5 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-xl transition-all shadow-xs flex items-center space-x-1"
                    >
                      <span>📄 Download CSV (.csv)</span>
                    </button>
                  </div>
                </div>

                {/* Upload Drag & Drop Area */}
                <div className="border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-6 text-center bg-slate-50/50 transition-all">
                  <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto mb-2">
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                    </svg>
                  </div>
                  <input
                    type="file"
                    accept=".xlsx, .xls, .csv, application/vnd.ms-excel, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, text/csv"
                    onChange={(e) => setExcelFile(e.target.files[0])}
                    className="hidden"
                    id="excel_upload_input"
                  />
                  <label htmlFor="excel_upload_input" className="cursor-pointer font-bold text-brand-dark hover:underline text-xs block">
                    {excelFile ? `Selected: ${excelFile.name} (${(excelFile.size / 1024).toFixed(1)} KB)` : 'Click to choose Excel (.xlsx / .xls) or CSV file'}
                  </label>
                  <p className="text-[10px] text-slate-400 mt-1 font-medium">Compatible columns: Registration Number, Full Name, Email, Gender, Faculty, Entry Year, Intake</p>
                </div>

                {/* Batch Cohort Settings Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Cohort Entry Year</label>
                    <input
                      type="number"
                      value={batchEntryYear}
                      onChange={(e) => setBatchEntryYear(e.target.value)}
                      placeholder="2026"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800 text-xs"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Cohort Intake</label>
                    <select
                      value={batchIntake}
                      onChange={(e) => setBatchIntake(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800 text-xs"
                      required
                    >
                      <option value="January Intake">January Intake</option>
                      <option value="February Intake">February Intake</option>
                      <option value="March Intake">March Intake</option>
                      <option value="April Intake">April Intake</option>
                      <option value="May Intake">May Intake</option>
                      <option value="June Intake">June Intake</option>
                      <option value="July Intake">July Intake</option>
                      <option value="August Intake">August Intake</option>
                      <option value="September Intake">September Intake</option>
                      <option value="October Intake">October Intake</option>
                      <option value="November Intake">November Intake</option>
                      <option value="December Intake">December Intake</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Target Faculty (Fallback)</label>
                    <select
                      value={batchFacultyId}
                      onChange={(e) => setBatchFacultyId(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800 text-xs"
                    >
                      <option value="">-- Read from File / Select Faculty --</option>
                      {faculties.map(f => (
                        <option key={f.id} value={f.id}>[{f.code}] {f.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Batch Initial Password (Optional)</label>
                  <input
                    type="text"
                    value={customDefaultPass}
                    onChange={(e) => setCustomDefaultPass(e.target.value)}
                    placeholder="e.g. CIU2026! (Leave blank to generate random OTP per student)"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                  <span className="text-[10px] text-slate-500 font-medium mt-1 block">
                    🔒 All onboarded students are flagged to set a new password on first login. Default tuition clearance is set to 0.0%. Duplicates are safely skipped.
                  </span>
                </div>

                {/* Onboarding Summary (if processed) */}
                {onboardingSummary && (
                  <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <div className="flex items-center space-x-2">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 text-emerald-800">
                        ✅ {onboardingSummary.created_count} Students Created
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-100 text-amber-800">
                        ⚠️ {onboardingSummary.skipped_count} Skipped / Duplicates
                      </span>
                      <span className="text-xs text-slate-500 font-bold">
                        (Total rows: {onboardingSummary.total_rows})
                      </span>
                    </div>

                    {onboardingSummary.skipped_students?.length > 0 && (
                      <div className="max-h-24 overflow-y-auto custom-scrollbar border border-amber-200 bg-amber-50/40 rounded-lg p-2 text-[11px] space-y-1">
                        <p className="font-bold text-amber-900">Skipped Entries / Duplicates:</p>
                        {onboardingSummary.skipped_students.slice(0, 10).map((sk, idx) => (
                          <p key={idx} className="text-slate-600">
                            • <strong className="text-slate-800">{sk.reg_number || sk.username}</strong>: {sk.reason}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={uploadingExcel || !excelFile}
                  className="w-full py-3 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-md transition-all disabled:opacity-50 flex items-center justify-center space-x-2"
                >
                  {uploadingExcel ? 'Processing Batch Import...' : '⚡ Onboard Students & Generate Passwords'}
                </button>
              </form>
            )}
          </div>

          {onboardingResults.length > 0 && (
            <div className="green-card rounded-2xl p-6 space-y-4 animate-slide-up">
              <div className="flex justify-between items-center border-b border-emerald-100 pb-3">
                <h4 className="text-sm font-bold text-slate-800">Generated Credentials Report ({onboardingResults.length} Students)</h4>
                <button
                  onClick={() => {
                    const csvContent = "data:text/csv;charset=utf-8," + 
                      ["Registration Number,Full Name,Email,Faculty,One Time Password"]
                        .concat(onboardingResults.map(s => `"${s.reg_number}","${s.full_name}","${s.email}","${s.faculty}","${s.one_time_password}"`))
                        .join("\n");
                    const encodedUri = encodeURI(csvContent);
                    const link = document.createElement("a");
                    link.setAttribute("href", encodedUri);
                    link.setAttribute("download", `Student_Credentials_${new Date().toISOString().slice(0,10)}.csv`);
                    document.body.appendChild(link);
                    link.click();
                  }}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                >
                  📥 Download Credentials CSV
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-96">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                      <th className="px-4 py-3">Reg No</th>
                      <th className="px-4 py-3">Student Name</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3 text-center">Faculty</th>
                      <th className="px-4 py-3 font-mono text-center">One-Time Password</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {onboardingResults.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50 transition-all">
                        <td className="px-4 py-2 font-mono font-bold text-brand-medium">{s.reg_number}</td>
                        <td className="px-4 py-2 font-bold text-slate-900">{s.full_name}</td>
                        <td className="px-4 py-2 text-slate-500">{s.email}</td>
                        <td className="px-4 py-2 text-center font-bold">{s.faculty}</td>
                        <td className="px-4 py-2 text-center">
                          <span className="px-2.5 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono font-bold text-xs inline-block">
                            {s.one_time_password}
                          </span>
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

      {/* TAB 4: LIVE EXAM PROCTORING MONITOR GRID */}
      {activeTab === 'proctoring_monitor' && (
        <div className="space-y-6">
          <div className="green-card p-5 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-850 text-base">🎥 Live Exam Candidate Proctoring Monitor</h3>
              <p className="text-slate-500 text-xs">Real-time candidate camera feeds and tab-switching surveillance for ongoing exams/tests.</p>
            </div>
            <div className="flex items-center space-x-2">
              <button
                onClick={fetchLiveProctorFeeds}
                className="px-3 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
              >
                {loadingProctorFeeds ? 'Refreshing...' : '🔄 Refresh Camera Feeds'}
              </button>
            </div>
          </div>

          {/* Proctoring Settings & Retention Policy */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl flex flex-col justify-between gap-3 bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200">
              <div className="space-y-0.5">
                <div className="flex items-center space-x-2">
                  <span className="text-sm">🛡️</span>
                  <h4 className="text-xs font-black uppercase text-amber-950">Security Policy: 3 Tab Switches Auto-Submission</h4>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${proctoringSetting.auto_submit_on_tab_switch !== false ? 'bg-amber-600 text-white' : 'bg-slate-300 text-slate-800'}`}>
                    {proctoringSetting.auto_submit_on_tab_switch !== false ? 'ACTIVE (Auto-Submit)' : 'OFF (Audit Only)'}
                  </span>
                </div>
                <p className="text-[11px] text-amber-900/90 leading-relaxed">
                  When enabled, candidates with 3 tab switches are automatically locked down and auto-submitted with audit logs.
                </p>
              </div>
              {(user?.role === 'admin' || user?.is_superuser) ? (
                <button
                  onClick={handleToggleAutoSubmit}
                  className={`self-start px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer ${
                    proctoringSetting.auto_submit_on_tab_switch !== false
                      ? 'bg-amber-700 hover:bg-amber-800 text-white'
                      : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                  }`}
                >
                  {proctoringSetting.auto_submit_on_tab_switch !== false ? 'Disable Auto-Submit' : 'Enable Auto-Submit'}
                </button>
              ) : (
                <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 self-start flex items-center gap-1">
                  🔒 System Admin Only
                </span>
              )}
            </div>

            <div className="p-4 rounded-2xl flex flex-col justify-between gap-3 bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200">
              <div className="space-y-0.5">
                <div className="flex items-center space-x-2">
                  <span className="text-sm">💾</span>
                  <h4 className="text-xs font-black uppercase text-blue-950">Surveillance Snapshot Retention Policy</h4>
                  <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-blue-600 text-white">
                    {proctoringSetting.snapshot_retention_days || 30} Days
                  </span>
                </div>
                <p className="text-[11px] text-blue-900/90 leading-relaxed">
                  Webcam surveillance frames are stored for audit and dispute resolution, then automatically deleted after the configured window.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(user?.role === 'admin' || user?.is_superuser) ? (
                  <>
                    <div className="flex items-center space-x-1.5 bg-white px-2 py-1 rounded-xl border border-blue-200 text-xs">
                      <span className="text-[11px] font-bold text-slate-600">Keep:</span>
                      <input
                        type="number"
                        min="1"
                        max="365"
                        value={retentionDaysInput}
                        onChange={(e) => setRetentionDaysInput(e.target.value)}
                        className="w-14 px-1 py-0.5 border border-slate-300 rounded font-bold text-center text-xs"
                      />
                      <span className="text-[11px] font-bold text-slate-600">days</span>
                      <button
                        type="button"
                        onClick={handleUpdateRetentionDays}
                        className="px-2.5 py-1 bg-brand-light hover:bg-brand-medium text-white text-[10.5px] font-bold rounded-lg cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleDeleteExpiredSnapshots}
                      className="px-3 py-1.5 bg-red-100 hover:bg-red-200 text-red-800 text-xs font-bold rounded-xl transition cursor-pointer border border-red-200"
                    >
                      🧹 Auto-Prune Expired
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 flex items-center gap-1">
                    🔒 System Admin Only
                  </span>
                )}
              </div>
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
                🎥 Live Proctoring Feeds ({liveProctorFeeds.length})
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
                ? 'Inspect individual snapshots stored in the database, view/adjust prune dates, or pin evidence.'
                : 'Active candidate webcam streams from the last 30 minutes.'}
            </span>
          </div>

          {proctorSubView === 'archive' && (
            <ProctoringSnapshotArchive
              faculties={faculties}
              defaultType="ALL"
              userRole={user?.role}
              isSuperuser={Boolean(user?.is_superuser)}
            />
          )}

          {/* Proctoring Assessment Filters & Search Toolbar */}
          {proctorSubView === 'live' && (
          <div className="space-y-3 bg-white p-3.5 rounded-2xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-700">Assessment:</span>
                <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setProctorCategoryFilter('ALL');
                      fetchLiveProctorFeeds('ALL', proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${proctorCategoryFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    All Feeds
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProctorCategoryFilter('EXAM');
                      fetchLiveProctorFeeds('EXAM', proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${proctorCategoryFilter === 'EXAM' ? 'bg-purple-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    📝 Exams Only
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProctorCategoryFilter('TEST');
                      fetchLiveProctorFeeds('TEST', proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${proctorCategoryFilter === 'TEST' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    🧪 Tests Only
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Search candidate name, reg, unit..."
                  value={proctorFeedSearch}
                  onChange={(e) => setProctorFeedSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter);
                  }}
                  className="bg-slate-50 border border-slate-200 text-slate-800 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-light w-56"
                />
                <button
                  type="button"
                  onClick={() => fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, proctorUnitFilter)}
                  className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold rounded-xl transition cursor-pointer"
                >
                  {loadingProctorFeeds ? '🔄 Loading...' : '🔄 Refresh'}
                </button>
              </div>
            </div>

            {/* Sub-Filters: Faculty, Course, Course Unit */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
              <span className="font-bold text-slate-500 uppercase text-[10px]">Filter Scope:</span>
              <div className="flex items-center space-x-1">
                <span className="text-slate-500 text-[11px] font-medium">Faculty:</span>
                <select
                  value={proctorFacultyFilter}
                  onChange={(e) => {
                    const fVal = e.target.value;
                    setProctorFacultyFilter(fVal);
                    fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, fVal, proctorCourseFilter, proctorUnitFilter);
                  }}
                  className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                >
                  <option value="ALL">All Faculties</option>
                  {faculties.map(f => (
                    <option key={f.id} value={f.code || f.name}>{f.name} ({f.code})</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center space-x-1">
                <span className="text-slate-500 text-[11px] font-medium">Course:</span>
                <select
                  value={proctorCourseFilter}
                  onChange={(e) => {
                    const cVal = e.target.value;
                    setProctorCourseFilter(cVal);
                    fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, cVal, proctorUnitFilter);
                  }}
                  className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                >
                  <option value="ALL">All Courses</option>
                  {courses
                    .filter(c => proctorFacultyFilter === 'ALL' || String(c.faculty) === String(proctorFacultyFilter) || c.faculty_code === proctorFacultyFilter)
                    .map(c => (
                      <option key={c.id} value={c.code || c.id}>[{c.code}] {c.name}</option>
                    ))}
                </select>
              </div>

              <div className="flex items-center space-x-1">
                <span className="text-slate-500 text-[11px] font-medium">Unit:</span>
                <select
                  value={proctorUnitFilter}
                  onChange={(e) => {
                    const uVal = e.target.value;
                    setProctorUnitFilter(uVal);
                    fetchLiveProctorFeeds(proctorCategoryFilter, proctorFeedSearch, proctorFacultyFilter, proctorCourseFilter, uVal);
                  }}
                  className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                >
                  <option value="ALL">All Course Units</option>
                  {courseUnits
                    .filter(u => {
                      if (proctorCourseFilter !== 'ALL' && String(u.course) !== String(proctorCourseFilter) && u.course_code !== proctorCourseFilter) return false;
                      if (proctorFacultyFilter !== 'ALL' && u.faculty_code !== proctorFacultyFilter && String(u.faculty_id) !== String(proctorFacultyFilter)) return false;
                      return true;
                    })
                    .map(u => (
                      <option key={u.id} value={u.code || u.id}>[{u.code}] {u.name}</option>
                    ))}
                </select>
              </div>

              {(proctorCategoryFilter !== 'ALL' || proctorFacultyFilter !== 'ALL' || proctorCourseFilter !== 'ALL' || proctorUnitFilter !== 'ALL' || proctorFeedSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setProctorCategoryFilter('ALL');
                    setProctorFeedSearch('');
                    setProctorFacultyFilter('ALL');
                    setProctorCourseFilter('ALL');
                    setProctorUnitFilter('ALL');
                    fetchLiveProctorFeeds('ALL', '', 'ALL', 'ALL', 'ALL');
                  }}
                  className="px-2 py-0.5 text-red-600 bg-red-50 hover:bg-red-100 rounded-lg text-[10px] font-bold border border-red-200 cursor-pointer"
                >
                  ✕ Reset All
                </button>
              )}
            </div>
            {/* Export & Download Proctoring Screenshots & Logs by Exam, Faculty & Dates */}
            <div className="pt-2 border-t border-slate-100">
              <ProctoringExportBar faculties={faculties} defaultType="ALL" />
            </div>
          </div>
          )}

          {proctorSubView === 'live' && (liveProctorFeeds.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {liveProctorFeeds.map((feed) => (
                <div key={feed.id} className="green-card rounded-2xl p-4 space-y-3 border border-slate-200 shadow-sm">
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

                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">{feed.student_name}</h4>
                      <p className="text-[10px] font-mono text-brand-medium font-bold">{feed.student_reg_number}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${feed.tab_switches_count >= 3 ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`}>
                      Tab Switches: {feed.tab_switches_count}
                    </span>
                  </div>

                  {/* Assessment & Course Unit Categorization */}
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

                  <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      onClick={() => handleOpenCandidateSnapshots(feed)}
                      className="py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-bold rounded-lg border border-blue-200 transition-all cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <span>📸 Snapshots</span>
                    </button>
                    <button
                      onClick={() => handlePurgeCandidateSnapshots(feed)}
                      className="py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-bold rounded-lg border border-rose-200 transition-all cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <span>🗑️ Purge</span>
                    </button>
                    <button
                      onClick={() => handleOpenProctorModal(feed.student, 'warning')}
                      className="py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[10px] font-bold rounded-lg border border-amber-200 transition-all cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <span>⚠️ Warn</span>
                    </button>
                    <button
                      onClick={() => handleOpenProctorModal(feed.student, 'terminate')}
                      className="py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold rounded-lg border border-red-200 transition-all cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <span>🛑 Terminate</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-12 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs font-semibold">
              No active candidates taking exams with camera feeds currently streaming.
            </div>
          ))}
        </div>
      )}

      {/* TAB 5: CLEARED STUDENTS */}
      {activeTab === 'ciu_cleared' && (
        <div className="space-y-6">
          {/* Institutional Tuition Clearance Requirement Gates Panel */}
          <div className="bg-white border-2 border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 pb-3">
              <div>
                <h4 className="font-extrabold text-slate-850 text-sm flex items-center gap-2">
                  <span>🏛️ Institutional Tuition Clearance Gate Requirements</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                    System Admin Switches
                  </span>
                </h4>
                <p className="text-slate-500 text-xs mt-0.5">
                  Institutional policy controls governing whether students must satisfy 50% tuition clearance for continuous assessment tests and 100% tuition clearance for final examinations. When turned OFF, all enrolled students can access assessments without fee blocks.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 50% Test Gate Card */}
              <div className={`p-4 rounded-2xl border-2 transition-all ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-emerald-50/50 border-emerald-300' : 'bg-amber-50/50 border-amber-300'}`}>
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">{clearanceGateSetting.is_test_50_gate_enabled !== false ? '🟢' : '🟡'}</span>
                      <h5 className="font-bold text-slate-900 text-xs">50% Tuition Gate (Tests & Quizzes)</h5>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {clearanceGateSetting.is_test_50_gate_enabled !== false
                        ? 'Enforced: Students must satisfy at least 50% tuition fee clearance (via CIU TESTS API, Accounts Temporary Clearance, or manual record) to access continuous assessment tests.'
                        : 'Bypassed (OFF): All enrolled students are permitted to attempt quizzes and continuous assessment tests without tuition fee clearance requirements.'}
                    </p>
                  </div>
                  {(user?.role === 'admin' || user?.is_superuser) ? (
                    <button
                      type="button"
                      onClick={handleToggle50TestGate}
                      disabled={togglingGate}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer shrink-0 ${clearanceGateSetting.is_test_50_gate_enabled !== false ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                    >
                      {clearanceGateSetting.is_test_50_gate_enabled !== false ? 'Switch OFF' : 'Switch ON'}
                    </button>
                  ) : (
                    <span className="px-2 py-1 bg-slate-100 text-slate-500 text-[10px] font-bold rounded-lg border border-slate-200 shrink-0" title="Only System Administrators can toggle tuition clearance gates">
                      🔒 Admin Controlled
                    </span>
                  )}
                </div>
              </div>

              {/* 100% Exam Gate Card */}
              <div className={`p-4 rounded-2xl border-2 transition-all ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-emerald-50/50 border-emerald-300' : 'bg-amber-50/50 border-amber-300'}`}>
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">{clearanceGateSetting.is_exam_100_gate_enabled !== false ? '🟢' : '🟡'}</span>
                      <h5 className="font-bold text-slate-900 text-xs">100% Tuition Gate (Final Examinations)</h5>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {clearanceGateSetting.is_exam_100_gate_enabled !== false
                        ? 'Enforced: Students must satisfy 100% full tuition fee clearance (via CIU EXAMS API, Accounts Temporary Clearance, or manual record) to sit for final examinations.'
                        : 'Bypassed (OFF): All enrolled students are permitted to attempt final examinations without tuition fee clearance requirements.'}
                    </p>
                  </div>
                  {(user?.role === 'admin' || user?.is_superuser) ? (
                    <button
                      type="button"
                      onClick={handleToggle100ExamGate}
                      disabled={togglingGate}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer shrink-0 ${clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                    >
                      {clearanceGateSetting.is_exam_100_gate_enabled !== false ? 'Switch OFF' : 'Switch ON'}
                    </button>
                  ) : (
                    <span className="px-2 py-1 bg-slate-100 text-slate-500 text-[10px] font-bold rounded-lg border border-slate-200 shrink-0" title="Only System Administrators can toggle tuition clearance gates">
                      🔒 Admin Controlled
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="green-card p-5 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h3 className="font-bold text-slate-850 text-base flex items-center space-x-2">
                  <span>Faculty Cleared Students Directory</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 text-cyan-800 border border-cyan-300">
                    Dual Gate CIU API
                  </span>
                </h3>
                <p className="text-slate-500 text-xs">Students organized by Faculties with live external API tuition clearance validation.</p>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => handleSyncCIUClearance('2026/2027', selectedClearanceSem)}
                  disabled={submitting}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  title={`Synchronize live CIU API records for 2026/2027 (${selectedClearanceSem === 'both' ? 'Semesters 1 & 2' : `Semester ${selectedClearanceSem}`})`}
                >
                  <span>⚡ Sync CIU API (2026/2027 • {selectedClearanceSem === 'both' ? 'Both Sem 1 & 2' : `Sem ${selectedClearanceSem}`})</span>
                </button>
                <button
                  onClick={() => fetchClearedFacultyData(selectedExamType, '2026/2027', selectedClearanceSem, selectedFacultyClearanceLevel)}
                  disabled={loadingCleared}
                  className="px-3.5 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span>{loadingCleared ? 'Refreshing...' : '🔄 Refresh Feed'}</span>
                </button>
              </div>
            </div>

            {/* Segmented Exam Type / Stream Filter & Semester / Academic Year Filtering */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-emerald-100">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center space-x-1 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExamType('ALL');
                      fetchClearedFacultyData('ALL', '2026/2027', selectedClearanceSem, selectedFacultyClearanceLevel);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      selectedExamType === 'ALL'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🌐 Combined
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExamType('EXAMS');
                      fetchClearedFacultyData('EXAMS', '2026/2027', selectedClearanceSem, selectedFacultyClearanceLevel);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      selectedExamType === 'EXAMS'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🎓 EXAMS API (100%)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExamType('TESTS');
                      fetchClearedFacultyData('TESTS', '2026/2027', selectedClearanceSem, selectedFacultyClearanceLevel);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      selectedExamType === 'TESTS'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    📝 TESTS API (50%)
                  </button>
                </div>

                {/* Academic Year Filter (Strictly Locked to Current Year 2026/2027) */}
                <div className="flex items-center space-x-1.5 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl">
                  <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-wide">Year:</span>
                  <span className="text-xs font-bold text-emerald-950">2026/2027 (Current)</span>
                </div>

                {/* Semester Filter (Sem 1, Sem 2, or Both Semesters) */}
                <div className="flex items-center space-x-1 bg-slate-50 border border-slate-200 px-2 py-1 rounded-xl">
                  <span className="text-[10px] font-bold text-slate-500 uppercase">Semester:</span>
                  <select
                    value={selectedClearanceSem}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedClearanceSem(val);
                      fetchClearedFacultyData(selectedExamType, '2026/2027', val, selectedFacultyClearanceLevel);
                    }}
                    className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
                  >
                    <option value="1">Semester 1</option>
                    <option value="2">Semester 2</option>
                    <option value="both">Both Semesters (1 & 2)</option>
                  </select>
                </div>

                {/* Clearance Level Filter (0%, 50%, 100%) */}
                <div className="flex items-center space-x-1 bg-slate-50 border border-slate-200 px-2 py-1 rounded-xl">
                  <span className="text-[10px] font-bold text-slate-500 uppercase">Level:</span>
                  <select
                    value={selectedFacultyClearanceLevel}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedFacultyClearanceLevel(val);
                      fetchClearedFacultyData(selectedExamType, selectedClearanceAcad, selectedClearanceSem, val);
                    }}
                    className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none"
                  >
                    <option value="ALL">All Levels</option>
                    <option value="100">100% Cleared (Exams & Tests)</option>
                    <option value="50">50% Cleared (Tests Only)</option>
                    <option value="0">0% Barred (Uncleared)</option>
                  </select>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 font-medium">
                Live Query: <span className="font-bold text-slate-800">{selectedClearanceAcad} • Semester {selectedClearanceSem}</span> ({selectedExamType === 'ALL' ? 'EXAMS & TESTS' : selectedExamType})
              </div>
            </div>

            <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-blue-900 text-xs flex items-start space-x-2.5">
              <span className="text-base">ℹ️</span>
              <div className="space-y-0.5">
                <span className="font-bold block">CIU Dual Clearance Policy:</span>
                <span className="text-slate-600">
                  Continuous Assessment Tests consume the <strong>TESTS API</strong> stream (<code className="bg-blue-100/70 px-1 py-0.5 rounded text-[10px]">examtype=TESTS&acad={selectedClearanceAcad}&sem={selectedClearanceSem}</code>) allowing students with &ge; 50% tuition clearance to sit for tests. Final Exams strictly consume the <strong>EXAMS API</strong> stream (<code className="bg-blue-100/70 px-1 py-0.5 rounded text-[10px]">examtype=EXAMS&acad={selectedClearanceAcad}&sem={selectedClearanceSem}</code>) requiring 100% tuition clearance or an active accounts override.
                </span>
              </div>
            </div>
          </div>

          {loadingCleared ? (
            <div className="flex items-center justify-center py-10">
              <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
            </div>
          ) : (
            <>
              {clearedFacultyData?.faculties && Object.keys(clearedFacultyData.faculties).length > 0 ? (
                Object.entries(clearedFacultyData.faculties).map(([facName, facData]) => (
                  <div key={facName} className="green-card rounded-2xl p-6 space-y-4">
                    <div className="flex justify-between items-center border-b border-emerald-100 pb-3">
                      <div className="flex items-center space-x-2">
                        <span className="px-2.5 py-1 bg-brand-light/10 text-brand-dark border border-brand-light/20 text-xs font-black rounded uppercase">
                          {facData.code}
                        </span>
                        <h4 className="font-bold text-slate-850 text-sm">{facName}</h4>
                      </div>
                      <span className="text-xs font-bold text-slate-500">Students: {facData.students?.length || 0}</span>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                            <th className="px-4 py-3">Student Name</th>
                            <th className="px-4 py-3">Registration Number</th>
                            <th className="px-4 py-3 text-center">Clearance Level</th>
                            <th className="px-4 py-3 text-center">Exam Gate (100%)</th>
                            <th className="px-4 py-3 text-center">Test Gate (50%)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {facData.students?.map((st) => (
                            <tr key={st.id} className="hover:bg-slate-50 transition-all">
                              <td className="px-4 py-3 font-bold text-slate-850">{st.full_name} ({st.username})</td>
                              <td className="px-4 py-3 font-mono font-bold text-brand-medium">{st.reg_number}</td>
                              <td className="px-4 py-3 text-center">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${st.clearance_level === 100 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : st.clearance_level === 50 ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-red-50 text-red-800 border-red-300'}`}>
                                  {st.clearance_level === 100 ? '🎓 100% Cleared' : st.clearance_level === 50 ? '📝 50% Cleared' : '🚫 0% Barred'}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-center">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${st.is_exam_cleared ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                  {st.is_exam_cleared ? 'CLEARED' : 'BARRED'}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-center">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${st.is_test_cleared ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                                  {st.is_test_cleared ? 'CLEARED' : 'BARRED'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs font-semibold">
                  No faculty cleared student records found.
                </div>
              )}

              {clearedFacultyData && (
                <div className="green-card rounded-2xl p-6 space-y-4 border border-cyan-200">
                  <div className="flex justify-between items-center border-b border-cyan-100 pb-3">
                    <div>
                      <h4 className="font-bold text-slate-850 text-sm">⚡ External CIU API Live Payload Records</h4>
                      <p className="text-[11px] text-slate-500">Live records retrieved directly from https://eadmin.ciu.ac.ug/API/ClearedStudentsAPI.aspx</p>
                    </div>
                    <span className="text-xs font-bold text-cyan-800 bg-cyan-50 px-2.5 py-1 rounded-xl border border-cyan-200">
                      Total Live Records: {clearedFacultyData.all_payload_records?.length || 0}
                    </span>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-80">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                          <th className="px-4 py-3">Registration No</th>
                          <th className="px-4 py-3">Student Name</th>
                          <th className="px-4 py-3">Program</th>
                          <th className="px-4 py-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {(clearedFacultyData.all_payload_records || []).map((rec) => (
                          <tr key={rec.id} className="hover:bg-slate-50 transition-all">
                            <td className="px-4 py-2 font-mono font-bold text-brand-medium">{rec.reg_number}</td>
                            <td className="px-4 py-2 font-bold text-slate-900">{rec.student_name}</td>
                            <td className="px-4 py-2 text-slate-600">{rec.program}</td>
                            <td className="px-4 py-2 text-center">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                {rec.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 6: INVITATIONS (WITH DELETE INVITATION ACTION, FILTERING & PAGINATION) */}
      {activeTab === 'invites' && (() => {
        const filteredInvites = (invitations || []).filter(inv => {
          const q = inviteSearch.toLowerCase().trim();
          const matchesSearch = !q || (inv.email && inv.email.toLowerCase().includes(q));
          const matchesRole = inviteRoleFilter === 'ALL' || inv.role === inviteRoleFilter;
          const matchesStatus = inviteStatusFilter === 'ALL' || 
            (inviteStatusFilter === 'ACTIVE' && !inv.is_used) ||
            (inviteStatusFilter === 'REDEEMED' && inv.is_used);
          return matchesSearch && matchesRole && matchesStatus;
        });
        const totalInvitePages = Math.max(1, Math.ceil(filteredInvites.length / invitePageSize));
        const safeInvitePage = Math.min(Math.max(1, invitePage), totalInvitePages);
        const paginatedInvites = filteredInvites.slice((safeInvitePage - 1) * invitePageSize, safeInvitePage * invitePageSize);

        return (
          <div className="space-y-6">
            {/* Generate & Dispatch User Invitation Card */}
            <div className="bg-white rounded-2xl p-6 border-2 border-slate-200 shadow-xs space-y-4 animate-fade-in">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                    <span>✉️ Generate &amp; Dispatch User Invitation</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                      Automated Registration Token
                    </span>
                  </h3>
                  <p className="text-slate-500 text-xs mt-0.5">
                    Generate an official registration invitation token and automated invite link for prospective students, lecturers, deans, or administrators.
                  </p>
                </div>
              </div>

              <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs items-end">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Invitee Email Address</label>
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="e.g. colleague@ciu.ac.ug"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:ring-1 focus:ring-brand-light"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Assigned Role</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white"
                  >
                    <option value="student">Student</option>
                    <option value="lecturer">Lecturer</option>
                    <option value="faculty_admin">Faculty Secretary</option>
                    <option value="registrar">Academic Registrar</option>
                    <option value="dean">School Dean</option>
                    <option value="dvc">Chancellor (DVC)</option>
                    <option value="vc">Vice-Chancellor (VC)</option>
                    <option value="platform_coordinator">Platform Coordinator</option>
                    <option value="admin">System Admin</option>
                  </select>
                </div>

                <div>
                  <button
                    type="submit"
                    disabled={submitting || !inviteEmail.trim()}
                    className="w-full py-2 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-xs transition-all disabled:opacity-50 cursor-pointer flex items-center justify-center space-x-1"
                  >
                    <span>{submitting ? 'Generating...' : '➕ Send Invite'}</span>
                  </button>
                </div>
              </form>
            </div>

            <div className="green-card rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-850 uppercase tracking-wider flex items-center space-x-2">
                    <span>Dispatched User Invitations</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-light/10 text-brand-dark">
                      {filteredInvites.length} of {invitations.length}
                    </span>
                  </h3>
                  <p className="text-slate-500 text-xs">Manage sent invitations, filter active registration tokens, or revoke pending invites.</p>
                </div>

                <button
                  type="button"
                  onClick={loadInvitations}
                  disabled={loadingInvites}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all self-start sm:self-auto flex items-center space-x-1"
                >
                  <span>{loadingInvites ? '🔄 Refreshing...' : '🔄 Refresh Invites'}</span>
                </button>
              </div>

            {/* Filters Toolbar */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Search Email</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search invitee email..."
                    value={inviteSearch}
                    onChange={(e) => { setInviteSearch(e.target.value); setInvitePage(1); }}
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:ring-1 focus:ring-brand-light"
                  />
                  <span className="absolute left-2.5 top-2 text-slate-400 text-xs">🔍</span>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Filter Assigned Role</label>
                <select
                  value={inviteRoleFilter}
                  onChange={(e) => { setInviteRoleFilter(e.target.value); setInvitePage(1); }}
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="ALL">All Roles</option>
                  <option value="student">Student</option>
                  <option value="lecturer">Lecturer</option>
                  <option value="dean">Dean</option>
                  <option value="secretary">Secretary</option>
                  <option value="registrar">Registrar</option>
                  <option value="bursar">Bursar</option>
                  <option value="finance">Finance</option>
                  <option value="system_admin">System Admin</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Filter Status</label>
                <select
                  value={inviteStatusFilter}
                  onChange={(e) => { setInviteStatusFilter(e.target.value); setInvitePage(1); }}
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:ring-1 focus:ring-brand-light"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="ACTIVE">Active Token (Unused)</option>
                  <option value="REDEEMED">Redeemed</option>
                </select>
              </div>
            </div>

            {loadingInvites ? (
              <TableSkeleton rows={6} cols={5} />
            ) : filteredInvites.length === 0 ? (
              <div className="bg-slate-50/60 rounded-xl p-8 border border-dashed border-slate-200 text-center space-y-1">
                <span className="text-2xl block">✉️</span>
                <p className="text-slate-700 font-bold text-xs">No invitations found</p>
                <p className="text-slate-400 text-[11px]">
                  {invitations.length === 0 ? 'No invitations have been dispatched yet.' : 'No invitations match your current search and filter criteria.'}
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
                        <th className="px-4 py-3">Invitee Email</th>
                        <th className="px-4 py-3">Assigned Role</th>
                        <th className="px-4 py-3 text-center">Status</th>
                        <th className="px-4 py-3">Created At</th>
                        <th className="px-4 py-3 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {paginatedInvites.map((inv) => (
                        <tr key={inv.id} className="hover:bg-slate-50 transition-all">
                          <td className="px-4 py-3 font-bold text-slate-900">{inv.email}</td>
                          <td className="px-4 py-3 uppercase text-[10px] font-bold text-slate-600">{inv.role}</td>
                          <td className="px-4 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${inv.is_used ? 'bg-slate-100 text-slate-500 border-slate-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`}>
                              {inv.is_used ? 'REDEEMED' : 'ACTIVE TOKEN'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-500">{new Date(inv.created_at).toLocaleString()}</td>
                          <td className="px-4 py-3 text-center">
                            <div className="inline-flex items-center justify-center gap-1.5 flex-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  const link = `${window.location.origin}/register?token=${inv.id}`;
                                  navigator.clipboard?.writeText(link);
                                  setSuccessMsg(`Copied registration invitation link for ${inv.email} to clipboard!`);
                                }}
                                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-w-[85px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded-xl border border-emerald-200 transition-all cursor-pointer shadow-2xs"
                                title="Copy registration link with token to clipboard"
                              >
                                <span>📋 Copy Link</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteInvite(inv.id)}
                                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-w-[85px] bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold rounded-xl border border-red-200 transition-all cursor-pointer shadow-2xs"
                                title="Revoke / delete invitation token"
                              >
                                <span>🗑️ Revoke</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Controls */}
                {totalInvitePages > 1 && (
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-600">
                    <span>
                      Page <strong className="text-slate-800">{safeInvitePage}</strong> of {totalInvitePages} ({filteredInvites.length} total)
                    </span>
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={() => setInvitePage(p => Math.max(1, p - 1))}
                        disabled={safeInvitePage <= 1}
                        className="px-3 py-1 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 rounded-lg font-bold transition-all cursor-pointer disabled:cursor-not-allowed"
                      >
                        ◀ Previous
                      </button>
                      <button
                        type="button"
                        onClick={() => setInvitePage(p => Math.min(totalInvitePages, p + 1))}
                        disabled={safeInvitePage >= totalInvitePages}
                        className="px-3 py-1 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 rounded-lg font-bold transition-all cursor-pointer disabled:cursor-not-allowed"
                      >
                        Next ▶
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      );
      })()}

      {/* TAB 7: AUDIT LOGS */}
      {activeTab === 'logs' && (
        <div className="green-card rounded-2xl p-6 space-y-4 animate-fade-in shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-base">🛡️</span>
                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Security & System Audit Trail</h3>
                {logTotalCount > 0 && (
                  <span className="px-2 py-0.5 bg-brand-light/10 text-brand-dark text-[11px] font-extrabold rounded-full">
                    {logTotalCount.toLocaleString()} events
                  </span>
                )}
              </div>
              <p className="text-slate-500 text-xs mt-0.5">Real-time audit records of logins, test starts, clearances, submissions, and proctor events.</p>
            </div>
            <div className="flex items-center space-x-2.5">
              <button
                type="button"
                onClick={() => loadSystemLogs(logCurrentPage, logPageSize, logLevelFilter, logSearch)}
                disabled={loadingLogs}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                title="Refresh audit log stream"
              >
                <span className={loadingLogs ? 'animate-spin inline-block' : ''}>🔄</span>
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={downloadAuditLogsCSV}
                className="px-3.5 py-1.5 bg-brand-light hover:bg-brand-medium text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center space-x-1.5 cursor-pointer"
              >
                <span>📥</span>
                <span>Export Audit CSV</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="🔍 Search audit trail by action, user, or details..."
                value={logSearch}
                onChange={(e) => {
                  setLogSearch(e.target.value);
                  setLogCurrentPage(1);
                }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:ring-1 focus:ring-brand-light"
              />
              {logSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setLogSearch('');
                    setLogCurrentPage(1);
                    loadSystemLogs(1, logPageSize, logLevelFilter, '');
                  }}
                  className="absolute right-2.5 top-2.5 text-xs text-slate-400 hover:text-slate-600 font-bold"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center space-x-2.5">
              <select
                value={logLevelFilter}
                onChange={(e) => {
                  const newLevel = e.target.value;
                  setLogLevelFilter(newLevel);
                  setLogCurrentPage(1);
                  loadSystemLogs(1, logPageSize, newLevel, logSearch);
                }}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:bg-white"
              >
                <option value="ALL">All Event Levels</option>
                <option value="AUDIT">🛡️ AUDIT</option>
                <option value="INFO">ℹ️ INFO</option>
                <option value="WARNING">⚠️ WARNING</option>
                <option value="ERROR">❌ ERROR</option>
              </select>

              <select
                value={logPageSize}
                onChange={(e) => {
                  const newSize = parseInt(e.target.value);
                  setLogPageSize(newSize);
                  setLogCurrentPage(1);
                  loadSystemLogs(1, newSize, logLevelFilter, logSearch);
                }}
                className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:bg-white"
                title="Events per page"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={200}>200 / page</option>
              </select>
            </div>
          </div>

          {loadingLogs ? (
            <TableSkeleton rows={8} cols={5} />
          ) : systemLogs.length === 0 ? (
            <div className="text-center py-12 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <span className="text-3xl block mb-2">🛡️</span>
              <p className="text-sm font-bold text-slate-700">No audit trail records found</p>
              <p className="text-xs text-slate-400 mt-1">Try broadening your search term or selecting &quot;All Event Levels&quot;.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
                <table className="w-full text-left text-xs border-collapse bg-white">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold text-[10.5px]">
                      <th className="px-4 py-3">Timestamp (EAT)</th>
                      <th className="px-4 py-3">Level</th>
                      <th className="px-4 py-3">User &amp; Role</th>
                      <th className="px-4 py-3">IP Address</th>
                      <th className="px-4 py-3">Action Event</th>
                      <th className="px-4 py-3">Audit Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {systemLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                          {log.timestamp_eat || (log.timestamp ? new Date(log.timestamp).toLocaleString('en-GB', { timeZone: 'Africa/Kampala', hour12: false }) + ' EAT' : '—')}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase border ${
                            log.level === 'AUDIT'
                              ? 'bg-cyan-50 text-cyan-800 border-cyan-200'
                              : log.level === 'WARNING'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : log.level === 'ERROR'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}>
                            {log.level}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-bold text-slate-900 block">{log.username || 'System'}</span>
                          {log.user_role && (
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">{log.user_role}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {log.ip_address || '—'}
                        </td>
                        <td className="px-4 py-3 font-bold text-brand-medium">
                          {log.action}
                        </td>
                        <td className="px-4 py-3 text-slate-600 text-[11px] max-w-md break-words">
                          {log.details || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Server-Side Pagination Bar */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-2 pt-2 text-xs">
                <p className="text-slate-500 text-[11.5px] font-medium">
                  Showing <span className="font-bold text-slate-800">{((logCurrentPage - 1) * logPageSize) + 1}</span> to{' '}
                  <span className="font-bold text-slate-800">{Math.min(logCurrentPage * logPageSize, logTotalCount)}</span> of{' '}
                  <span className="font-bold text-slate-800">{logTotalCount.toLocaleString()}</span> audit events
                </p>

                <div className="flex items-center space-x-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const nextP = 1;
                      setLogCurrentPage(nextP);
                      loadSystemLogs(nextP, logPageSize, logLevelFilter, logSearch);
                    }}
                    disabled={logCurrentPage <= 1 || loadingLogs}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-xs"
                    title="First page"
                  >
                    « First
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextP = Math.max(1, logCurrentPage - 1);
                      setLogCurrentPage(nextP);
                      loadSystemLogs(nextP, logPageSize, logLevelFilter, logSearch);
                    }}
                    disabled={logCurrentPage <= 1 || loadingLogs}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-xs"
                    title="Previous page"
                  >
                    ‹ Prev
                  </button>

                  <span className="px-3 py-1.5 bg-brand-light text-white font-extrabold rounded-lg text-xs shadow-2xs">
                    Page {logCurrentPage} of {logTotalPages}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      const nextP = Math.min(logTotalPages, logCurrentPage + 1);
                      setLogCurrentPage(nextP);
                      loadSystemLogs(nextP, logPageSize, logLevelFilter, logSearch);
                    }}
                    disabled={logCurrentPage >= logTotalPages || loadingLogs}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-xs"
                    title="Next page"
                  >
                    Next ›
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextP = logTotalPages;
                      setLogCurrentPage(nextP);
                      loadSystemLogs(nextP, logPageSize, logLevelFilter, logSearch);
                    }}
                    disabled={logCurrentPage >= logTotalPages || loadingLogs}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-xs"
                    title="Last page"
                  >
                    Last »
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 8: SYSTEM UPDATE NOTICE & PRE-LOGIN BROADCAST CONTROL */}
      {activeTab === 'system_notice' && (
        <div className="space-y-6 animate-fade-in">
          {/* Header Card */}
          <div className="bg-gradient-to-r from-slate-900 via-brand-dark to-slate-900 rounded-2xl p-6 text-white shadow-xl flex flex-wrap items-center justify-between gap-4 border border-white/10">
            <div>
              <div className="flex items-center space-x-2 mb-1">
                <span className="text-xl">📢</span>
                <h3 className="text-lg font-bold">System Update & Maintenance Broadcast</h3>
              </div>
              <p className="text-white/70 text-xs max-w-2xl leading-relaxed">
                Configure and trigger global announcement banners displayed to students and staff across all login pages before sign-in. Use during platform upgrades, server restarts, or scheduled maintenance windows.
              </p>
            </div>
            <div className="flex items-center space-x-3">
              <span className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center space-x-2 ${
                noticeActive
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 animate-pulse'
                  : 'bg-white/10 text-white/60 border-white/10'
              }`}>
                <span className={`h-2 w-2 rounded-full ${noticeActive ? 'bg-amber-400' : 'bg-slate-400'}`}></span>
                <span>{noticeActive ? 'BROADCAST ACTIVE' : 'INACTIVE / NORMAL'}</span>
              </span>
            </div>
          </div>

          {/* Success / Error alerts */}
          {noticeSuccessMsg && (
            <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-2xl text-emerald-800 text-xs font-semibold animate-fade-in flex items-center justify-between">
              <span>{noticeSuccessMsg}</span>
              <button onClick={() => setNoticeSuccessMsg('')} className="text-emerald-700 font-bold ml-2 cursor-pointer">✕</button>
            </div>
          )}
          {noticeErrorMsg && (
            <div className="p-4 bg-red-50 border border-red-300 rounded-2xl text-red-800 text-xs font-semibold animate-fade-in flex items-center justify-between">
              <span>{noticeErrorMsg}</span>
              <button onClick={() => setNoticeErrorMsg('')} className="text-red-700 font-bold ml-2 cursor-pointer">✕</button>
            </div>
          )}

          {/* Two-Column Grid: Form & Live Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            
            {/* Configuration Form (7 cols) */}
            <div className="lg:col-span-7 bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h4 className="text-sm font-bold text-slate-800 uppercase tracking-wider">
                  🛠️ Notice Parameters & Broadcast State
                </h4>
              </div>

              {/* Broadcast Toggle Switch */}
              <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-xl">
                <div>
                  <label className="text-xs font-bold text-slate-900 block">
                    Broadcast Notice to Users Before Login
                  </label>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    When active, this banner is displayed immediately at the top of Student, Staff, and Registration login portals.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNoticeActive(!noticeActive)}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    noticeActive ? 'bg-amber-500' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      noticeActive ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Maintenance Lockout Toggle Switch */}
              <div className="flex items-center justify-between p-4 bg-rose-50/70 border border-rose-200/80 rounded-xl">
                <div>
                  <label className="text-xs font-bold text-rose-950 block flex items-center gap-1.5">
                    <span>🛑 Restrict Logins During Maintenance</span>
                    <span className="text-[10px] bg-rose-200 text-rose-800 px-1.5 py-0.2 rounded font-extrabold uppercase">Critical</span>
                  </label>
                  <p className="text-[11px] text-rose-700/90 mt-0.5">
                    If enabled, prevents student and lecturer sign-ins while platform updates are applied. System Administrators and Platform Coordinators retain access.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNoticeBlocking(!noticeBlocking)}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    noticeBlocking ? 'bg-rose-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      noticeBlocking ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Notice Type Selector */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  Notice Severity & Category
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setNoticeType('warning')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all text-center cursor-pointer ${
                      noticeType === 'warning'
                        ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    ⚠️ Update / Maintenance
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoticeType('critical')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all text-center cursor-pointer ${
                      noticeType === 'critical'
                        ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    🚨 Critical Alert
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoticeType('info')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all text-center cursor-pointer ${
                      noticeType === 'info'
                        ? 'bg-sky-600 text-white border-sky-700 shadow-sm'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    ℹ️ Information
                  </button>
                </div>
              </div>

              {/* Notice Title */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Notice Heading / Title
                </label>
                <input
                  type="text"
                  value={noticeTitle}
                  onChange={(e) => setNoticeTitle(e.target.value)}
                  placeholder="e.g. System Update in Progress"
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-brand-light/30 transition-all"
                  required
                />
              </div>

              {/* Notice Message */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Message Body (Displayed prominently before login)
                </label>
                <textarea
                  rows={4}
                  value={noticeMessage}
                  onChange={(e) => setNoticeMessage(e.target.value)}
                  placeholder="Describe the update status or maintenance window..."
                  className="w-full p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-brand-light/30 transition-all leading-relaxed"
                  required
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Formatting tip: Line breaks are preserved in the user-facing alert card.
                </p>
              </div>

              {/* Quick Presets */}
              <div>
                <span className="block text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-2">
                  Quick Action Presets
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => applyNoticePreset('quick_update')}
                    className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer"
                  >
                    ⚡ Routine 15-Min Update
                  </button>
                  <button
                    type="button"
                    onClick={() => applyNoticePreset('db_maintenance')}
                    className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors cursor-pointer"
                  >
                    🛠️ Database Maintenance
                  </button>
                  <button
                    type="button"
                    onClick={() => applyNoticePreset('lockout')}
                    className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                  >
                    🛑 Full Maintenance Lockout
                  </button>
                  <button
                    type="button"
                    onClick={() => applyNoticePreset('off')}
                    className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    ⚪ Reset / Turn Off
                  </button>
                </div>
              </div>

              {/* Save / Broadcast Button */}
              <div className="pt-2">
                <button
                  type="button"
                  disabled={savingNotice}
                  onClick={() => handleSaveNotice()}
                  className="w-full py-3 px-6 bg-gradient-to-r from-brand-dark via-emerald-800 to-brand-dark text-white text-xs font-bold rounded-xl shadow-lg hover:shadow-xl hover:opacity-95 transition-all cursor-pointer flex items-center justify-center space-x-2"
                >
                  {savingNotice ? (
                    <>
                      <span className="animate-spin text-sm">⏳</span>
                      <span>Broadcasting Notice...</span>
                    </>
                  ) : (
                    <>
                      <span>📡</span>
                      <span>{noticeActive ? 'Save & Broadcast Notice to Portals' : 'Save Notice Settings (Currently Inactive)'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Live Visual Preview (5 cols) */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-slate-900 rounded-2xl p-6 text-white shadow-xl border border-slate-800 space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                    <span>Live User Preview</span>
                  </h4>
                  <span className="text-[10px] text-white/50 font-mono">Real-time simulation</span>
                </div>

                <p className="text-[11px] text-white/60 leading-relaxed">
                  This preview renders the notification banner exactly as students, staff, and applicants will see it above the login box:
                </p>

                {/* Simulated Login Box & Banner */}
                <div className="p-4 rounded-xl bg-slate-950/80 border border-white/10 space-y-3">
                  {noticeActive ? (
                    <div className={`rounded-xl p-4 border text-xs ${
                      noticeType === 'critical'
                        ? 'bg-rose-950/90 border-rose-500/50 text-rose-100'
                        : noticeType === 'info'
                        ? 'bg-sky-950/90 border-sky-500/50 text-sky-100'
                        : 'bg-amber-950/90 border-amber-500/50 text-amber-100'
                    }`}>
                      <div className="flex items-start space-x-2.5">
                        <span className="text-lg">
                          {noticeType === 'critical' ? '🚨' : noticeType === 'info' ? 'ℹ️' : '⚠️'}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-white/10">
                              {noticeType === 'critical' ? 'Restricted' : noticeType === 'info' ? 'Announcement' : 'System Updating'}
                            </span>
                            {noticeBlocking && (
                              <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">
                                Logins Locked
                              </span>
                            )}
                          </div>
                          <h5 className="font-bold text-xs text-white">
                            {noticeTitle || 'System Update in Progress'}
                          </h5>
                          <p className="text-[11px] opacity-90 mt-1 whitespace-pre-line leading-relaxed">
                            {noticeMessage || 'No message configured.'}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-6 rounded-xl border border-dashed border-white/20 text-center text-white/40 text-xs">
                      <span>⚪ Notice is currently INACTIVE. No banner will be displayed to users.</span>
                    </div>
                  )}

                  {/* Mock form fields */}
                  <div className="opacity-40 pointer-events-none space-y-2 pt-2">
                    <div className="h-7 bg-white/10 rounded-lg"></div>
                    <div className="h-7 bg-white/10 rounded-lg"></div>
                    <div className="h-8 bg-brand-light/30 rounded-lg"></div>
                  </div>
                </div>

                <div className="pt-2 text-[10px] text-white/40 border-t border-white/5 space-y-1">
                  <p>• Polled dynamically every 45s on login pages without requiring manual browser refresh.</p>
                  <p>• Also appears inside the authenticated dashboard layout if active.</p>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* EDIT USER MODAL DIALOG */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl p-6 md:p-7 max-w-5xl w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600">
                  ✏️
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Edit Account: {editingUser.username}</h3>
                  <p className="text-slate-500 text-xs">Update account profile information, assigned roles, permissions, and academic allocations.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1 cursor-pointer transition-colors"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
                
                {/* Column 1: Account Profile & Identity */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center space-x-2 border-b border-slate-200/60 pb-2">
                    <span className="text-sm">👤</span>
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">Account Profile &amp; Credentials</h4>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">First Name</label>
                      <input
                        type="text"
                        value={editFirstName}
                        onChange={(e) => setEditFirstName(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Last Name</label>
                      <input
                        type="text"
                        value={editLastName}
                        onChange={(e) => setEditLastName(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Username</label>
                      <input
                        type="text"
                        value={editUsername}
                        onChange={(e) => setEditUsername(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Email Address</label>
                      <input
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Role</label>
                      <select
                        value={editRole}
                        onChange={(e) => setEditRole(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold"
                      >
                        <option value="student">Student</option>
                        <option value="lecturer">Lecturer</option>
                        <option value="faculty_admin">Faculty Secretary</option>
                        <option value="registrar">Academic Registrar</option>
                        <option value="dean">School Dean</option>
                        <option value="dvc">Chancellor (DVC)</option>
                        <option value="vc">Vice-Chancellor (VC)</option>
                        <option value="platform_coordinator">Platform Coordinator</option>
                        {user?.role === 'admin' && (
                          <option value="admin">System Admin</option>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Gender</label>
                      <select
                        value={editGender}
                        onChange={(e) => setEditGender(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold capitalize"
                      >
                        <option value="male">Male</option>
                        <option value="female">Female</option>
                        <option value="other">Other / Unspecified</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Phone Contact</label>
                      <input
                        type="text"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="e.g. 0770000000"
                        maxLength={20}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">New Password (Optional)</label>
                      <div className="relative">
                        <input
                          type={showEditPasswordVisibility ? "text" : "password"}
                          value={editPassword}
                          onChange={(e) => setEditPassword(e.target.value)}
                          placeholder="Leave blank to keep current"
                          className="w-full px-3 py-2 pr-9 bg-white border border-slate-200 rounded-xl text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditPasswordVisibility(!showEditPasswordVisibility)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-0.5 cursor-pointer"
                          title={showEditPasswordVisibility ? "Hide password" : "Show password"}
                        >
                          {showEditPasswordVisibility ? (
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                            </svg>
                          ) : (
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                          )}
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-0.5">Leave blank to maintain current password.</p>
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">{editRole === 'student' ? 'Registration Number' : 'Staff / ID Number'}</label>
                      <input
                        type="text"
                        value={editRegNumber}
                        onChange={(e) => setEditRegNumber(e.target.value)}
                        placeholder="e.g. 2026BACTFT-A001"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono"
                      />
                    </div>
                  </div>

                  {editRole === 'student' ? (
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Tuition Paid / Clearance Level (%)</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="5"
                        value={editTuitionPaid}
                        onChange={(e) => setEditTuitionPaid(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-brand-dark"
                      />
                      <p className="text-[10px] text-slate-500 mt-0.5">50% clears student for Tests; 100% clears student for Exams.</p>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Primary Department</label>
                      <select
                        value={editFaculty}
                        onChange={(e) => setEditFaculty(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                      >
                        <option value="">-- No Primary Faculty --</option>
                        {faculties.map(f => (
                          <option key={f.id} value={f.id}>{f.code} - {f.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Column 2: Academic & Institutional Scope */}
                <div className="space-y-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center space-x-2 border-b border-slate-200/60 pb-2">
                    <span className="text-sm">🎓</span>
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                      {editRole === 'student' ? 'Academic Program & Enrollment' : 'Faculty & Curriculum Allocation'}
                    </h4>
                  </div>

                  {editRole === 'student' ? (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Academic Year of Study</label>
                          <select
                            value={editYearOfStudy}
                            onChange={(e) => setEditYearOfStudy(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                          >
                            <option value={1}>Year 1</option>
                            <option value={2}>Year 2</option>
                            <option value={3}>Year 3</option>
                            <option value={4}>Year 4</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Current Semester</label>
                          <select
                            value={editSemester}
                            onChange={(e) => setEditSemester(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                          >
                            <option value={1}>Semester 1</option>
                            <option value={2}>Semester 2</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Assigned Faculty</label>
                          <select
                            value={editFaculty}
                            onChange={(e) => setEditFaculty(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                          >
                            <option value="">-- No Faculty --</option>
                            {faculties.map(f => (
                              <option key={f.id} value={f.id}>{f.code} - {f.name}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Intake</label>
                          <select
                            value={editIntake}
                            onChange={(e) => setEditIntake(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                          >
                            {[
                              'January Intake', 'February Intake', 'March Intake', 'April Intake',
                              'May Intake', 'June Intake', 'July Intake', 'August Intake',
                              'September Intake', 'October Intake', 'November Intake', 'December Intake'
                            ].map(m => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-slate-700 font-bold uppercase text-[10px]">Enrolled Degree Courses ({editAssignedCourses.length})</label>
                          <span className="text-[10px] text-slate-400">Click to toggle enrollment</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 p-2 bg-white border border-slate-200 rounded-xl max-h-36 overflow-y-auto custom-scrollbar">
                          {courses.map(c => {
                            const isChecked = editAssignedCourses.includes(c.id);
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  if (isChecked) {
                                    setEditAssignedCourses(prev => prev.filter(id => id !== c.id));
                                  } else {
                                    setEditAssignedCourses(prev => [...prev, c.id]);
                                  }
                                }}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                                  isChecked
                                    ? 'bg-brand-dark text-white border-brand-dark shadow-2xs'
                                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
                                }`}
                              >
                                {isChecked ? '✓ ' : '+ '}{c.code} <span className="font-normal opacity-75 text-[10px]">({c.name})</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-slate-700 font-bold uppercase text-[10px]">
                            🏛️ Assigned Faculties ({editAssignedFaculties.length})
                          </label>
                          <span className="text-[10px] text-slate-400">Click to assign/unassign</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 p-2 bg-white border border-slate-200 rounded-xl">
                          {faculties.map(f => {
                            const isChecked = editAssignedFaculties.includes(f.id);
                            return (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => {
                                  if (isChecked) {
                                    setEditAssignedFaculties(prev => prev.filter(id => id !== f.id));
                                  } else {
                                    setEditAssignedFaculties(prev => [...prev, f.id]);
                                    if (!editFaculty) setEditFaculty(String(f.id));
                                  }
                                }}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                                  isChecked
                                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
                                }`}
                              >
                                {isChecked ? '✓ ' : '+ '}{f.code}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-slate-700 font-bold uppercase text-[10px]">Assigned Degree Courses ({editAssignedCourses.length})</label>
                          <span className="text-[10px] text-slate-400">Click to assign/unassign</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 p-2 bg-white border border-slate-200 rounded-xl max-h-24 overflow-y-auto custom-scrollbar">
                          {courses.map(c => {
                            const isChecked = editAssignedCourses.includes(c.id);
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  if (isChecked) {
                                    setEditAssignedCourses(prev => prev.filter(id => id !== c.id));
                                  } else {
                                    setEditAssignedCourses(prev => [...prev, c.id]);
                                  }
                                }}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-all border cursor-pointer ${
                                  isChecked
                                    ? 'bg-teal-600 text-white border-teal-700 shadow-2xs'
                                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
                                }`}
                              >
                                {isChecked ? '✓ ' : '+ '}{c.code}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-slate-700 font-bold uppercase text-[10px]">
                            📚 Assigned Course Units ({editAssignedCourseUnits.length})
                          </label>
                          <span className="text-[10px] text-slate-400">Teaching units across faculties</span>
                        </div>
                        <div className="max-h-28 overflow-y-auto custom-scrollbar border border-slate-200 rounded-xl p-2 bg-white space-y-1">
                          {courseUnits.map(u => {
                            const isChecked = editAssignedCourseUnits.includes(u.id);
                            return (
                              <label key={u.id} className="flex items-center space-x-2 p-1 hover:bg-slate-50 rounded cursor-pointer text-xs">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setEditAssignedCourseUnits(prev => [...prev, u.id]);
                                    } else {
                                      setEditAssignedCourseUnits(prev => prev.filter(id => id !== u.id));
                                    }
                                  }}
                                  className="rounded text-brand-dark focus:ring-brand-light cursor-pointer"
                                />
                                <span className="font-mono font-bold text-slate-800">[{u.code}]</span>
                                <span className="text-slate-700 font-medium">{u.name}</span>
                                <span className="text-slate-400 text-[10px]">({u.course_code || 'Course'})</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Symmetrical Action Buttons */}
              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all cursor-pointer text-center text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all shadow-sm cursor-pointer text-center text-xs"
                >
                  {submitting ? 'Saving User Account...' : 'Save User Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET PASSWORD MODAL DIALOG */}
      {resetUserObj && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">🔑 Reset Password</h3>
                <p className="text-slate-500 text-xs">Reset password for <span className="font-bold text-brand-dark">{resetUserObj.first_name || resetUserObj.username} {resetUserObj.last_name}</span>.</p>
              </div>
              <button
                type="button"
                onClick={() => setResetUserObj(null)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmResetPassword} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1">New User Password</label>
                <div className="relative flex items-center">
                  <input
                    type={showResetPassVisibility ? "text" : "password"}
                    placeholder="Enter strong new password..."
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    className="w-full pl-3 pr-24 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 focus:bg-white"
                    required
                  />
                  <div className="absolute right-2 flex items-center space-x-1">
                    <button
                      type="button"
                      onClick={() => setShowResetPassVisibility(!showResetPassVisibility)}
                      className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg text-[10px]"
                      title="Preview Password"
                    >
                      {showResetPassVisibility ? '🙈 Hide' : '👁️ Preview'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const randPass = 'CIU' + Math.floor(100000 + Math.random() * 900000) + '!';
                        setNewPasswordInput(randPass);
                        setShowResetPassVisibility(true);
                      }}
                      className="px-2 py-1 bg-brand-light text-white font-bold rounded-lg text-[10px]"
                      title="Generate Random Password"
                    >
                      🎲 Gen
                    </button>
                  </div>
                </div>
                {newPasswordInput && (
                  <div className="mt-2 p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900 text-xs font-mono font-bold flex items-center justify-between">
                    <span>Password Preview: <strong>{newPasswordInput}</strong></span>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(newPasswordInput)}
                      className="text-[10px] bg-emerald-700 text-white px-2 py-0.5 rounded font-bold hover:bg-emerald-800"
                    >
                      Copy
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setResetUserObj(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl transition-all shadow-sm"
                >
                  {submitting ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* BULK STUDENT ALLOCATION MODAL */}
      {showBulkAssignModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl p-6 md:p-7 max-w-2xl w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">🎓 Bulk Student Allocation</h3>
                <p className="text-slate-500 text-xs">Assign Year of Study, Faculty, and Courses to <span className="font-bold text-brand-dark">{selectedUserIds.length} selected student(s)</span>.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkAssignModal(false)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBulkAssignYearAndCourses} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Target Academic Year</label>
                  <select
                    value={bulkYearOfStudy}
                    onChange={(e) => setBulkYearOfStudy(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                    required
                  >
                    <option value={1}>Year 1</option>
                    <option value={2}>Year 2</option>
                    <option value={3}>Year 3</option>
                    <option value={4}>Year 4</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Target Semester</label>
                  <select
                    value={bulkSemester}
                    onChange={(e) => setBulkSemester(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                    required
                  >
                    <option value={1}>Semester 1</option>
                    <option value={2}>Semester 2</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Target Faculty</label>
                  <select
                    value={bulkFacultyId}
                    onChange={(e) => setBulkFacultyId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                  >
                    <option value="">-- Keep Current / No Change --</option>
                    {faculties.map(f => (
                      <option key={f.id} value={f.id}>{f.code} - {f.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold uppercase mb-1 text-[10px]">Assign Enrolled Degree Courses</label>
                <div className="flex flex-wrap gap-1.5 p-2 bg-slate-50 border border-slate-200 rounded-xl max-h-36 overflow-y-auto custom-scrollbar">
                  {courses.map(c => {
                    const isChecked = bulkCourseIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          if (isChecked) {
                            setBulkCourseIds(prev => prev.filter(id => id !== c.id));
                          } else {
                            setBulkCourseIds(prev => [...prev, c.id]);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                          isChecked
                            ? 'bg-brand-dark text-white border-brand-dark shadow-2xs'
                            : 'bg-white text-slate-700 hover:bg-slate-100 border-slate-200'
                        }`}
                      >
                        {isChecked ? '✓ ' : '+ '}{c.code} <span className="font-normal opacity-75 text-[10px]">({c.name})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBulkAssignModal(false)}
                  className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all text-center cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="py-2.5 px-4 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl transition-all shadow-md text-center cursor-pointer"
                >
                  {submitting ? 'Applying...' : `Confirm Bulk Allocation (${selectedUserIds.length})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: BULK ONBOARD STAFF (EXCEL .XLS / .XLSX / CSV) */}
      {showBulkStaffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl p-6 md:p-8 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2">
                <span className="text-xl">📥</span>
                <div>
                  <h3 className="font-bold text-slate-850 text-base">Bulk Onboard Staff (Excel / CSV)</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Batch create lecturer & staff accounts from "Staff_List.xls", Excel, or CSV</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setShowBulkStaffModal(false); setBulkStaffResult(null); }}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBulkStaffUpload} className="space-y-4 text-xs">
              {/* File Upload Box */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Staff File (.xls, .xlsx, .csv) *
                </label>
                <div className="border-2 border-dashed border-slate-300 hover:border-brand-light rounded-2xl p-4 text-center bg-slate-50/50 transition-all">
                  <input
                    type="file"
                    accept=".xls,.xlsx,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                    onChange={(e) => setBulkStaffFile(e.target.files[0])}
                    className="hidden"
                    id="bulk_staff_file_input"
                  />
                  <label htmlFor="bulk_staff_file_input" className="cursor-pointer space-y-1 block">
                    <span className="text-2xl block">📊</span>
                    <span className="font-bold text-brand-dark hover:underline block text-xs">
                      {bulkStaffFile ? `Selected: ${bulkStaffFile.name} (${(bulkStaffFile.size / 1024).toFixed(1)} KB)` : 'Click to select Staff_List.xls, modern .xlsx or .csv file'}
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      Compatible with Employee Name, Phone Contact, Email, User Name columns
                    </span>
                  </label>
                </div>
              </div>

              {/* Settings Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Default Staff Role</label>
                  <select
                    value={bulkStaffRole}
                    onChange={(e) => setBulkStaffRole(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                  >
                    <option value="lecturer">Lecturer (Academic Staff)</option>
                    <option value="faculty_admin">Faculty Secretary</option>
                    <option value="dean">Faculty Dean</option>
                    <option value="registrar">Academic Registrar</option>
                    <option value="platform_coordinator">Platform Coordinator</option>
                    <option value="admin">System Administrator</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Target Faculty (Optional)</label>
                  <select
                    value={bulkStaffFacultyId}
                    onChange={(e) => setBulkStaffFacultyId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                  >
                    <option value="">-- Auto-detect / None --</option>
                    {faculties.map(f => (
                      <option key={f.id} value={f.id}>[{f.code}] {f.name}</option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Default Temporary Password</label>
                  <input
                    type="text"
                    value={bulkStaffDefaultPassword}
                    onChange={(e) => setBulkStaffDefaultPassword(e.target.value)}
                    placeholder="Kampus@2026"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono text-xs"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Staff accounts will be flagged to change their password upon first login.</p>
                </div>
              </div>

              {/* Sample Download Action */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-200">
                <div className="flex items-center space-x-2">
                  <span>📋</span>
                  <span className="text-emerald-900 font-bold">Standard Staff Onboarding Template:</span>
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadStaffSample('xlsx')}
                    className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg transition-all shadow-xs flex items-center space-x-1"
                  >
                    <span>📥 Sample Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadStaffSample('csv')}
                    className="px-2.5 py-1 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-lg transition-all shadow-xs flex items-center space-x-1"
                  >
                    <span>📄 Sample CSV (.csv)</span>
                  </button>
                </div>
              </div>

              {/* Result Summary (if any) */}
              {bulkStaffResult && (
                <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center space-x-2">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 text-emerald-800">
                      ✅ {bulkStaffResult.created_count} Created
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-100 text-amber-800">
                      ⚠️ {bulkStaffResult.skipped_count} Skipped / Duplicates
                    </span>
                    <span className="text-xs text-slate-500 font-bold">
                      (Total rows: {bulkStaffResult.total_rows})
                    </span>
                  </div>

                  {bulkStaffResult.created_users?.length > 0 && (
                    <div className="max-h-36 overflow-y-auto custom-scrollbar border border-emerald-200 bg-emerald-50/40 rounded-lg p-2 text-[11px] space-y-1">
                      <div className="flex justify-between items-center pb-1 border-b border-emerald-200">
                        <p className="font-bold text-emerald-900">Onboarded Staff Credentials ({bulkStaffResult.created_users.length}):</p>
                        <button
                          type="button"
                          onClick={() => {
                            const list = bulkStaffResult.created_users.map(u => `Username: ${u.username} | Name: ${u.name} | Role: ${u.role} | OTP: ${u.one_time_password || u.temporary_password}`).join('\n');
                            navigator.clipboard?.writeText(list);
                            setSuccessMsg('Copied all onboarded staff credentials to clipboard.');
                          }}
                          className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-bold cursor-pointer"
                        >
                          📋 Copy All Credentials
                        </button>
                      </div>
                      {bulkStaffResult.created_users.map((cu, idx) => (
                        <div key={idx} className="flex justify-between items-center text-slate-700 py-0.5 border-b border-emerald-100 last:border-0">
                          <div>
                            <strong className="text-slate-900">{cu.username}</strong> ({cu.name}) - <span className="uppercase text-[10px] text-brand-dark font-bold">{cu.role}</span>
                          </div>
                          <span className="font-mono font-black text-emerald-800 bg-white px-1.5 py-0.5 rounded border border-emerald-200 text-[10.5px]">
                            {cu.one_time_password || cu.temporary_password}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {bulkStaffResult.skipped_users?.length > 0 && (
                    <div className="max-h-28 overflow-y-auto custom-scrollbar border border-amber-200 bg-amber-50/40 rounded-lg p-2 text-[11px] space-y-1">
                      <p className="font-bold text-amber-900">Skipped Entries / Duplicates:</p>
                      {bulkStaffResult.skipped_users.slice(0, 10).map((sk, idx) => (
                        <p key={idx} className="text-slate-600">
                          • <strong className="text-slate-800">{sk.username || sk.email || sk.name}</strong>: {sk.reason}
                        </p>
                      ))}
                      {bulkStaffResult.skipped_users.length > 10 && (
                        <p className="text-slate-500 italic">+ {bulkStaffResult.skipped_users.length - 10} more duplicate entries</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Footer Actions */}
              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => { setShowBulkStaffModal(false); setBulkStaffResult(null); }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={uploadingBulkStaff || !bulkStaffFile}
                  className="px-5 py-2 bg-brand-light hover:bg-brand-medium text-white font-bold rounded-xl transition-all shadow-md disabled:opacity-50 flex items-center space-x-1.5"
                >
                  <span>{uploadingBulkStaff ? 'Processing Staff File...' : '⚡ Onboard Staff Now'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: BULK COURSE UNITS ONBOARDING */}
      {showBulkCourseUnitsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 md:p-8 space-y-5 shadow-2xl border border-slate-100">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2">
                <span className="text-2xl">📚</span>
                <div>
                  <h3 className="text-base font-extrabold text-slate-850">Bulk Upload Course Units</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Auto-link units to their respective Courses & Faculties from Excel (.xlsx, .xls) or CSV</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setShowBulkCourseUnitsModal(false); setBulkCourseUnitsResult(null); }}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBulkCourseUnitsUpload} className="space-y-4 text-xs">
              {/* File Upload Box */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Course Units File (.xlsx, .xls, .csv) *
                </label>
                <div className="border-2 border-dashed border-slate-300 hover:border-brand-light rounded-2xl p-4 text-center bg-slate-50/50 transition-all">
                  <input
                    type="file"
                    accept=".xls,.xlsx,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                    onChange={(e) => setBulkCourseUnitsFile(e.target.files[0])}
                    className="hidden"
                    id="bulk_cu_file_input"
                  />
                  <label htmlFor="bulk_cu_file_input" className="cursor-pointer space-y-1 block">
                    <span className="text-2xl block">📑</span>
                    <span className="font-bold text-brand-dark hover:underline block text-xs">
                      {bulkCourseUnitsFile ? `Selected: ${bulkCourseUnitsFile.name} (${(bulkCourseUnitsFile.size / 1024).toFixed(1)} KB)` : 'Click to select Course Units Excel (.xlsx / .xls) or CSV'}
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      Recognizes Unit Code, Unit Name, Course Code, Faculty Code, Credit Units, Year of Study, Lecturer Email
                    </span>
                  </label>
                </div>
              </div>

              {/* Fallback Selection Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Fallback Faculty (Optional)</label>
                  <select
                    value={bulkCourseUnitsFacultyId}
                    onChange={(e) => setBulkCourseUnitsFacultyId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                  >
                    <option value="">-- Auto-detect from file --</option>
                    {faculties.map(f => (
                      <option key={f.id} value={f.code}>[{f.code}] {f.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Fallback Course (Optional)</label>
                  <select
                    value={bulkCourseUnitsCourseId}
                    onChange={(e) => setBulkCourseUnitsCourseId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                  >
                    <option value="">-- Auto-detect from file --</option>
                    {courses.map(c => (
                      <option key={c.id} value={c.code}>[{c.code}] {c.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Sample Download Action */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-200">
                <div className="flex items-center space-x-2">
                  <span>📋</span>
                  <span className="text-emerald-900 font-bold">Standard Course Units Template:</span>
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadCourseUnitsSample('xlsx')}
                    className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg transition-all shadow-xs flex items-center space-x-1"
                  >
                    <span>📥 Sample Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCourseUnitsSample('csv')}
                    className="px-2.5 py-1 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-lg transition-all shadow-xs flex items-center space-x-1"
                  >
                    <span>📄 Sample CSV (.csv)</span>
                  </button>
                </div>
              </div>

              {/* Result Summary (if any) */}
              {bulkCourseUnitsResult && (
                <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 text-emerald-800">
                      ✅ {bulkCourseUnitsResult.created_count} Created
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-blue-100 text-blue-800">
                      🔄 {bulkCourseUnitsResult.updated_count} Updated
                    </span>
                    {bulkCourseUnitsResult.courses_created > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-purple-100 text-purple-800">
                        🎓 {bulkCourseUnitsResult.courses_created} Courses Linked
                      </span>
                    )}
                    <span className="text-xs text-slate-500 font-bold">
                      (Total rows: {bulkCourseUnitsResult.total_rows})
                    </span>
                  </div>

                  {bulkCourseUnitsResult.units?.length > 0 && (
                    <div className="max-h-28 overflow-y-auto custom-scrollbar border border-slate-200 bg-white rounded-lg p-2 text-[11px] space-y-1">
                      <p className="font-bold text-slate-800">Imported Units Preview:</p>
                      {bulkCourseUnitsResult.units.slice(0, 10).map((u, idx) => (
                        <p key={idx} className="text-slate-600">
                          • <strong className="text-brand-dark">{u.code}</strong> - {u.name} (Course: {u.course}, Faculty: {u.faculty || 'General'})
                        </p>
                      ))}
                      {bulkCourseUnitsResult.units.length > 10 && (
                        <p className="text-slate-400 italic">+ {bulkCourseUnitsResult.units.length - 10} more course units</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Footer Actions */}
              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => { setShowBulkCourseUnitsModal(false); setBulkCourseUnitsResult(null); }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={uploadingBulkCourseUnits || !bulkCourseUnitsFile}
                  className="px-5 py-2 bg-brand-dark hover:bg-slate-850 text-white font-bold rounded-xl transition-all shadow-md disabled:opacity-50 flex items-center space-x-1.5"
                >
                  <span>{uploadingBulkCourseUnits ? 'Processing Units File...' : '⚡ Import Course Units'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Single Staff Onboarding Modal (Platform Coordinator & System Admin) */}
      {showSingleStaffModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
          onClick={() => !submittingStaff && setShowSingleStaffModal(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 md:p-8 max-w-3xl w-full space-y-4 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-2xl p-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600">
                  👤
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Onboard Single Staff Member</h3>
                  <p className="text-slate-500 text-xs">Create staff account with role assignment and one-time password (OTP)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSingleStaffModal(false)}
                disabled={submittingStaff}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleOnboardSingleStaff} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-slate-700 font-bold uppercase">Full Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Dr. Sarah Namubiru"
                    value={staffFullName}
                    onChange={(e) => setStaffFullName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-slate-700 font-bold uppercase">Email Address *</label>
                  <input
                    type="email"
                    required
                    placeholder="e.g. snamubiru@ciu.ac.ug"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-slate-700 font-bold uppercase">Role Assignment *</label>
                  <select
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                  >
                    <option value="lecturer">Lecturer</option>
                    <option value="faculty_admin">Faculty Secretary</option>
                    <option value="dean">Faculty Dean</option>
                    <option value="registrar">Academic Registrar</option>
                    <option value="accounts">Accounts Personnel</option>
                    <option value="dvc">Deputy Vice-Chancellor (DVC)</option>
                    <option value="vc">Vice-Chancellor (VC)</option>
                    {user?.role === 'admin' && (
                      <option value="platform_coordinator">Platform Coordinator</option>
                    )}
                    {user?.role === 'admin' && (
                      <option value="admin">System Administrator</option>
                    )}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-slate-700 font-bold uppercase">Faculty (Optional)</label>
                  <select
                    value={staffFacultyId}
                    onChange={(e) => setStaffFacultyId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                  >
                    <option value="">-- No Faculty / University Wide --</option>
                    {faculties.map((f) => (
                      <option key={f.id} value={f.id}>{f.name} ({f.code})</option>
                    ))}
                  </select>
                </div>
              </div>

              {staffRole === 'lecturer' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1.5 text-[10px]">
                      🏛️ Assigned Faculties ({staffAssignedFaculties.length})
                    </label>
                    <div className="flex flex-wrap gap-1.5 p-2 bg-white rounded-xl border border-slate-200 min-h-[42px]">
                      {faculties.map(f => {
                        const isChecked = staffAssignedFaculties.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              if (isChecked) {
                                setStaffAssignedFaculties(prev => prev.filter(id => id !== f.id));
                              } else {
                                setStaffAssignedFaculties(prev => [...prev, f.id]);
                                if (!staffFacultyId) setStaffFacultyId(String(f.id));
                              }
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                              isChecked
                                ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
                            }`}
                          >
                            {isChecked ? '✓ ' : '+ '}{f.code}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1.5 text-[10px]">
                      📚 Assigned Course Units ({staffAssignedCourseUnits.length})
                    </label>
                    <div className="flex flex-wrap gap-1.5 p-2 bg-white rounded-xl border border-slate-200 min-h-[42px]">
                      {(staffFacultyId ? courseUnits.filter(u => !u.course || String(u.course.faculty) === String(staffFacultyId)) : courseUnits.slice(0, 16)).map(u => {
                        const isChecked = staffAssignedCourseUnits.includes(u.id);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              if (isChecked) {
                                setStaffAssignedCourseUnits(prev => prev.filter(id => id !== u.id));
                              } else {
                                setStaffAssignedCourseUnits(prev => [...prev, u.id]);
                              }
                            }}
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                              isChecked
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                                : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
                            }`}
                            title={u.name}
                          >
                            {isChecked ? '✓ ' : '+ '}{u.code}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-slate-700 font-bold uppercase">Gender</label>
                  <select
                    value={staffGender}
                    onChange={(e) => setStaffGender(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                  >
                    <option value="other">Prefer not to say</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-slate-700 font-bold uppercase">Phone Number</label>
                  <input
                    type="tel"
                    placeholder="e.g. +256 700 000000"
                    value={staffPhone}
                    onChange={(e) => setStaffPhone(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="block text-slate-700 font-bold uppercase">Initial One-Time Password (OTP)</label>
                <div className="flex items-center space-x-4">
                  <label className="inline-flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      name="staffPasswordMode"
                      checked={staffPasswordMode === 'auto'}
                      onChange={() => setStaffPasswordMode('auto')}
                      className="text-brand-dark focus:ring-brand-light"
                    />
                    <span className="font-semibold text-slate-700">Auto-Generate Secure OTP</span>
                  </label>
                  <label className="inline-flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      name="staffPasswordMode"
                      checked={staffPasswordMode === 'custom'}
                      onChange={() => setStaffPasswordMode('custom')}
                      className="text-brand-dark focus:ring-brand-light"
                    />
                    <span className="font-semibold text-slate-700">Custom Password</span>
                  </label>
                </div>
                {staffPasswordMode === 'custom' && (
                  <div className="relative mt-1">
                    <input
                      type={showStaffPasswordVisibility ? "text" : "password"}
                      placeholder="Enter custom password (min 6 chars)..."
                      value={staffCustomPassword}
                      onChange={(e) => setStaffCustomPassword(e.target.value)}
                      className="w-full px-3 py-2 pr-9 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-brand-light/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowStaffPasswordVisibility(!showStaffPasswordVisibility)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-0.5 cursor-pointer"
                      title={showStaffPasswordVisibility ? "Hide password" : "Show password"}
                    >
                      {showStaffPasswordVisibility ? (
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                        </svg>
                      ) : (
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={submittingStaff}
                  onClick={() => setShowSingleStaffModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingStaff}
                  className="px-5 py-2 bg-brand-dark hover:bg-slate-850 text-white font-bold rounded-xl transition-all shadow-md disabled:opacity-50 flex items-center space-x-1.5 cursor-pointer"
                >
                  {submittingStaff && (
                    <svg className="animate-spin -ml-1 mr-1.5 h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                  )}
                  <span>{submittingStaff ? 'Onboarding...' : '⚡ Onboard Staff Member'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Staff Credentials Modal (Displays generated OTP) */}
      {createdStaffCredentials && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setCreatedStaffCredentials(null)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-emerald-200"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-center space-x-3 text-emerald-600">
              <span className="text-3xl p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">✅</span>
              <div>
                <h3 className="font-bold text-slate-900 text-base">Staff Onboarded Successfully</h3>
                <p className="text-slate-500 text-xs">Share these credentials with the staff member securely.</p>
              </div>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Staff Name:</span>
                <span className="font-bold text-slate-900">{createdStaffCredentials.full_name}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Username:</span>
                <span className="font-mono font-bold text-brand-dark">{createdStaffCredentials.username}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Email:</span>
                <span className="font-medium text-slate-800">{createdStaffCredentials.email}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Assigned Role:</span>
                <span className="font-bold uppercase text-brand-medium">{createdStaffCredentials.role}</span>
              </div>
              <div className="flex justify-between items-center py-2 bg-emerald-100/50 px-2.5 rounded-xl border border-emerald-300">
                <div>
                  <span className="text-emerald-900 font-bold block">One-Time Password (OTP):</span>
                  <span className="font-mono text-sm font-black text-emerald-950">{createdStaffCredentials.initial_password}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(createdStaffCredentials.initial_password);
                    setSuccessMsg('Initial password copied to clipboard!');
                  }}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition-all shadow-sm cursor-pointer"
                >
                  📋 Copy
                </button>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setCreatedStaffCredentials(null)}
                className="px-5 py-2 bg-brand-dark hover:bg-slate-850 text-white font-bold rounded-xl transition-all shadow-sm cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Student Credentials Modal (Displays generated OTP) */}
      {createdStudentCredentials && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setCreatedStudentCredentials(null)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-emerald-200"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-center space-x-3 text-emerald-600">
              <span className="text-3xl p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">🎓</span>
              <div>
                <h3 className="font-bold text-slate-900 text-base">Student Onboarded Successfully</h3>
                <p className="text-slate-500 text-xs">Share these credentials with the student securely.</p>
              </div>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Student Name:</span>
                <span className="font-bold text-slate-900">{createdStudentCredentials.full_name}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Registration Number:</span>
                <span className="font-mono font-bold text-emerald-700">{createdStudentCredentials.reg_number}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Portal Username:</span>
                <span className="font-mono font-bold text-slate-800">{createdStudentCredentials.username}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Faculty / Level:</span>
                <span className="font-medium text-slate-800">[{createdStudentCredentials.faculty}] Year {createdStudentCredentials.year_of_study} Sem {createdStudentCredentials.semester}</span>
              </div>
              <div className="flex justify-between items-center py-2 bg-emerald-100/50 px-2.5 rounded-xl border border-emerald-300">
                <div>
                  <span className="text-emerald-900 font-bold block">One-Time Password (OTP):</span>
                  <span className="font-mono text-sm font-black text-emerald-950">{createdStudentCredentials.initial_password}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(createdStudentCredentials.initial_password);
                    setSuccessMsg('Student OTP copied to clipboard!');
                  }}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition-all shadow-sm cursor-pointer"
                >
                  📋 Copy
                </button>
              </div>
              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 font-medium">
                🔒 The student will be strictly required to change this One-Time Password upon their first login.
              </div>
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => {
                  const copyText = `CIU Student Portal Credentials\nName: ${createdStudentCredentials.full_name}\nReg Number: ${createdStudentCredentials.reg_number}\nTemporary Password: ${createdStudentCredentials.initial_password}\nPortal Link: ${window.location.origin}/login/student`;
                  navigator.clipboard?.writeText(copyText);
                  setSuccessMsg('All student credentials copied to clipboard!');
                }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-all"
              >
                📋 Copy All Details
              </button>
              <button
                type="button"
                onClick={() => setCreatedStudentCredentials(null)}
                className="px-5 py-2 bg-brand-dark hover:bg-slate-850 text-white font-bold rounded-xl transition-all shadow-sm cursor-pointer text-xs"
              >
                Done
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

      {/* Universal Fluid Bulk Password Reset Modal */}
      <BulkPasswordResetModal
        isOpen={showBulkResetModal}
        onClose={() => setShowBulkResetModal(false)}
        onConfirm={handleConfirmBulkReset}
        selectedCount={selectedUserIds.length}
        loading={submittingBulkReset}
      />

      {/* Fluid Proctor Action Modal */}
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
                    {proctorModal.actionType === 'terminate' ? 'Terminate Exam Attempt' : 'Issue Proctor Warning'}
                  </h3>
                  <p className="text-slate-500 text-xs">
                    {proctorModal.actionType === 'terminate'
                      ? 'Immediately end candidate active session'
                      : 'Display alert toast directly on candidate screen'}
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
                  autoFocus
                />
              </div>

              {/* Quick Preset Message Buttons */}
              <div className="space-y-1.5">
                <span className="text-[10px] uppercase font-bold text-slate-400">Quick Presets:</span>
                <div className="flex flex-wrap gap-1.5">
                  {(proctorModal.actionType === 'terminate'
                    ? [
                        'Violation of proctoring rules',
                        'Unauthorized assistance detected',
                        'Persistent screen tab-switching',
                        'Candidate left camera frame'
                      ]
                    : [
                        'Please remain visible in front of webcam stream',
                        'Multiple faces detected in frame',
                        'Excessive tab switching detected',
                        'Audio background noise detected'
                      ]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setProctorModal(prev => ({ ...prev, message: preset }))}
                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-semibold transition-all cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={proctorModal.loading}
                  onClick={() => setProctorModal(prev => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={proctorModal.loading || !proctorModal.message.trim()}
                  className={`px-5 py-2 text-white font-bold rounded-xl transition-all shadow-sm flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 ${
                    proctorModal.actionType === 'terminate'
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {proctorModal.loading && (
                    <svg className="animate-spin -ml-1 mr-1.5 h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                  )}
                  <span>
                    {proctorModal.loading
                      ? 'Processing...'
                      : proctorModal.actionType === 'terminate'
                      ? 'Terminate Attempt'
                      : 'Send Warning'}
                  </span>
                </button>
              </div>
            </form>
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
                  <p className="text-[11px] text-slate-500 font-medium">Candidate: {selectedSnapshotCandidate?.student_name || selectedSnapshotCandidate?.student_reg_number || 'Student'}</p>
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
                        <span className="font-mono text-slate-500" suppressHydrationWarning>#{snap.id} · {snap.captured_at_eat || (snap.captured_at ? new Date(snap.captured_at).toLocaleString() : '')}</span>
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

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 shrink-0 text-xs">
              <span className="text-slate-400 text-[11px] font-medium">Automatic deletion after configured retention window ({proctoringSetting.snapshot_retention_days || 30} days).</span>
              <div className="flex items-center space-x-2">
                {candidateSnapshots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handlePurgeCandidateSnapshots(selectedSnapshotCandidate)}
                    className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 font-bold rounded-xl border border-red-200 transition cursor-pointer"
                  >
                    🗑️ Purge Snapshots
                  </button>
                )}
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
        </div>
      )}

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
    </div>
  );
}
